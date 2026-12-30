import { addDays, addMonths, endOfMonth, formatMonth, type IsoDate, weekday } from '../dates.ts'

export type Repeat = 'week' | 'month' | 'quarter' | 'year'

const steps: Record<Exclude<Repeat, 'week'>, number> = { month: 1, quarter: 3, year: 12 }

/** Next turn of a repeating task; the last day of a month stays the last day. */
export function nextDue(due: IsoDate, repeat: Repeat): IsoDate {
  if (repeat === 'week') return addDays(due, 7)
  const next = addMonths(due, steps[repeat])
  return due === endOfMonth(due) ? endOfMonth(next) : next
}

/** "2026-11" -> "2026-12", "2026" -> "2027". */
export function nextPeriod(period: string, repeat: Repeat): string {
  if (/^\d{4}$/.test(period)) return String(Number(period) + 1)
  return repeat === 'week' ? period : addMonths(`${period}-01`, steps[repeat]).slice(0, 7)
}

/** "2026-11" -> "November 2026" */
export const periodLabel = (period: string | null | undefined): string => (!period ? '' : /^\d{4}-\d\d$/.test(period) ? formatMonth(period) : period)

/** Minutes from "1:30", "1,5", "90m", "1h30", ":45"; a plain number up to 12 means hours. Null when unreadable. */
export function parseMinutes(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, '')
  if (!t) return null
  const clock = t.match(/^(\d{0,2}):(\d{1,2})$/) ?? t.match(/^(\d{1,2})h(\d{1,2})m?$/)
  if (clock) return Number(clock[2]) > 59 ? null : Number(clock[1] || 0) * 60 + Number(clock[2])
  const plain = t.match(/^(\d+(?:[.,]\d+)?)(h|m|min)?$/)
  if (!plain) return null
  const n = Number(plain[1]!.replace(',', '.'))
  const minutes = plain[2] === 'h' || (!plain[2] && n <= 12) ? n * 60 : n
  return minutes > 0 && minutes <= 24 * 60 ? Math.round(minutes) : null
}

/** 95 -> "1:35" */
export const formatMinutes = (minutes: number): string => `${minutes < 0 ? '-' : ''}${Math.floor(Math.abs(minutes) / 60)}:${String(Math.abs(minutes) % 60).padStart(2, '0')}`

export interface Absence {
  start: IsoDate
  end: IsoDate
  half?: boolean | number
}

/** Working minutes in a span: the person's week without public holidays and absences. `week` starts on Monday. */
export function workMinutes(from: IsoDate, to: IsoDate, week: number[], isHoliday: (day: IsoDate) => boolean, absences: Absence[] = []): { plan: number; absent: number } {
  let plan = 0
  let absent = 0
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const minutes = week[weekday(day) - 1] ?? 0
    if (minutes === 0 || isHoliday(day)) continue
    plan += minutes
    const away = absences.find((a) => a.start <= day && a.end >= day)
    if (away) absent += away.half ? minutes / 2 : minutes
  }
  return { plan, absent: Math.round(absent) }
}

/** Budget of an engagement per month between start and due, evenly, without losing a minute. */
export function spreadBudget(minutes: number, start: IsoDate, due: IsoDate): Map<string, number> {
  const months: string[] = []
  for (let m = `${start.slice(0, 7)}-01`; m <= due; m = addMonths(m, 1)) months.push(m.slice(0, 7))
  if (months.length === 0) months.push(due.slice(0, 7))
  const each = Math.floor(minutes / months.length)
  return new Map(months.map((m, i) => [m, each + (i < minutes - each * months.length ? 1 : 0)]))
}
