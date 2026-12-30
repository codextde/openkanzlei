import { addMonths, type IsoDate } from '../../dates.ts'
import type { Cents } from '../../money.ts'
import { nextWorkday, type Place } from '../deadlines.ts'
import { mulDiv } from '../est.ts'

/** Tax deducted from payments for construction work, §§ 48 to 48d EStG. Law as of 2026-12-28. */

/** § 48 Abs. 1 Satz 1 EStG, percent. */
export const BUILDING_RATE = 15
/** § 48 Abs. 2 Satz 1 EStG: 15,000 euro when the client only has rents free of VAT under § 4 Nr. 12 Satz 1 UStG. */
export const buildingLimit = (rentOnly: boolean): Cents => (rentOnly ? 1_500_000 : 500_000)

export interface BuildingPayment {
  id: number
  paidOn: IsoDate
  /** Invoice amount that is paid. */
  amount: Cents
  /** VAT the client owes itself (§ 13b UStG); part of the price all the same (§ 48 Abs. 3 EStG). */
  reverseVat: Cents
  /** certificate: valid on the day of payment (§ 48b EStG). flats: not more than two let flats (§ 48 Abs. 1 Satz 2 EStG). */
  free: 'certificate' | 'flats' | null
  /** Further work expected this year, as seen on the day of payment. */
  expected: Cents
}
export interface BuildingTax {
  id: number
  base: Cents
  /** Part of the tax for earlier payments of the year. */
  madeUp: Cents
  tax: Cents
  payout: Cents
  free: 'certificate' | 'flats' | 'limit' | null
  /** Price of the year so far that counts for the limit. */
  counted: Cents
}

/** Payments of one contractor. A payment depends only on those before it. */
export function buildingTax(payments: BuildingPayment[], rentOnly: boolean): BuildingTax[] {
  const limit = buildingLimit(rentOnly)
  const years = new Map<string, { counted: Cents; withheld: Cents }>()
  return payments.toSorted((a, b) => a.paidOn.localeCompare(b.paidOn) || a.id - b.id).map((p) => {
    const base = p.amount + p.reverseVat
    const year = years.get(p.paidOn.slice(0, 4)) ?? { counted: 0, withheld: 0 }
    years.set(p.paidOn.slice(0, 4), year)
    if (p.free) return { id: p.id, base, madeUp: 0, tax: 0, payout: p.amount, free: p.free, counted: year.counted }
    year.counted += base
    if (year.counted + p.expected <= limit) return { id: p.id, base, madeUp: 0, tax: 0, payout: p.amount, free: 'limit', counted: year.counted }
    const tax = Math.min(p.amount, mulDiv(year.counted, BUILDING_RATE, 100, 'down') - year.withheld)
    year.withheld += tax
    return { id: p.id, base, madeUp: Math.max(0, tax - mulDiv(base, BUILDING_RATE, 100, 'down')), tax, payout: p.amount - tax, free: null, counted: year.counted }
  })
}

/** § 48a Abs. 1 Satz 1 EStG. `month` is "2026-11". */
export const buildingDue = (month: string, place: Place): IsoDate => nextWorkday(addMonths(`${month}-10`, 1), place)

/** § 12 Abs. 1 UStG */
export const reverseVat = (net: Cents): Cents => mulDiv(net, 19, 100)
