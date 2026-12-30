import { addMonths, makeDate, month, year } from '../../dates.ts'
import { type Cents, percentOf } from '../../money.ts'
import { nextWorkday, type Place } from '../../tax/deadlines.ts'
import { buildRate } from './rates.ts'

/** § 48 Abs. 2 EStG. `yearTotal` is what this supplier gets in the calendar year with VAT, without what a certificate covers. */
export function needsWithholding(p: { yearTotal: Cents; certificate: boolean; rentOnly: boolean; date: string }): boolean {
  return !p.certificate && p.yearTotal > buildRate(p.rentOnly ? 'withholdingLimitRent' : 'withholdingLimit', p.date)
}

/** § 48 Abs. 1 and 3 EStG: 15 % of the payment with VAT. `owed` is the VAT the customer itself owes on it under § 13b UStG. */
export function withheld(p: { paid: Cents; owed: Cents; date: string }): { base: Cents; amount: Cents } {
  const base = p.paid + p.owed
  return { base, amount: percentOf(base, buildRate('withholding', p.date)) }
}

export interface Before {
  /** All payments of the year that no certificate covers, with VAT. */
  base: Cents
  /** What of it was subject to a deduction already, and the tax kept. */
  declared: Cents
  kept: Cents
}
/**
 * Deduction from one payment, with what earlier payments of the year lacked, but never more than the payment itself.
 * Worked examples: BMF of 27 December 2002, Tz. 52 and 53 (BStBl I S. 1399; replaced by the letter of 19 July 2022).
 */
export function deduction(p: { paid: Cents; owed: Cents; before: Before; date: string }): { base: Cents; amount: Cents; late: Cents } {
  const late = Math.max(0, p.before.base - p.before.declared)
  const base = p.paid + p.owed + late
  const due = percentOf(p.before.declared + base, buildRate('withholding', p.date)) - p.before.kept
  return { base, amount: Math.min(p.paid, Math.max(0, due)), late }
}

/** § 48a Abs. 1 EStG: the 10th of the following month, or the next working day. */
export function declarationDue(ofMonth: string, place: Place): string {
  const next = addMonths(`${ofMonth}-01`, 1)
  return nextWorkday(makeDate(year(next), month(next), buildRate('withholdingDay', next)), place)
}
