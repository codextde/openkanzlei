import { daysInMonth } from '../dates.ts'
import { type Cents, formatEuro, percentOf } from '../money.ts'
import type { LineInput } from './lines.ts'
import { type BonusMonth, isCandidate, monthlyBonus, type MonthlyBonus, type Official, yearlyBonus, type YearlyBonus } from './official.ts'
import { line, type Payee, type PayLine, sumLines } from './slip.ts'
import { standardWageType } from './wagetypes.ts'

/** What the law adds to the lines of a month: special payments, and the levy to the pension association. */
export interface OfficialMonth {
  official: Official
  group: string
  /** Hours of a full-time post. */
  share: number
  monthly: MonthlyBonus | null
  /** Months of the year before this one. */
  yearly: { rule: YearlyBonus; before: BonusMonth[] } | null
  levy: { percent: number; amount: Cents | null; payee: Payee | null } | null
}

const base = /^(1036|1037|1473)$/
const supplements = /^(1472|1475|1476|1477)$/
const family = /^147[01]$/
/** Pay a pension is worked out from: without the part for children. */
const pensionable = /^(1036|1037|1470|1472|1473|1477)$/
const sum = (lines: PayLine[], test: RegExp) => sumLines(lines, (l) => l.kind === 'earning' && test.test(l.nr))

/** The pay of a month as the yearly special payment counts it. */
export const bonusMonth = (lines: PayLine[], o: Pick<BonusMonth, 'group' | 'children' | 'whole' | 'share'>): BonusMonth => ({ ...o, pay: sum(lines, base) + sum(lines, supplements), family: sum(lines, family) })

export function officialLines(i: LineInput, m: OfficialMonth, lines: PayLine[]): PayLine[] {
  const result: PayLine[] = []
  const total = daysInMonth(Number(i.month.slice(0, 4)), Number(i.month.slice(5)))
  const paid = i.days.paidDates.size / total
  if (!paid) return result
  const push = (nr: string, name: string | null, amount: Cents, how: string[], more: Partial<PayLine> = {}) => void (amount > 0 && result.push(line({ ...(i.wageType(nr) ?? standardWageType(nr)), ...(name ? { name } : {}) }, amount, how, more)))
  if (m.monthly) {
    const b = monthlyBonus(m.monthly, m.official, m.group, { base: sum(lines, base), rest: sum(lines, supplements) + sum(lines, family) }, i.month, m.share, paid)
    push('1474', m.monthly.name, b.amount, b.how)
  }
  // An amount entered by hand replaces the calculated one.
  if (m.yearly && !i.entries.some((e) => e.nr === '1479')) {
    const now = bonusMonth(lines, { group: m.group, children: m.official.children, whole: paid === 1, share: m.share })
    const b = yearlyBonus(m.yearly.rule, m.official, [...m.yearly.before, now], m)
    push('1479', m.yearly.rule.name, b.amount, b.how)
  }
  if (m.levy) {
    const from = sum(lines, pensionable)
    const own = m.levy.amount
    push('5160', null, own ?? percentOf(from, m.levy.percent), [own === null ? `${m.levy.percent.toLocaleString('de-DE')} % von ${formatEuro(from)}: Grundgehalt, Zulagen und Familienzuschlag ohne Kinder` : 'Monatsbetrag laut Versorgungskasse'], m.levy.payee ? { payee: m.levy.payee } : {})
  }
  return result
}
export const monthlyName = (group: string): string => (isCandidate(group) ? 'Anwärtergrundbetrag' : 'Grundgehalt')
