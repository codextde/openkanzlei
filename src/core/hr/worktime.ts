import { addDays, day, endOfMonth, makeDate, month, weekday, year, type IsoDate } from '../dates.ts'
import type { Place } from '../tax/deadlines.ts'
import { eachDay, holidayName } from './days.ts'

/** Local time in Germany: "2026-12-28T07:30". */
export type LocalTime = string

export interface Shift {
  start: LocalTime
  end: LocalTime
  /** Breaks taken by the clock. */
  breaks?: [from: LocalTime, to: LocalTime][]
  /** Breaks entered as a number; they are put into the middle of the shift. */
  breakMinutes?: number
}

const lastSunday = (y: number, m: number): IsoDate => {
  const end = endOfMonth(makeDate(y, m, 1))
  return addDays(end, -(weekday(end) % 7))
}
/** Minutes since 1970 in real time, so that a night with a change to summer time has the right length. */
export function instant(t: LocalTime): number {
  const date = t.slice(0, 10)
  const [y, m] = [year(date), month(date)]
  const summer = m === 3 ? t >= `${lastSunday(y, 3)}T03:00` : m === 10 ? t < `${lastSunday(y, 10)}T03:00` : m > 3 && m < 10
  return Date.parse(`${t}:00Z`) / 60_000 - (summer ? 120 : 60)
}
export const minutesBetween = (from: LocalTime, to: LocalTime): number => instant(to) - instant(from)
const later = (t: LocalTime, minutes: number): LocalTime => new Date(Date.parse(`${t}:00Z`) + minutes * 60_000).toISOString().slice(0, 16)

function breakSpans(s: Shift): [LocalTime, LocalTime][] {
  if (s.breaks?.length) return s.breaks
  if (!s.breakMinutes) return []
  const middle = Math.floor((minutesBetween(s.start, s.end) - s.breakMinutes) / 2)
  const from = later(s.start, middle)
  return [[from, later(from, s.breakMinutes)]]
}
export const breakTotal = (s: Shift): number => breakSpans(s).reduce((n, [a, b]) => n + minutesBetween(a, b), 0)
/** Only interruptions of 15 minutes and more are breaks in the sense of § 4 ArbZG. */
const legalBreaks = (s: Shift) => breakSpans(s).filter(([a, b]) => minutesBetween(a, b) >= 15)
export const workMinutes = (s: Shift): number => minutesBetween(s.start, s.end) - breakTotal(s)

/** Minutes of break the law asks for. */
export function requiredBreak(workedMinutes: number, youth = false): number {
  if (youth) return workedMinutes > 360 ? 60 : workedMinutes > 270 ? 30 : 0
  return workedMinutes > 540 ? 45 : workedMinutes > 360 ? 30 : 0
}

export interface Finding {
  rule: 'max' | 'break' | 'stretch' | 'rest' | 'sunday' | 'night' | 'week'
  /** bad: not allowed. warn: allowed under conditions. */
  level: 'bad' | 'warn'
  text: string
}
export interface CheckContext {
  place: Place
  /** End of the shift before. */
  previousEnd?: LocalTime | null
  /** Under 18 (JArbSchG). */
  youth?: boolean
  /** Pregnant or breastfeeding (MuSchG). */
  expecting?: boolean
}

const h = (minutes: number) => `${Math.floor(minutes / 60)}:${String(Math.round(minutes % 60)).padStart(2, '0')} Std.`

