import { addMonths, makeDate, month, monthsBetween, startOfMonth, year } from '../../dates.ts'
import { type Cents, round } from '../../money.ts'

export const intervals = { year: { label: 'jährlich', months: 12 }, half: { label: 'halbjährlich', months: 6 }, quarter: { label: 'vierteljährlich', months: 3 }, month: { label: 'monatlich', months: 1 } } as const
export type Interval = keyof typeof intervals
export const intervalIds = Object.keys(intervals) as [Interval, ...Interval[]]

export interface Fee {
  amount: Cents
  interval: Interval
  /** Members who join or leave during a period pay for the months they are there. */
  prorated: boolean
}
export interface Membership {
  joined: string
  left: string | null
}
/** The period of the interval a month belongs to: quarters and halves start in January, April, July, October. */
export function periodOf(interval: Interval, date: string): { from: string; to: string; label: string } {
  const length = intervals[interval].months
  const first = Math.floor((month(date) - 1) / length) * length + 1
  const from = makeDate(year(date), first, 1)
  const next = addMonths(from, length)
  const label = { year: `${year(from)}`, half: `${first === 1 ? 1 : 2}. Halbjahr ${year(from)}`, quarter: `${(first + 2) / 3}. Quartal ${year(from)}`, month: `${String(month(from)).padStart(2, '0')}/${year(from)}` }[interval]
  return { from, to: next, label }
}
/** What a member owes for a period that starts on `from`; `to` is the first day after it. */
export function dueFor(fee: Fee, m: Membership, from: string, to: string): Cents {
  if (m.joined >= to || (m.left !== null && m.left < from)) return 0
  if (!fee.prorated) return fee.amount
  const months = monthsBetween(from, to)
  const start = m.joined > from ? startOfMonth(m.joined) : from
  const end = m.left !== null && m.left < to ? addMonths(startOfMonth(m.left), 1) : to
  return round((fee.amount * monthsBetween(start, end)) / months)
}
export const ageOn = (born: string, day: string): number => year(day) - year(born) - (day.slice(5) < born.slice(5) ? 1 : 0)

/** AEAO zu § 52 Nr. 1.1: average per member, admission fee per new member. */
export const averages = (i: { dues: Cents; members: number; entryFees: Cents; joined: number }): { fee: Cents | null; entry: Cents | null } => ({ fee: i.members ? round(i.dues / i.members) : null, entry: i.joined ? round(i.entryFees / i.joined) : null })
