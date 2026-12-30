import { addDays, endOfMonth, type IsoDate, weekday } from '../dates.ts'
import { holidays, type Place } from '../tax/deadlines.ts'
import { type Abroad, type ExemptKind, exemptIn } from './abroadKinds.ts'
import type { MonthAbsence } from './month.ts'
import type { EmployeeRecord } from './record.ts'

/** Working days that were or will be worked and paid. A day with work in both countries is half abroad, but a whole day in Germany. */
export interface DayCount {
  total: number
  treaty: number
  decree: number
  home: number
}
export interface AbroadFacts {
  abroad: Abroad
  /** Master data of a month. */
  record: (month: string) => Pick<EmployeeRecord, 'start' | 'end' | 'week' | 'vacationDays'>
  place: Place
  absences: MonthAbsence[]
}
/** What splits the pay of one month. */
export interface AbroadMonth {
  regular: DayCount
  /** One-time pay follows the year, or the year it was earned in (Rn. 15). */
  once: DayCount
  lastYear: DayCount
  /** Rest of the year, for the expected pay of the year (§ 39b Abs. 3 EStG). */
  left: DayCount
  basis: 'month' | 'year' | 'final'
  /** What pay for the stay alone falls under. */
  kind: ExemptKind | null
  direct: Abroad['direct']
  countries: string[]
}

const none = (): DayCount => ({ total: 0, treaty: 0, decree: 0, home: 0 })
const add = (a: DayCount, b: DayCount): DayCount => ({ total: a.total + b.total, treaty: a.treaty + b.treaty, decree: a.decree + b.decree, home: a.home + b.home })
const touches = (s: { start: IsoDate; end: IsoDate }, month: string) => s.start <= endOfMonth(`${month}-01`) && s.end >= `${month}-01`

/** Exemption in a month: null without a stay that is covered by a certificate. */
const kindIn = (a: Abroad, month: string): ExemptKind | null => a.stays.map((s) => exemptIn(s, `${month}-01`, endOfMonth(`${month}-01`))).find((k) => k) ?? null

/** Days a person would work: hours by the weekly pattern, no public holiday. */
function* workDays(f: AbroadFacts, month: string): Generator<IsoDate> {
  const e = f.record(month)
  const free = holidays(Number(month.slice(0, 4)), f.place)
  for (let d = e.start > `${month}-01` ? e.start : `${month}-01`; d.startsWith(month) && (!e.end || d <= e.end); d = addDays(d, 1)) if (e.week[weekday(d) - 1]! > 0 && !free.some((h) => h.date === d)) yield d
}
const absent = (f: AbroadFacts, d: IsoDate, known: IsoDate) => f.absences.some((a) => a.start <= d && a.end >= d && (a.kind === 'vacation' || a.start <= known))

/** Actual working days of some months; sickness that begins after `known` is not foreseen. */
export function countDays(f: AbroadFacts, months: string[], known: IsoDate = '9999-12-31'): DayCount {
  return months.map((month) => {
    const own = f.abroad.days.find((d) => d.month === month)
    if (own) {
      const total = own.abroad + own.home + own.both
      const kind = kindIn(f.abroad, month)
      return kind ? { ...none(), total, home: own.home + own.both, [kind]: own.abroad + own.both / 2 } : { ...none(), total, home: total }
    }
    const count = none()
    for (const d of workDays(f, month)) {
      if (absent(f, d, known)) continue
      count.total++
      const kind = f.abroad.stays.map((s) => exemptIn(s, d, d)).find((k) => k)
      count[kind ?? 'home']++
    }
    return count
  }).reduce(add, none())
}

/** Months of a year in which the person is employed. */
function employed(f: AbroadFacts, year: string): string[] {
  const { start, end } = f.record(`${year}-12`)
  return Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).filter((m) => start <= endOfMonth(`${m}-01`) && (!end || end >= `${m}-01`))
}
/** Last month of the year or of the employment: here the days of the whole year are certain (Rn. 17). */
export const lastMonthOf = (e: Pick<EmployeeRecord, 'end'>, year: string): string => (e.end && e.end < `${year}-12-31` ? e.end.slice(0, 7) : `${year}-12`)

/** Expected days: what is known at the end of a month, less leave that is not entered yet (Rn. 5). */
function forecast(f: AbroadFacts, months: string[], month: string): DayCount {
  const count = countDays(f, months, endOfMonth(`${month}-01`))
  const taken = months.reduce((n, m) => n + [...workDays(f, m)].filter((d) => f.absences.some((a) => a.kind === 'vacation' && a.start <= d && a.end >= d)).length, 0)
  const open = Math.max(0, Math.round((f.record(month).vacationDays * months.length) / 12) - taken)
  // Leave is taken at home unless it is entered for the time abroad.
  const less = Math.min(open, count.home)
  return { ...count, total: count.total - less, home: count.home - less }
}

/** How the pay of a month is split, as known after the run of month `through`. null: nothing is exempt in this year. */
export function monthBasis(f: AbroadFacts, month: string, through: string): AbroadMonth | null {
  const { abroad } = f
  const year = month.slice(0, 4)
  const months = employed(f, year)
  const yearKind = months.map((m) => kindIn(abroad, m)).find((k) => k) ?? null
  const before = String(Number(year) - 1)
  const lastYear = abroad.direct.some((d) => d.to === 'lastYear') ? countDays(f, employed(f, before)) : none()
  if (!yearKind && !lastYear.treaty && !lastYear.decree) return null

  const final = through >= lastMonthOf(f.record(month), year)
  const starts = abroad.periods.filter((p) => p.startsWith(year)).sort()
  const from = starts.filter((p) => p <= month).at(-1) ?? ''
  const to = starts.find((p) => p > month) ?? '9999'
  const period = months.filter((m) => m >= from && m < to)
  const over = (list: string[]) => (final ? countDays(f, list) : forecast(f, list, month))
  const own = countDays(f, [month])
  // A month without a day of work, only leave or sickness, follows the year.
  const basis = final ? 'final' : abroad.method === 'year' || own.total === 0 ? 'year' : 'month'
  const here = abroad.stays.filter((s) => touches(s, month))
  return {
    basis, regular: basis === 'month' ? own : over(period), once: over(months), lastYear,
    left: basis === 'month' ? countDays(f, months.filter((m) => m > month), endOfMonth(`${month}-01`)) : over(period),
    kind: here.length ? kindIn(abroad, month) : yearKind,
    direct: abroad.direct,
    countries: [...new Set(abroad.stays.filter((s) => s.tax !== 'home' && s.certificate.received && s.start <= `${year}-12-31` && s.end >= `${year}-01-01`).map((s) => s.country))],
  }
}