/** Checks the shifts of one working day against the Arbeitszeitgesetz. */
export function checkDay(shifts: Shift[], c: CheckContext): Finding[] {
  const list = [...shifts].sort((a, b) => a.start.localeCompare(b.start))
  const first = list[0]
  if (!first) return []
  const out: Finding[] = []
  const date = first.start.slice(0, 10)
  const worked = list.reduce((n, s) => n + workMinutes(s), 0)
  const limit = c.youth ? 480 : c.expecting ? 510 : 600
  if (worked > limit) out.push({ rule: 'max', level: 'bad', text: `${h(worked)} gearbeitet, erlaubt sind ${h(limit)} am Tag (${c.youth ? '§ 8 JArbSchG' : c.expecting ? '§ 4 MuSchG' : '§ 3 ArbZG'}).` })

  // Gaps between two shifts of a day count as breaks.
  const gaps = list.slice(1).map((s, i): [LocalTime, LocalTime] => [list[i]!.end, s.start])
  const pauses = [...list.flatMap(legalBreaks), ...gaps.filter(([a, b]) => minutesBetween(a, b) >= 15)].sort((a, b) => a[0].localeCompare(b[0]))
  const paused = pauses.reduce((n, [a, b]) => n + minutesBetween(a, b), 0)
  const need = requiredBreak(worked, c.youth)
  if (paused < need) out.push({ rule: 'break', level: 'bad', text: `Nur ${Math.max(0, paused)} Minuten Pause, vorgeschrieben sind ${need} (${c.youth ? '§ 11 JArbSchG' : '§ 4 ArbZG'}).` })
  else {
    let from = first.start
    let longest = 0
    for (const [a, b] of [...pauses, [list.at(-1)!.end, list.at(-1)!.end] as [LocalTime, LocalTime]]) {
      longest = Math.max(longest, minutesBetween(from, a))
      from = b
    }
    const stretch = c.youth ? 270 : 360
    if (longest > stretch) out.push({ rule: 'stretch', level: 'bad', text: `${h(longest)} ohne Pause gearbeitet, erlaubt sind ${h(stretch)} am Stück.` })
  }
  if (c.previousEnd) {
    const rest = minutesBetween(c.previousEnd, first.start)
    const least = c.youth ? 720 : 660
    if (rest < least) out.push({ rule: 'rest', level: 'bad', text: `Nur ${h(rest)} Ruhezeit nach der letzten Schicht, vorgeschrieben sind ${least / 60} Stunden (${c.youth ? '§ 13 JArbSchG' : '§ 5 ArbZG'}).` })
  }
  const holiday = holidayName(date, c.place)
  if (holiday || weekday(date) === 7) {
    const text = holiday ? `Arbeit am Feiertag (${holiday})` : 'Arbeit am Sonntag'
    out.push({ rule: 'sunday', level: c.youth || c.expecting ? 'bad' : 'warn', text: `${text}: nur in Ausnahmen erlaubt, mit Ersatzruhetag (§§ 9 bis 11 ArbZG).` })
  }
  if ((c.youth || c.expecting) && Object.values(supplementMinutes(list, c.place)).slice(0, 2).some((m) => m > 0)) out.push({ rule: 'night', level: 'bad', text: `Arbeit zwischen 20 und 6 Uhr (${c.youth ? '§ 14 JArbSchG' : '§ 5 MuSchG'}).` })
  return out
}

/** Average minutes per Werktag (Monday to Saturday, without holidays and days off) over the 24 weeks up to a day. */
export function averageDay(worked: Map<IsoDate, number>, to: IsoDate, place: Place, off: (date: IsoDate) => boolean): number {
  const from = addDays(to, -24 * 7 + 1)
  let minutes = 0
  let days = 0
  for (const d of eachDay(from, to)) {
    const m = worked.get(d) ?? 0
    minutes += m
    if (weekday(d) < 7 && !holidayName(d, place) && !off(d)) days++
  }
  return days ? minutes / days : 0
}

/** Minutes for which supplements are free of tax (§ 3b EStG), by rate. Night comes on top of Sunday or holiday. */
export interface Supplements {
  night25: number
  night40: number
  sunday50: number
  holiday125: number
  holiday150: number
}
export const noSupplements = (): Supplements => ({ night25: 0, night40: 0, sunday50: 0, holiday125: 0, holiday150: 0 })

function dayRate(date: IsoDate, hour: number, place: Place): 0 | 50 | 125 | 150 {
  const md = date.slice(5)
  if (md === '12-25' || md === '12-26' || md === '05-01' || (md === '12-24' && hour >= 14)) return 150
  if (holidayName(date, place) || (md === '12-31' && hour >= 14)) return 125
  return weekday(date) === 7 ? 50 : 0
}

export function supplementMinutes(shifts: Shift[], place: Place): Supplements {
  const out = noSupplements()
  for (const s of shifts) {
    // Working time without breaks, cut at the hours where a rate changes.
    let from = s.start
    const spans: [LocalTime, LocalTime][] = []
    for (const [a, b] of [...breakSpans(s)].sort((x, y) => x[0].localeCompare(y[0]))) {
      if (a > from) spans.push([from, a])
      from = b
    }
    if (from < s.end) spans.push([from, s.end])
    for (const [start, end] of spans) {
      let a = start
      while (a < end) {
        const date = a.slice(0, 10)
        const hour = Number(a.slice(11, 13))
        const cut = [4, 6, 14, 20].find((x) => x > hour)
        const next = cut === undefined ? `${addDays(date, 1)}T00:00` : `${date}T${String(cut).padStart(2, '0')}:00`
        const b = next < end ? next : end
        const minutes = minutesBetween(a, b)
        const beforeMidnight = s.start.slice(0, 10) < date
        if (hour >= 20 || hour < 6) out[hour < 4 && beforeMidnight ? 'night40' : 'night25'] += minutes
        const rate = Math.max(dayRate(date, hour, place), hour < 4 && beforeMidnight ? dayRate(addDays(date, -1), 23, place) : 0)
        if (rate === 50) out.sunday50 += minutes
        else if (rate === 125) out.holiday125 += minutes
        else if (rate === 150) out.holiday150 += minutes
        a = b
      }
    }
  }
  return out
}

/** § 17 Abs. 1 MiLoG: start, end and length have to be written down within seven days. */
export const recordedLate = (workDay: IsoDate, recordedAt: IsoDate): boolean => recordedAt > addDays(workDay, 7)
export const ageOn = (birthDate: IsoDate, date: IsoDate): number => year(date) - year(birthDate) - (month(date) * 100 + day(date) < month(birthDate) * 100 + day(birthDate) ? 1 : 0)
