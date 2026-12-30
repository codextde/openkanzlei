import { addDays, addMonths, endOfMonth, type IsoDate, weekday } from '../dates.ts'
import { sickPay, waitingDays } from '../hr/sick.ts'
import { byAuthority } from './infection.ts'
import { absenceRules, type AbsenceKind, type SickCause } from './kinds.ts'
import type { EmployeeRecord } from './record.ts'

export interface MonthAbsence {
  id: number
  kind: AbsenceKind
  start: IsoDate
  end: IsoDate
  /** What a sick note is for; an illness when missing. */
  cause?: SickCause | null
  /** Sick notes with the same value are for the same illness. */
  sameRef?: string | null
  /** Last day with continued pay as the employer says it; empty: six weeks by law, and none for a sick child. */
  paidUntil?: IsoDate | null
}
export type GapPerson = Pick<EmployeeRecord, 'start' | 'week' | 'kind' | 'personGroup' | 'contributionGroup' | 'privateHealth' | 'privateSickPay'> & Partial<Pick<EmployeeRecord, 'voluntary'>>
/**
 * benefit: a fund pays, the insured job rests at once. unpaid: nobody pays, it goes on for one month (§ 7 Abs. 3 SGB IV).
 * ended: the insurance ends the day before, as for Pflegezeit.
 */
export type GapKind = 'benefit' | 'unpaid' | 'ended'
/** Days in a row without pay from the employer. */
export interface Gap {
  kind: GapKind
  from: IsoDate
  to: IsoDate
  /** What the run begins with. */
  state: AbsenceKind
  /** Last day with contributions. */
  insuredUntil: IsoDate
  /** The membership lasts as long as the activity, also without pay. */
  stays?: true
}
/** Workshops and facilities for people with disabilities or young people (§ 190 Abs. 6 and 8 SGB V). */
const stays = (e: Pick<GapPerson, 'personGroup'>) => e.personGroup === '107' || e.personGroup === '111'

/** Nobody works on the days between: a weekend, or days the week leaves free. */
export function freeBetween(e: Pick<GapPerson, 'week'>, from: IsoDate, to: IsoDate): boolean {
  for (let d = addDays(from, 1); d < to; d = addDays(d, 1)) if (e.week[weekday(d) - 1]) return false
  return true
}

/** First day after the six weeks of pay for every sickness (§ 3 EFZG), or after the day the employer has entered; `lawful`: whatever was entered. */
export function sickEnds(e: Pick<EmployeeRecord, 'start' | 'week'> & Partial<Pick<EmployeeRecord, 'kind'>>, absences: MonthAbsence[], lawful = false): Map<number, IsoDate> {
  const sick = absences.filter((a) => a.kind === 'sick')
  // Civil servants keep their pay as long as they are ill.
  if (e.kind === 'official') return new Map(sick.map((a) => [a.id, '9999-12-31']))
  return new Map(sickPay(sick.map((a) => ({ id: a.id, from: a.start, to: a.end, illness: a.sameRef, cause: a.cause, paid: lawful ? null : a.paidUntil })), e.start, (from, to) => freeBetween(e, from, to)).map((s) => [s.id, s.over]))
}
/** Days of a sickness without continued pay: the first four weeks of the job, and all after six weeks. */
export const sickUnpaid = (e: Pick<EmployeeRecord, 'start'> & Partial<Pick<EmployeeRecord, 'kind'>>, a: MonthAbsence, paidEnd: IsoDate, day: IsoDate): boolean => day >= paidEnd || (!a.paidUntil && a.cause !== 'donation' && e.kind !== 'official' && day < addDays(e.start, waitingDays))
/** Last day with pay before the benefit: the day before the sickness when nobody pays from its first day. */
export const paidThrough = (e: Parameters<typeof sickUnpaid>[0], a: MonthAbsence, paidEnd: IsoDate): IsoDate => addDays(sickUnpaid(e, a, paidEnd, a.start) ? a.start : paidEnd, -1)
/** First day of the sick notes in a row that a note belongs to. */
export function illnessStart(e: Pick<GapPerson, 'week'>, absences: MonthAbsence[], a: MonthAbsence): MonthAbsence {
  const before = absences.find((x) => x.kind === 'sick' && x.start < a.start && x.end < a.end && (addDays(x.end, 1) >= a.start || freeBetween(e, x.end, a.start)))
  return before ? illnessStart(e, absences, before) : a
}
/** The employer pays the days off for a sick child up to a day (§ 616 BGB). */
export const childPaid = (a: MonthAbsence, day: IsoDate): boolean => a.kind === 'childSick' && Boolean(a.paidUntil) && day <= a.paidUntil!

