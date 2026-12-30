import { type Cents, round, sum } from '../../money.ts'
import { devRate } from './plan.ts'

export type Sale = 'exempt' | 'option'
export interface TaxUnit {
  id: number
  /** Share of the cost of the building, any scale. */
  share: number
  /** How it was to be sold when the invoices came in, and how it was sold. */
  planned: Sale
  sold: Sale
}
export interface TaxResult {
  id: number
  /** Input tax on its cost, what was deducted of it, and what may be deducted. */
  total: Cents
  deducted: Cents
  allowed: Cents
  /** Positive: more input tax. Zero below the limit of § 44 Abs. 1 UStDV. */
  correction: Cents
  /** Only in the annual return, § 44 Abs. 3 UStDV. */
  annual: boolean
  /** Deducted although every unit was meant to be sold exempt. That was wrong from the start: the return of that month changes, § 15a does not apply. */
  wrong: Cents
}
/**
 * A flat for sale is used once, by selling it: § 15a Abs. 2 UStG. Sold exempt (§ 4 Nr. 9 Buchst. a) no input tax remains (§ 15 Abs. 2 Nr. 1), with the option (§ 9) all of it.
 * `deducted` belongs to the units that were to be sold with the option; `open` is input tax on the invoices that was not deducted.
 */
export function inputTax(units: TaxUnit[], tax: { deducted: Cents; open: Cents }, date: string): TaxResult[] {
  const all = sum(units.map((u) => u.share))
  const meant = sum(units.filter((u) => u.planned === 'option').map((u) => u.share))
  return units.map((u) => {
    const total = all ? round(((tax.deducted + tax.open) * u.share) / all) : 0
    const deducted = meant === 0 ? (all ? round((tax.deducted * u.share) / all) : 0) : u.planned === 'option' ? round((tax.deducted * u.share) / meant) : 0
    const allowed = u.sold === 'option' ? total : 0
    const wrong = meant === 0 && u.sold === 'exempt' ? deducted : 0
    const correction = total <= devRate('taxFree', date) ? 0 : allowed - deducted + wrong
    return { id: u.id, total, deducted, allowed, correction, annual: Math.abs(correction) <= devRate('taxAnnual', date), wrong }
  })
}
