import law from '../../data/closing.json' with { type: 'json' }
import { diffDays, type IsoDate } from '../dates.ts'
import { type Cents, round, sum } from '../money.ts'

const months = Object.keys(law.discount.months).sort()

/** Rate of the Bundesbank for a term in years on a balance sheet date, in percent; the last published month when the date lies ahead. */
export function discountRate(date: IsoDate, years: number): { rate: number; month: string } {
  const month = months.filter((m) => m <= date.slice(0, 7)).at(-1) ?? months[0]!
  const list = (law.discount.months as Record<string, number[]>)[month]!
  const at = (n: number) => list[Math.min(list.length, Math.max(1, n)) - 1]!
  const low = Math.floor(years)
  // Between two whole years the rate is taken in proportion (§ 6 RückAbzinsV leaves whole years; the difference is below a hundredth).
  return { rate: round(at(low) + (at(low + 1) - at(low)) * (years - low), 2) / 100, month }
}
export const taxDiscountRate = law.taxDiscount.basisPoints / 100

export const termInYears = (from: IsoDate, due: IsoDate): number => Math.max(0, diffDays(from, due) / 365)

/** Present value of a provision; a term up to one year is not discounted (§ 253 Abs. 2 Satz 1 HGB). */
export function presentValue(amount: Cents, years: number, rate: number): Cents {
  return years > 1 ? round(amount / (1 + rate / 100) ** years) : amount
}

export interface ProvisionInput {
  /** Balance sheet dates. */
  start: IsoDate
  end: IsoDate
  opening: Cents
  /** What of the opening amount was needed for its purpose this year. */
  used: Cents
  /** Amount needed at the end of the year, before discounting. */
  need: Cents
  due: IsoDate | null
  /** Rate at the end of the year; the Bundesbank's when missing. */
  rate: number | null
  /** What last year ended with; `due` when it was another day. */
  previous: { need: Cents; rate: number | null; due?: IsoDate | null } | null
  /** Settled every year (cost of the accounts, holidays): the rest is released and the new amount added in full. */
  yearly: boolean
  /** same: tax follows. discount: 5.5 % (§ 6 Abs. 1 Nr. 3a EStG). none: not allowed (§ 5 Abs. 4a EStG). */
  tax: 'same' | 'discount' | 'none'
}
export interface ProvisionYear {
  opening: Cents
  used: Cents
  released: Cents
  added: Cents
  /** Unwinding of the discount and a lower rate: interest expense (§ 277 Abs. 5 HGB). */
  interest: Cents
  /** Value lost to a higher rate or a later day: interest income, never a release (§ 277 Abs. 5 HGB). */
  discount: Cents
  closing: Cents
  tax: Cents
  rate: number | null
  years: number
}

/** One line of the schedule of provisions: opening - used - released - discount + added + interest = closing. */
export function provisionYear(i: ProvisionInput): ProvisionYear {
  const years = i.due ? termInYears(i.end, i.due) : 0
  const rate = years > 1 ? (i.rate ?? discountRate(i.end, years).rate) : null
  const closing = rate === null ? i.need : presentValue(i.need, years, rate)
  // Tax value: never above the commercial value (R 6.11 Abs. 3 EStR).
  const tax = i.tax === 'none' ? 0 : i.tax === 'discount' ? Math.min(closing, presentValue(i.need, years, taxDiscountRate)) : closing
  const used = Math.min(i.used, i.opening)
  const rest = i.opening - used
  const line = { opening: i.opening, used, closing, tax, rate, years }
  if (i.yearly) return { ...line, released: rest, added: closing, interest: 0, discount: 0 }
  // The part of last year's need that is still there, first at the old rate, then at the new one. What is left is a change of the need.
  const kept = i.previous && i.opening ? (i.previous.need * rest) / i.opening : null
  const unwound = kept === null ? rest : i.previous!.rate === null ? round(kept) : round(presentValue(kept, termInYears(i.end, i.previous!.due ?? i.due!), i.previous!.rate))
  const revalued = kept === null ? rest : rate === null ? round(kept) : presentValue(kept, years, rate)
  const effects = [unwound - rest, revalued - unwound]
  const change = closing - revalued
  return { ...line, released: Math.max(0, -change), added: Math.max(0, change), interest: sum(effects.filter((e) => e > 0)), discount: -sum(effects.filter((e) => e < 0)) || 0 }
}