/** Last day of a month, or of several, that begin on any day (§§ 187, 188 BGB). */
function monthsEnd(from: IsoDate, months: number): IsoDate {
  if (from.endsWith('-01')) return endOfMonth(addMonths(from, months - 1))
  const same = addMonths(from, months)
  return same.slice(8) === from.slice(8) ? addDays(same, -1) : same
}
export const gapMonthEnd = (from: IsoDate): IsoDate => monthsEnd(from, 1)

/** Krankengeld, or Krankentagegeld of a private insurance, after the continued pay. */
export function hasSickPay(e: Pick<GapPerson, 'personGroup' | 'contributionGroup' | 'privateHealth' | 'privateSickPay' | 'voluntary'>): boolean {
  const health = e.contributionGroup[0]
  if (['106', '109', '110', '190', '210'].includes(e.personGroup)) return false
  if (health === '9' || e.voluntary?.selfPays) return e.privateSickPay
  return health === '0' ? e.privateHealth === 0 || e.privateSickPay : health !== '3' && health !== '6'
}
/** Kinderkrankengeld and the pay for the escort of a patient come only from a fund that owes Krankengeld (§§ 44b, 45 SGB V). */
function kindOf(a: MonthAbsence, e: GapPerson): GapKind {
  if (a.kind === 'sick') return a.cause === 'accident' || a.cause === 'cure' || a.cause === 'donation' || a.cause === 'settled' || hasSickPay(e) ? 'benefit' : 'unpaid'
  if (a.kind === 'childSick' && a.cause === 'accident') return 'benefit'
  if (a.kind === 'childSick' || a.kind === 'escort') return e.contributionGroup[0] !== '0' && hasSickPay(e) ? 'benefit' : 'unpaid'
  const rule = absenceRules[a.kind]
  return rule === 'benefit' ? 'benefit' : rule === 'month' ? 'unpaid' : 'ended'
}

/** All runs of days without pay; `at` gives the record of a day. */
export function payGaps(at: (day: IsoDate) => GapPerson, absences: MonthAbsence[]): Gap[] {
  if (!absences.length) return []
  const first = at(absences.reduce((a, b) => (a.start < b.start ? a : b)).start)
  const ends = sickEnds(first, absences)
  const waiting = addDays(first.start, waitingDays - 1)
  const pieces = absences.flatMap((a): { from: IsoDate; to: IsoDate; a: MonthAbsence }[] => {
    // Time off for hours worked before keeps the insurance alive for three months (§ 7 Abs. 1a Satz 2 SGB IV).
    if (a.kind === 'flex') return [{ from: addDays(monthsEnd(a.start, 3), 1), to: a.end, a }].filter((p) => p.from <= p.to)
    if (absenceRules[a.kind] === 'state') return byAuthority(a) <= a.end ? [{ from: byAuthority(a), to: a.end, a }] : []
    if (absenceRules[a.kind] !== 'paid') return first.kind === 'official' && a.kind === 'maternity' ? [] : [{ from: childPaid(a, a.start) ? addDays(a.paidUntil!, 1) : a.start, to: a.end, a }].filter((p) => p.from <= p.to)
    if (a.kind !== 'sick' || first.kind === 'official') return []
    const paidEnd = ends.get(a.id)!
    const early = a.cause === 'donation' || a.paidUntil ? [] : [{ from: a.start, to: a.end < waiting ? a.end : waiting, a }]
    return [...early, { from: a.start > paidEnd ? a.start : paidEnd, to: a.end, a }].filter((p) => p.from <= p.to)
  })
  const gaps: Gap[] = []
  let day = ''
  for (const p of pieces.sort((a, b) => a.from.localeCompare(b.from) || b.to.localeCompare(a.to))) {
    const from = p.from > day ? p.from : addDays(day, 1)
    if (from > p.to) continue
    const kind = kindOf(p.a, at(p.from))
    const last = gaps.at(-1)
    const joined = last !== undefined && (addDays(last.to, 1) === from || (last.kind === 'unpaid' && kind === 'unpaid' && freeBetween(at(from), last.to, from)))
    if (joined && last.kind === kind) last.to = p.to
    else gaps.push({ kind, from, to: p.to, state: p.a.kind, insuredUntil: joined && !alive(last) ? coverOf(last) : addDays(from, -1), ...(stays(at(from)) ? { stays: true } : {}) })
    day = p.to
  }
  return gaps.map((g) => ({ ...g, insuredUntil: coverOf(g) }))
}
/** Until here the insurance goes on, when `insuredUntil` still holds the last insured day before the run. A benefit keeps it alive without contributions. */
function coverOf(g: Gap): IsoDate {
  if (g.kind !== 'unpaid' || g.insuredUntil < addDays(g.from, -1)) return g.insuredUntil
  const month = gapMonthEnd(g.from)
  return month < g.to && !g.stays ? month : g.to
}
/** The membership still stands at the end of the run. */
const alive = (g: Gap) => g.insuredUntil >= addDays(g.from, -1) && (g.kind === 'benefit' || (g.kind === 'unpaid' && coverOf(g) === g.to))
