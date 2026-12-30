import { addDays, daysInMonth, diffDays, endOfMonth, type IsoDate, weekday } from '../dates.ts'
import { type AbsenceKind, unpaidAbsences } from './kinds.ts'
import type { EmployeeRecord } from './record.ts'

export interface MonthAbsence {
  id: number
  kind: AbsenceKind
  start: IsoDate
  end: IsoDate
}
type DayState = 'paid' | 'sick' | 'unpaid' | 'sickPay' | AbsenceKind
interface Day {
  date: IsoDate
  hours: number
  state: DayState
  /** Contributions run on this day. */
  sv: boolean
}

export interface MonthDays {
  from: IsoDate
  to: IsoDate
  /** The employment covers the whole month. */
  whole: boolean
  calendar: number
  /** Tax days when the employment covers only a part, otherwise null. */
  taxDays: number | null
  svDays: number
  workdays: number
  paidWorkdays: number
  hours: number
  paidHours: number
  /** Calendar days without pay from the employer. */
  unpaidDays: number
  /** Working days and calendar days of sickness with continued pay, for U1. */
  sick: { workdays: number; calendar: number; from: IsoDate | null; to: IsoDate | null }
  /** Calendar days with maternity benefit, for the employer's subsidy. */
  maternity: { calendar: number; from: IsoDate | null; to: IsoDate | null }
  vacation: number
  /** Five or more working days in a row without pay: letter U in the certificate. */
  gapU: number
  /** Calendar days, working days and planned hours by what the day was. */
  states: Partial<Record<DayState, { calendar: number; workdays: number; hours: number; weekdays: number }>>
  /** Days without pay in words, for the reader. */
  notes: string[]
  /** Working days the pay of a day counts for. */
  paidDates: Set<IsoDate>
  workDates: IsoDate[]
}

/** § 3 EFZG: six weeks for the same illness, none in the first four weeks of the job. */
const SICK_DAYS = 42
const WAITING = 28

/** First day without continued pay for every sickness that reaches into the month. */
export function sickEnds(e: Pick<EmployeeRecord, 'start' | 'week'> & Partial<Pick<EmployeeRecord, 'kind'>>, absences: MonthAbsence[]): Map<number, IsoDate> {
  // Civil servants keep their pay as long as they are ill.
  if (e.kind === 'official') return new Map(absences.filter((a) => a.kind === 'sick').map((a) => [a.id, '9999-12-31']))
  const result = new Map<number, IsoDate>()
  let chainStart: IsoDate | null = null
  let last: IsoDate | null = null
  const gapIsFree = (from: IsoDate, to: IsoDate) => {
    for (let d = addDays(from, 1); d < to; d = addDays(d, 1)) if (e.week[weekday(d) - 1]!) return false
    return true
  }
  for (const a of absences.filter((x) => x.kind === 'sick').sort((x, y) => x.start.localeCompare(y.start))) {
    if (!chainStart || !last || !gapIsFree(last, a.start)) chainStart = a.start
    const paidFrom = chainStart > addDays(e.start, WAITING) ? chainStart : addDays(e.start, WAITING)
    result.set(a.id, addDays(paidFrom, SICK_DAYS))
    last = a.end
  }
  return result
}

/** Every day of the month with its planned hours and who pays for it; `insured`: days under German social security. */
export function monthDays(e: Pick<EmployeeRecord, 'start' | 'end' | 'week'> & Partial<Pick<EmployeeRecord, 'kind'>>, month: string, absences: MonthAbsence[] = [], insured: (day: IsoDate) => boolean = () => true): MonthDays {
  const first = `${month}-01`
  const last = endOfMonth(first)
  const from = e.start > first ? e.start : first
  const to = e.end && e.end < last ? e.end : last
  const total = daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5)))
  const ends = sickEnds(e, absences)
  const days: Day[] = []
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const hit = absences.filter((a) => a.start <= date && a.end >= date)
    // Unpaid absences win over paid ones on the same day.
    const a = hit.find((x) => unpaidAbsences.includes(x.kind)) ?? hit.find((x) => x.kind === 'sick') ?? hit[0]
    let state: DayState = a ? a.kind : 'paid'
    if (a?.kind === 'sick') state = date >= ends.get(a.id)! || (date < addDays(e.start, WAITING) && e.kind !== 'official') ? 'sickPay' : 'sick'
    // The protection period is paid as well (rules of the Bund and the states on maternity protection).
    if (e.kind === 'official' && state === 'maternity') state = 'special'
    const free = state === 'sickPay' || state === 'maternity' || state === 'parental' || state === 'childSick' || ((state === 'unpaid' || state === 'unexcused') && diffDays(a!.start, date) >= 30)
    days.push({ date, hours: e.week[weekday(date) - 1]!, state, sv: !free && insured(date) })
  }
  const unpaid = (d: Day) => d.state === 'sickPay' || unpaidAbsences.includes(d.state as AbsenceKind)
  const work = days.filter((d) => d.hours > 0)
  const paid = work.filter((d) => !unpaid(d))
  const span = (state: DayState) => {
    const list = days.filter((d) => d.state === state)
    return { calendar: list.length, from: list[0]?.date ?? null, to: list.at(-1)?.date ?? null }
  }
  const whole = days.length === total
  const svCount = days.filter((d) => d.sv).length
  let gapU = 0
  let run = 0
  for (const d of work) {
    run = unpaid(d) ? run + 1 : 0
    if (run === 5) gapU++
  }
  const notes = (['sickPay', 'maternity', 'parental', 'childSick', 'unpaid', 'unexcused'] as const).flatMap((state) => {
    const s = span(state)
    return s.calendar ? [`${{ sickPay: 'Krankengeld', maternity: 'Mutterschutz', parental: 'Elternzeit', childSick: 'Kind krank', unpaid: 'Unbezahlt frei', unexcused: 'Unentschuldigt' }[state]}: ${s.calendar} Tage`] : []
  })
  const sick = span('sick')
  const states: MonthDays['states'] = {}
  for (const d of days) {
    const s = (states[d.state] ??= { calendar: 0, workdays: 0, hours: 0, weekdays: 0 })
    s.calendar++
    s.workdays += d.hours > 0 ? 1 : 0
    s.hours += d.hours
    s.weekdays += weekday(d.date) <= 5 ? 1 : 0
  }
  // Work days of the whole month, also those outside the employment: they divide the monthly pay.
  const workDates: IsoDate[] = []
  for (let date = first; date <= last; date = addDays(date, 1)) if (e.week[weekday(date) - 1]!) workDates.push(date)
  return {
    from, to, whole, calendar: days.length,
    taxDays: whole ? null : days.length,
    svDays: svCount === total ? 30 : svCount,
    workdays: workDates.length,
    paidWorkdays: paid.length,
    hours: work.reduce((n, d) => n + d.hours, 0),
    paidHours: paid.reduce((n, d) => n + d.hours, 0),
    unpaidDays: days.filter(unpaid).length,
    sick: { ...sick, workdays: work.filter((d) => d.state === 'sick').length },
    maternity: span('maternity'),
    vacation: work.filter((d) => d.state === 'vacation').length,
    gapU, states, notes,
    paidDates: new Set(days.filter((d) => !unpaid(d)).map((d) => d.date)),
    workDates,
  }
}
