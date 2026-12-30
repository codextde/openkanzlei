import { type IsoDate, makeDate, year as yearOf } from '../dates.ts'
import { allocate, type Cents, round } from '../money.ts'

export interface Due {
  date: IsoDate
  amount: Cents
}
/** 15 February, May, August and November (§ 28 Abs. 1 GrStG, § 19 Abs. 1 GewStG). */
export const quarterDays = (year: number): IsoDate[] => [2, 5, 8, 11].map((m) => makeDate(year, m, 15))

/** Assessment basis times multiplier. */
export const byMultiplier = (basis: Cents, multiplier: number): Cents => round((basis * multiplier) / 100)

/** Due dates of the land tax: quarters, small amounts once or twice a year, on request one payment on 1 July (§ 28 GrStG). */
export function landTaxDues(amount: Cents, year: number, options: { yearly?: boolean; small?: boolean } = {}): Due[] {
  if (amount === 0) return []
  if (options.small !== false && amount <= 1500) return [{ date: makeDate(year, 8, 15), amount }]
  if (options.yearly) return [{ date: makeDate(year, 7, 1), amount }]
  if (options.small !== false && amount <= 3000) return split(amount, [makeDate(year, 2, 15), makeDate(year, 8, 15)])
  return split(amount, quarterDays(year))
}
export function split(amount: Cents, dates: IsoDate[]): Due[] {
  const parts = allocate(amount, dates.map(() => 1))
  return dates.map((date, i) => ({ date, amount: parts[i]! }))
}

/** Prepayments of the trade tax: a quarter each, whole euros, nothing below 50 euros (§ 19 Abs. 2, 5 GewStG). */
export function tradeTaxPrepayments(basis: Cents, multiplier: number, year: number): Due[] {
  const each = Math.floor(byMultiplier(basis, multiplier) / 400) * 100
  return each < 5000 ? [] : quarterDays(year).map((date) => ({ date, amount: each }))
}

export interface RateRow {
  validFrom: IsoDate
  value: number
}
/** Rate in force on a day. */
export const rateOn = (rates: RateRow[], day: IsoDate): number | null => rates.filter((r) => r.validFrom <= day).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0]?.value ?? null

/** Months 1 to 12 of the year in which the object exists; a month that has begun counts. */
function liableMonths(year: number, start: IsoDate, end: IsoDate | null): number[] {
  const first = yearOf(start) < year ? 1 : yearOf(start) > year ? 13 : Number(start.slice(5, 7))
  const last = !end || yearOf(end) > year ? 12 : yearOf(end) < year ? 0 : Number(end.slice(5, 7))
  return Array.from({ length: 12 }, (_, i) => i + 1).filter((m) => m >= first && m <= last)
}

interface YearlyCharge {
  amount: Cents
  months: number
  /** Parts of the year with one rate. */
  parts: { from: number; to: number; rate: Cents }[]
}
/** A yearly charge by months, each month at the rate in force on its first day. `rate` is in cents per unit and year. */
export function yearlyCharge(quantity: number, rates: RateRow[], year: number, start: IsoDate, end: IsoDate | null): YearlyCharge {
  const parts: YearlyCharge['parts'] = []
  let twelfths = 0
  const months = liableMonths(year, start, end)
  for (const m of months) {
    const rate = rateOn(rates, makeDate(year, m, 1))
    if (rate === null) throw new RangeError(`Für ${String(m).padStart(2, '0')}/${year} ist kein Satz hinterlegt.`)
    twelfths += rate
    const last = parts.at(-1)
    if (last && last.rate === rate && last.to === m - 1) last.to = m
    else parts.push({ from: m, to: m, rate })
  }
  return { amount: round((twelfths * quantity) / 12), months: months.length, parts }
}
/** A charge by consumption; a change of the rate in the year splits the quantity by months. `rate` may have fractions of a cent. */
export function consumptionCharge(quantity: number, rates: RateRow[], year: number, start: IsoDate, end: IsoDate | null): YearlyCharge {
  const charge = yearlyCharge(0, rates, year, start, end)
  const total = charge.months
  const amount = total ? charge.parts.reduce((n, p) => n + (quantity * p.rate * (p.to - p.from + 1)) / total, 0) : 0
  return { ...charge, amount: round(amount) }
}

/**
 * What a new assessment changes for days already announced. Due days after the notice takes effect change in place, the
 * past is settled in one sum on `payBy`: one month after the notice (§ 30 Abs. 1 GrStG, § 20 Abs. 1 GewStG), money back at once.
 */
export function changes(before: Due[], after: Due[], effective: IsoDate, payBy: IsoDate): Due[] {
  const total = (list: Due[], test: (d: IsoDate) => boolean) => list.filter((d) => test(d.date)).reduce((n, d) => n + d.amount, 0)
  const result: Due[] = []
  const past = total(after, (d) => d <= effective) - total(before, (d) => d <= effective)
  if (past) result.push({ date: past > 0 ? payBy : effective, amount: past })
  for (const date of [...new Set([...before, ...after].map((d) => d.date))].filter((d) => d > effective).sort()) {
    const amount = total(after, (d) => d === date) - total(before, (d) => d === date)
    if (amount) result.push({ date, amount })
  }
  return result
}
