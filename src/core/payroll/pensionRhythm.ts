import { addMonths, daysInMonth, diffDays, endOfMonth, formatMonth, type IsoDate } from '../dates.ts'
import { type Cents, round } from '../money.ts'
import type { Pension, PensionPart } from './pensionKinds.ts'
import type { EmployeeRecord } from './record.ts'

/** Pensions paid for several months at once: every quarter, half-year or year. The amount in the record stays the one of a month. */
export type Rhythm = NonNullable<PensionPart['rhythm']>

type Person = Pick<EmployeeRecord, 'pension' | 'start' | 'end'>
/** The pensions as they are in a month. */
export type PensionAt = (month: string) => Pension | null

/** What a payment holds for one month. */
export interface MonthShare {
  month: string
  amount: Cents
  /** Days of the month the pension runs, 30 for a whole month. */
  days: number
}

const step = (month: string, n: number) => addMonths(`${month}-01`, n).slice(0, 7)
const numberOf = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5))
const first = (...days: (IsoDate | null)[]) => days.filter((d): d is IsoDate => d !== null).sort()[0] ?? null
const lastDay = (p: PensionPart, e: Person) => first(p.end, e.end)
const runs = (p: PensionPart, e: Person, month: string) => {
  const end = lastDay(p, e)
  return p.start <= endOfMonth(`${month}-01`) && e.start <= endOfMonth(`${month}-01`) && (!end || end >= `${month}-01`)
}

/** Month in which the pension for a month is paid. One that begins or ends in between is paid then. */
export function paidIn(p: PensionPart, e: Person, month: string): string {
  const r = p.rhythm
  if (!r) return month
  const past = (((numberOf(month) - r.pays) % r.months) + r.months) % r.months
  if (r.advance) {
    const due = step(month, -past)
    const start = (p.start > e.start ? p.start : e.start).slice(0, 7)
    return due < start ? start : due
  }
  const due = step(month, past ? r.months - past : 0)
  const end = lastDay(p, e)?.slice(0, 7)
  return end && end < due ? end : due
}

function share(p: PensionPart, e: Person, month: string): MonthShare {
  const all = daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5)))
  const from = [`${month}-01`, p.start, e.start].sort().at(-1)!
  const to = first(endOfMonth(`${month}-01`), e.pension?.fullEnd ? null : lastDay(p, e))!
  const days = diffDays(from, to) + 1
  return { month, amount: days === all ? p.amount : round((p.amount * days) / all), days: days === all ? 30 : days }
}

/** The months a payment in `month` is for, with the amount each of them had. */
export function monthShares(ref: string, e: Person, month: string, at: PensionAt = () => e.pension): MonthShare[] {
  return Array.from({ length: 23 }, (_, i) => step(month, i - 11)).flatMap((m) => {
    const p = at(m)?.list.find((x) => x.ref === ref)
    return p && runs(p, e, m) && paidIn(p, e, m) === month ? [share(p, e, m)] : []
  })
}

/** A change from `date` on touches the payment made in advance for that month. */
export const paidSince = (e: Person, date: IsoDate): IsoDate =>
  (e.pension?.list ?? []).filter((p) => p.rhythm?.advance).map((p) => `${paidIn(p, { ...e, end: null }, date.slice(0, 7))}-01`).concat(date).sort()[0]!

/** What is still paid in the year after `month`; needed to tax one-time pay with the pay of the year. */
export function pensionRest(e: Person, month: string, at: PensionAt = () => e.pension): Cents {
  const later = Array.from({ length: 12 - Number(month.slice(5)) }, (_, i) => step(month, i + 1))
  const refs = [...new Set(later.concat(month).flatMap((m) => at(m)?.list.map((p) => p.ref) ?? []))]
  return later.flatMap((m) => refs.flatMap((ref) => monthShares(ref, e, m, at))).reduce((n, s) => n + s.amount, 0)
}

export const hasRhythm = (pension: Pension | null): boolean => pension?.list.some((p) => p.rhythm) ?? false
export const monthsText = (shares: MonthShare[]): string => (shares.length === 1 ? formatMonth(shares[0]!.month) : `${formatMonth(shares[0]!.month)} bis ${formatMonth(shares.at(-1)!.month)}`)

/**
 * Law and tax look at each month alone. `count` gets what is paid for one month and gives its figures; other pensions that were
 * paid in an earlier month have used their part of the limits already, so only the difference is added.
 */
export function monthByMonth<P extends { amount: Cents; shares?: MonthShare[] }, R>(parts: P[], month: string, count: (parts: P[], month: string, days: number | null) => R, add: (a: R, b: R, sign: 1 | -1) => R): R {
  const covered = [...new Set(parts.flatMap((p) => p.shares?.map((s) => s.month) ?? []))].filter((m) => m !== month).sort()
  const of = (m: string, only = false) => parts.flatMap((p) => {
    if (!p.shares) return [p]
    // One-time pay belongs to the month of the payment.
    const more = m === month ? p.amount - p.shares.reduce((n, s) => n + s.amount, 0) : 0
    const amount = (only ? 0 : (p.shares.find((s) => s.month === m)?.amount ?? 0)) + more
    return amount ? [{ ...p, amount }] : []
  })
  const daysOf = (m: string) => parts.flatMap((p) => p.shares?.filter((s) => s.month === m).map((s) => s.days) ?? []).sort((a, b) => b - a)[0] ?? null
  return covered.reduce((sum, m) => add(add(sum, count(of(m), m, daysOf(m)), 1), count(of(m, true), m, daysOf(m)), -1), count(of(month), month, null))
}
