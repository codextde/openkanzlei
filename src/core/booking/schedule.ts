import { addDays, addMonths, diffDays, endOfMonth, type IsoDate, makeDate, monthNames, daysInMonth, month as monthOf, pad, year as yearOf } from '../dates.ts'
import { allocate, type Cents } from '../money.ts'

export const rhythms = { month: 'monatlich', quarter: 'vierteljährlich', half: 'halbjährlich', year: 'jährlich' } as const
export type Rhythm = keyof typeof rhythms
const step: Record<Rhythm, number> = { month: 1, quarter: 3, half: 6, year: 12 }

export interface Schedule {
  every: Rhythm
  /** 31 means the last day of every month. */
  day: number
  /** "YYYY-MM", the first time. */
  start: string
  end: string | null
}
export interface Occurrence {
  month: string
  date: IsoDate
}

const dayIn = (month: string, day: number): IsoDate => {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return makeDate(y, m, Math.min(day, daysInMonth(y, m)))
}

/** All dates of a schedule up to and including a day. */
export function occurrences(s: Schedule, until: IsoDate): Occurrence[] {
  const list: Occurrence[] = []
  for (let first = `${s.start}-01`; !s.end || first.slice(0, 7) <= s.end; first = addMonths(first, step[s.every])) {
    const month = first.slice(0, 7)
    const date = dayIn(month, s.day)
    if (date > until) break
    list.push({ month, date })
  }
  return list
}

/** The next dates after a day, for the preview of a schedule. */
export function upcoming(s: Schedule, after: IsoDate, count: number): Occurrence[] {
  const list: Occurrence[] = []
  for (let first = `${s.start}-01`; (!s.end || first.slice(0, 7) <= s.end) && list.length < count; first = addMonths(first, step[s.every])) {
    const month = first.slice(0, 7)
    const date = dayIn(month, s.day)
    if (date > after) list.push({ month, date })
  }
  return list
}

/** "Miete {Monat} {Jahr}" -> "Miete März 2026"; also {MM} and {Quartal}. */
export const fillText = (text: string, month: string): string =>
  text.replace(/\{(Monat|MM|Jahr|Quartal)\}/gi, (_, name: string) => {
    const m = Number(month.slice(5))
    if (name.toLowerCase() === 'monat') return monthNames[m - 1]!
    if (name.toLowerCase() === 'mm') return pad(m)
    return name.toLowerCase() === 'jahr' ? month.slice(0, 4) : String(Math.ceil(m / 3))
  })

/** § 250 HGB: an amount for a period, split over its months, equally or by days. The parts add up to the cent. */
export function spread(amount: Cents, from: IsoDate, to: IsoDate, by: 'months' | 'days'): { month: string; amount: Cents }[] {
  const months: { month: string; days: number }[] = []
  for (let start = from; start <= to; ) {
    const last = endOfMonth(start) < to ? endOfMonth(start) : to
    months.push({ month: `${yearOf(start)}-${pad(monthOf(start))}`, days: diffDays(start, last) + 1 })
    start = addDays(last, 1)
  }
  const parts = allocate(amount, months.map((m) => (by === 'days' ? m.days : 1)))
  return months.map((m, i) => ({ month: m.month, amount: parts[i]! }))
}
