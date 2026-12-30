import raw from '../../data/steuer/kst-gewst.json'
import type { Cents } from '../money.ts'
import { mulDiv } from './est.ts'

export interface EbitdaForward {
  year: number
  amount: Cents
}
export interface InterestInput {
  year: number
  /** Interest of the year that lowered the profit, and taxable interest received. */
  expenses: Cents
  income: Cents
  /** Profit, for corporations the income before donations and losses, without this limit (§ 4h Abs. 3 Satz 1 EStG, § 8a Abs. 1 Satz 2 KStG). */
  profit: Cents
  /** § 6 Abs. 2, 2a, § 7 EStG, without special depreciation. */
  depreciation: Cents
  /** alone: no related party and no branch abroad; equity: the equity ratio is not below that of the group (Abs. 2 Satz 1 Buchst. b, c). */
  exception: 'alone' | 'equity' | null
  /** Interest refused in earlier years. */
  forward: Cents
  ebitdaForward: EbitdaForward[]
}
export interface InterestResult {
  /** Interest of the year less interest received. */
  net: Cents
  /** 30 % of the tax EBITDA. */
  ebitda: Cents
  /** Why the interest of the year is not limited. */
  free: 'limit' | 'alone' | 'equity' | null
  /** Interest deducted, from this year and earlier ones. */
  deducted: Cents
  /** Goes to the income: refused interest, negative when interest of earlier years is deducted now. */
  adjustment: Cents
  forward: Cents
  ebitdaForward: EbitdaForward[]
}
const RULES = raw.interestLimit
const positive = (amount: Cents): Cents => Math.max(0, amount)

/** § 4h EStG with the letter of 24 March 2025: the interest barrier for one business and one year. */
export function interestLimit(i: InterestInput): InterestResult {
  const net = i.expenses - i.income
  const all = i.expenses + i.forward
  const ebitda = mulDiv(positive(i.profit + i.expenses - i.income + i.depreciation), RULES.ebitdaPercent.value, 100)
  // Interest of earlier years counts for the limit, but the exceptions only free the interest of this year (Abs. 1 Satz 6, 7).
  const free = all - i.income < RULES.limit.value ? 'limit' : i.exception
  /** Interest that has to fit into the EBITDA. */
  const tested = free ? positive(i.forward - positive(-net)) : positive(all - i.income)
  let left = positive(tested - ebitda)
  const kept: EbitdaForward[] = []
  for (const f of i.ebitdaForward.filter((x) => x.year >= i.year - RULES.ebitdaForwardYears.value).sort((a, b) => a.year - b.year)) {
    const used = Math.min(left, f.amount)
    left -= used
    // What next year could not use any more is gone.
    if (f.amount > used && f.year > i.year - RULES.ebitdaForwardYears.value) kept.push({ year: f.year, amount: f.amount - used })
  }
  if (tested && ebitda > tested) kept.push({ year: i.year, amount: ebitda - tested })
  return { net, ebitda, free, deducted: all - left, adjustment: left - i.forward, forward: left, ebitdaForward: kept }
}

/** The interest barrier line by line, for people. */
export const interestLines = (r: InterestResult): { label: string; amount: Cents }[] => [
  { label: 'Zinsaufwand nach Abzug der Zinserträge', amount: r.net },
  { label: 'Zinsvortrag aus Vorjahren', amount: r.forward - r.adjustment },
  { label: `${RULES.ebitdaPercent.value} % des steuerlichen EBITDA`, amount: r.ebitda },
  { label: 'Abziehbare Zinsen', amount: r.deducted },
  { label: 'Zinsvortrag zum Jahresende', amount: r.forward },
  ...r.ebitdaForward.map((f) => ({ label: `EBITDA-Vortrag aus ${f.year}`, amount: f.amount })),
]
export const interestNote: Record<NonNullable<InterestResult['free']>, string> = {
  limit: 'Der Zinssaldo bleibt unter 3 Mio. €: Die Zinsen des Jahres sind ganz abziehbar.',
  alone: 'Keine nahestehende Person und keine Betriebsstätte im Ausland: Die Zinsen des Jahres sind ganz abziehbar.',
  equity: 'Die Eigenkapitalquote liegt nicht unter der des Konzerns: Die Zinsen des Jahres sind ganz abziehbar.',
}
