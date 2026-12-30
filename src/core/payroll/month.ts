import { addDays, daysInMonth, endOfMonth, type IsoDate, weekday } from '../dates.ts'
import { childPaid, type GapPerson, type MonthAbsence, payGaps, sickEnds, sickUnpaid } from './gaps.ts'
import { isCompensated } from './infection.ts'
import { absenceRules, type AbsenceKind, absenceKinds, fundBenefits, sickBenefits, type SickCause, unpaidAbsences } from './kinds.ts'
import type { EmployeeRecord } from './record.ts'

export { type MonthAbsence, sickEnds }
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
  /** Days that count for the minimum base of a Minijob: not those of a sickness without pay. */
  minimumDays: number
  /** Part of the paid working days after the insurance had ended: time off for more than three months. */
  beyond: number
  /** Days without contributions on which a fund pays: Krankengeld, Mutterschaftsgeld, Elterngeld and the like. */
  benefits: IsoDate[]
  /** What the funds pay on them, but for the Mutterschaftsgeld, which is the same for everybody. */
  benefitNames: string[]
  /** Days of a strike after that: the membership of the health insurance goes on (§ 192 Abs. 1 Nr. 1 SGB V). */
  strikeDays: number
  /** The days with contributions, and those on which the insurance begins anew after it had ended in the same month. */
  insured: { date: IsoDate; sickPay: boolean }[]
  breaks: IsoDate[]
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
  /** Days of a quarantine or a ban on work the employer pays for the authority. */
  compensated: IsoDate[]
  /** Days without pay in words, for the reader. */
  notes: string[]
  /** Working days the pay of a day counts for. */
  paidDates: Set<IsoDate>
  workDates: IsoDate[]
}

/** Every day of the month with its planned hours and who pays for it; `insured`: days under German social security, `benefitHours`: lost hours of an illness the insurer pays at the height of the Kurzarbeitergeld. */
export function monthDays(e: Pick<EmployeeRecord, 'start' | 'end' | 'week'> & Partial<GapPerson & Pick<EmployeeRecord, 'pension'>>, month: string, absences: MonthAbsence[] = [], insured: (day: IsoDate) => boolean = () => true, benefitHours = 0): MonthDays {
  const first = `${month}-01`
  const last = endOfMonth(first)
  const from = e.start > first ? e.start : first
  const to = e.end && e.end < last ? e.end : last
  const total = daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5)))
  const ends = sickEnds(e, absences)
  const gaps = payGaps(() => ({ kind: 'employee', personGroup: '101', contributionGroup: '1111', privateHealth: 0, privateSickPay: true, ...e }), absences)
  const causes = new Set<SickCause>()
  const benefits: IsoDate[] = []
  const benefitNames = new Set<string>()
  const days: Day[] = []
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const hit = absences.filter((a) => a.start <= date && a.end >= date && !childPaid(a, date))
    // Unpaid absences win over paid ones on the same day.
    const a = hit.find((x) => unpaidAbsences.includes(x.kind)) ?? hit.find((x) => x.kind === 'sick') ?? hit[0]
    let state: DayState = a ? a.kind : 'paid'
    if (a?.kind === 'sick') state = sickUnpaid(e, a, ends.get(a.id)!, date) ? 'sickPay' : 'sick'
    if (state === 'sickPay') causes.add(a!.cause ?? 'illness')
    // The protection period is paid as well (rules of the Bund and the states on maternity protection).
    if (e.kind === 'official' && state === 'maternity') state = 'special'
    const gap = gaps.find((g) => g.from <= date && g.to >= date)
    if (gap?.kind === 'benefit' && state !== 'military') {
      benefits.push(date)
      const name = state === 'sickPay' ? sickBenefits[a!.cause ?? 'illness'] : fundBenefits[state as AbsenceKind]
      if (name) benefitNames.add(name)
    }
    days.push({ date, hours: e.week[weekday(date) - 1]!, state, sv: (!gap || date <= gap.insuredUntil) && insured(date) })
  }
  // Whole days with this benefit bear no contributions (§ 224 Abs. 1 SGB V, § 47b Abs. 4 SGB V): the last ones of the illness, with free days between them.
  if (benefitHours) {
    const ill = days.filter((d) => d.state === 'sick')
    const [from, to] = [ill.findLastIndex((d) => d.hours > 0 && (benefitHours -= d.hours) < 0) + 1, ill.findLastIndex((d) => d.hours > 0)]
    const whole = ill.slice(from, to + 1)
    for (const d of whole.slice(whole.findIndex((x) => x.hours > 0))) d.sv = false
  }
  const isState = (d: Day) => absenceRules[d.state as AbsenceKind] === 'state'
  const unpaid = (d: Day) => d.state === 'sickPay' || unpaidAbsences.includes(d.state as AbsenceKind)
  const work = days.filter((d) => d.hours > 0)
  const paid = work.filter((d) => !unpaid(d))
  const span = (state: DayState) => {
    const list = days.filter((d) => d.state === state)
    return { calendar: list.length, from: list[0]?.date ?? null, to: list.at(-1)?.date ?? null }
  }
  const whole = days.length === total
  const covered = days.filter((d) => d.sv).map((d) => ({ date: d.date, sickPay: d.state === 'sickPay' }))
  const strike = days.filter((d) => !d.sv && d.state === 'strike').length
  const minimum = covered.filter((d) => !d.sickPay).length
  const breaks = gaps.filter((g) => g.insuredUntil < (g.kind === 'benefit' ? addDays(g.from, -1) : g.to)).map((g) => addDays(g.to, 1)).filter((d) => covered.some((x) => x.date === d) && covered[0]!.date < d)
  let gapU = 0
  let run = 0
  for (const d of work) {
    // Not for the compensation of the authority (R 41.2 LStR).
    run = unpaid(d) && !isState(d) ? run + 1 : 0
    if (run === 5) gapU++
  }
  const away = ['sickPay', ...unpaidAbsences] as const
  const notes = away.flatMap((state) => {
    const s = span(state)
    return s.calendar ? [`${state === 'sickPay' ? [...causes].map((c) => sickBenefits[c]).join(', ') : absenceKinds[state]}: ${s.calendar} Tage`] : []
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
    // A pension paid in full for the month it ends in is taxed for the whole month (R 39b.5 Abs. 2 LStR).
    taxDays: whole || (e.kind === 'companyPension' && e.pension?.fullEnd && from === first) ? null : days.length,
    svDays: covered.length === total ? 30 : covered.length, insured: covered, breaks, benefits, benefitNames: [...benefitNames], strikeDays: strike && covered.length + strike === total ? 30 - covered.length : strike, beyond: paid.length ? paid.filter((d) => d.state === 'flex' && !d.sv).length / paid.length : 0,
    minimumDays: minimum === total ? 30 : minimum,
    workdays: workDates.length,
    paidWorkdays: paid.length,
    hours: work.reduce((n, d) => n + d.hours, 0),
    paidHours: paid.reduce((n, d) => n + d.hours, 0),
    unpaidDays: days.filter(unpaid).length,
    sick: { ...sick, workdays: work.filter((d) => d.state === 'sick').length },
    maternity: span('maternity'),
    vacation: work.filter((d) => d.state === 'vacation').length,
    gapU, states, notes, compensated: days.filter((d) => isState(d) && absences.some((a) => isCompensated(a, d.date))).map((d) => d.date),
    paidDates: new Set(days.filter((d) => !unpaid(d)).map((d) => d.date)),
    workDates,
  }
}
