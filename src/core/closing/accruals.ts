import law from '../../data/closing.json' with { type: 'json' }
import { addDays, diffDays, endOfMonth, type IsoDate, monthsBetween, startOfMonth } from '../dates.ts'
import { type Cents, round } from '../money.ts'

export interface Deferral {
  amount: Cents
  start: IsoDate
  end: IsoDate
  /** By days instead of months. */
  byDay: boolean
  /** Day of the expense or income in the books. */
  booked: IsoDate
}

/** Part of an amount that belongs to the time after a balance sheet date (§ 250 HGB, § 5 Abs. 5 Satz 1 EStG). */
export function remainder(d: Pick<Deferral, 'amount' | 'start' | 'end' | 'byDay'>, date: IsoDate): Cents {
  if (date >= d.end) return 0
  if (date < d.start) return d.amount
  const wholeMonths = d.start === startOfMonth(d.start) && d.end === endOfMonth(d.end) && date === endOfMonth(date)
  if (!d.byDay && wholeMonths) return round((d.amount * monthsBetween(date, d.end)) / (monthsBetween(d.start, d.end) + 1))
  if (!d.byDay) {
    // A contract that runs from the 15th to the 14th counts in twelfths, the started month in full.
    const total = Math.max(1, monthsBetween(d.start, addDays(d.end, 1)))
    const gone = monthsBetween(d.start, date) + 1
    return round((d.amount * Math.max(0, total - gone)) / total)
  }
  return round((d.amount * diffDays(date, d.end)) / (diffDays(d.start, d.end) + 1))
}

/** What a fiscal year changes on the deferral account: positive builds it up, negative releases it. */
export function deferralChange(d: Deferral, year: { start: IsoDate; end: IsoDate }): { opening: Cents; closing: Cents; change: Cents } {
  const opening = d.booked < year.start ? remainder(d, addDays(year.start, -1)) : 0
  const closing = d.booked <= year.end ? remainder(d, year.end) : 0
  return { opening, closing, change: closing - opening }
}

/** Below this amount deferral is a choice for tax purposes, used alike for all cases of the year (§ 5 Abs. 5 Satz 2 EStG). */
export const smallDeferral: Cents = law.smallDeferral.cents
