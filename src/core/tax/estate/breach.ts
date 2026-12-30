import { addMonths, type IsoDate } from '../../dates.ts'
import { type Cents, sum } from '../../money.ts'
import type { Estate, Later } from './types.ts'

/** What happened to a favoured unit after the acquisition, §§ 13a Abs. 3, 6 and 9 ErbStG. */
export interface Breach {
  /** Percent of the unit and full years it was kept. */
  sales: { percent: number; years: number }[]
  /** Withdrawals above the limit, day by day in full years like the sales. */
  withdrawals: { amount: Cents; years: number }[]
  /** Payroll reached in the whole period; null: nothing is missing. */
  payroll: Cents | null
  /** The rules for family companies ended within 20 years. */
  familyEnded: boolean
}
export const fullYears = (from: IsoDate, to: IsoDate): number => {
  let n = 0
  while (addMonths(from, 12 * (n + 1)) <= to) n++
  return n
}
const within = (e: Estate, l: Later, years: number) => l.date <= addMonths(e.date, 12 * years)

export function breachOf(e: Estate, who: string, asset: string, later: Later[]): Breach | undefined {
  const own = later.filter((l) => l.who === who && l.asset === asset)
  if (!own.length) return undefined
  return {
    sales: own.filter((l) => l.kind === 'sale' && !l.reinvested).map((l) => ({ percent: l.percent, years: fullYears(e.date, l.date) })),
    withdrawals: own.filter((l) => l.kind === 'withdrawal').map((l) => ({ amount: l.amount, years: fullYears(e.date, l.date) })),
    payroll: own.findLast((l) => l.kind === 'payroll')?.amount ?? null,
    familyEnded: own.some((l) => l.kind === 'family' && within(e, l, 20)),
  }
}
/** The home and heritage lose their exemption as a whole when they are given up within ten years (§ 13 Abs. 1 Nr. 2 Satz 2, Nr. 4b Satz 5, Nr. 4c Satz 5 ErbStG). */
export function withoutExemptions(e: Estate, later: Later[]): Estate {
  const lost = later.filter((l) => (l.kind === 'home' || l.kind === 'heritage') && within(e, l, 10))
  if (!lost.length) return e
  return {
    ...e, assets: e.assets.map((a) => {
      const own = lost.filter((l) => l.asset === a.id)
      return { ...a, home: { ...a.home, by: a.home.by.filter((id) => !own.some((l) => l.kind === 'home' && l.who === id)) }, heritage: own.some((l) => l.kind === 'heritage') ? 0 : a.heritage }
    }),
  }
}
/** Favoured property (`limit`) or other assets (`acquired`) this person got within ten years after the acquisition. */
export const addedLater = (e: Estate, who: string, kind: 'limit' | 'acquired', later: Later[]): Cents => sum(later.filter((l) => l.kind === kind && l.who === who && within(e, l, 10)).map((l) => l.amount))
