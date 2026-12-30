import data from '../../data/basiszins.json' with { type: 'json' }
import { addDays, diffDays, type IsoDate, makeDate, weekday, year } from '../dates.ts'
import { type Cents, round } from '../money.ts'

/** Base rate, § 247 BGB, new every half year. */
export const baseRates: { from: IsoDate; rate: number }[] = data.rates
export const baseRateAt = (day: IsoDate): number => (baseRates.findLast((r) => r.from <= day) ?? baseRates[0]!).rate
/** The base rate of the newest half year is known until this day. */
export const baseRateUntil: IsoDate = (() => {
  const last = baseRates.at(-1)!.from
  return last.endsWith('-01-01') ? `${last.slice(0, 4)}-06-30` : `${last.slice(0, 4)}-12-31`
})()

/** § 288 Abs. 1 and 2 BGB: points above the base rate. */
export const defaultPoints = (consumer: boolean): number => (consumer ? 5 : 9)
/** § 288 Abs. 5 BGB, only between businesses. */
export const flatFee: Cents = 40_00

/** Interest from before this day is barred: three years from the end of the year it arose in (§§ 195, 199 Abs. 1 BGB). */
export const claimableSince = (day: IsoDate): IsoDate => makeDate(year(day) - 3, 1, 1)

export interface InterestStep {
  from: IsoDate
  to: IsoDate
  days: number
  amount: Cents
  rate: number
  interest: number
}

/** Interest on what was open on each day, both days counted; actual days over 365 or 366. `steps`: open amount from a day on. */
export function defaultInterest(steps: { from: IsoDate; amount: Cents }[], from: IsoDate, to: IsoDate, points: number): { total: Cents; steps: InterestStep[] } {
  const result: InterestStep[] = []
  if (to < from) return { total: 0, steps: result }
  const cuts = new Set([from])
  for (const day of [...steps.map((s) => s.from), ...baseRates.map((r) => r.from)]) if (day > from && day <= to) cuts.add(day)
  for (let y = year(from) + 1; y <= year(to); y++) cuts.add(makeDate(y, 1, 1))
  const days = [...cuts].sort()
  days.forEach((start, i) => {
    const end = i + 1 < days.length ? addDays(days[i + 1]!, -1) : to
    const amount = steps.findLast((s) => s.from <= start)?.amount ?? 0
    if (amount <= 0) return
    const count = diffDays(start, end) + 1
    const y = year(start)
    const length = diffDays(makeDate(y, 1, 1), makeDate(y + 1, 1, 1))
    const rate = round(baseRateAt(start) + points, 2)
    result.push({ from: start, to: end, days: count, amount, rate, interest: (amount * rate * count) / 100 / length })
  })
  return { total: round(result.reduce((n, s) => n + s.interest, 0)), steps: result }
}

/**
 * First day with interest. due: the day after an agreed due date (§ 286 Abs. 2 Nr. 1 BGB). law: the day after the first reminder,
 * between businesses at the latest 30 days after the due date (§ 286 Abs. 1 and 3 BGB). A due date on a weekend moves to Monday (§ 193 BGB).
 */
export function defaultStart(dueDate: IsoDate, mode: 'law' | 'due', consumer: boolean, firstReminder: IsoDate | null): IsoDate | null {
  const due = weekday(dueDate) > 5 ? addDays(dueDate, 8 - weekday(dueDate)) : dueDate
  if (mode === 'due') return addDays(due, 1)
  const reminded = firstReminder && firstReminder >= due ? addDays(firstReminder, 1) : null
  const later = consumer ? null : addDays(due, 31)
  return reminded && later ? (reminded < later ? reminded : later) : (reminded ?? later)
}
