import type { Cents } from '../money.ts'

export interface AppropriationInput {
  legalForm: string
  /** Result of the year. */
  profit: Cents
  /** Profit (+) or loss (-) carried forward from last year. */
  carried: Cents
  shareCapital: Cents
  /** Legal reserve plus, for an AG, the capital reserve of § 272 Abs. 2 Nr. 1 to 3 HGB. */
  reserves: Cents
}

/** What the law puts aside before anybody decides: a quarter for the UG (§ 5a Abs. 3 GmbHG), a twentieth for the AG up to a tenth of the capital (§ 150 Abs. 2 AktG). */
export function legalReserve(i: AppropriationInput): Cents {
  const base = i.profit + Math.min(0, i.carried)
  if (base <= 0) return 0
  if (i.legalForm === 'ug') return i.shareCapital >= 25_000_00 ? 0 : Math.ceil(base / 4)
  if (i.legalForm === 'ag') return Math.max(0, Math.min(Math.ceil(base / 20), Math.ceil(i.shareCapital / 10) - i.reserves))
  return 0
}

/** What board and supervisory board of an AG may put into other reserves on their own: half of what the legal reserve and a loss carried forward leave (§ 58 Abs. 1 Satz 3, Abs. 2 AktG). */
export const boardLimit = (i: AppropriationInput): Cents => Math.max(0, Math.floor((i.profit + Math.min(0, i.carried) - legalReserve(i)) / 2))

/** Most that can be paid out: result and carried profit after the legal reserve (§ 29 Abs. 1 GmbHG, § 58 Abs. 4 AktG). */
export const distributable = (i: AppropriationInput): Cents => Math.max(0, i.profit + i.carried - legalReserve(i))

/** Tax rate on a difference that reverses in a year: corporation tax with surcharge, and trade tax (§ 274 Abs. 2 HGB). Partnerships pay trade tax only. */
export function deferredRate(corporateTaxRate: number, tradeTaxRate: number, corporation: boolean): number {
  return (corporation ? corporateTaxRate * 1.055 : 0) + tradeTaxRate * 0.035
}
