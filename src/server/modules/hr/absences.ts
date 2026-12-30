import { addDays, formatDate, makeDate, today, year as yearOf, type IsoDate } from '../../../core/dates.ts'
import { dayValue, eachDay, shareOf, workingDays } from '../../../core/hr/days.ts'
import { maternity, wholeCalendarMonths } from '../../../core/hr/maternity.ts'
import { type SickPay, sickPay } from '../../../core/hr/sick.ts'
import { carryUntil, type Leave, type LeaveAccount, leaveAccounts, leaveOf } from '../../../core/hr/vacation.ts'
import type { AbsenceKind } from '../../../core/payroll/record.ts'
import { writeAudit } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { removeAbsence, setAbsence } from '../payroll/service.ts'
import { notify, peopleOf } from '../portal/service.ts'
import { fullName, leaveSections, person, type Person, profileOf, requireEmployed } from './people.ts'
import { hrSettings } from './settings.ts'

/** ask: the employee asks for it. report: the employee tells it, nobody has to agree. staff: only the employer enters it. */
export const leaveKinds = {
  vacation: { label: 'Urlaub', payroll: 'vacation', by: 'ask' },
  flex: { label: 'Überstunden abbauen', payroll: null, by: 'ask' },
  special: { label: 'Sonderurlaub', payroll: 'special', by: 'ask' },
  unpaid: { label: 'Unbezahlter Urlaub', payroll: 'unpaid', by: 'ask' },
  parental: { label: 'Elternzeit', payroll: 'parental', by: 'ask' },
  training: { label: 'Fortbildung', payroll: 'training', by: 'ask' },
  sick: { label: 'Krank', payroll: 'sick', by: 'report' },
  childSick: { label: 'Kind krank', payroll: 'childSick', by: 'report' },
  maternity: { label: 'Mutterschutz', payroll: 'maternity', by: 'staff' },
  unexcused: { label: 'Unentschuldigt', payroll: 'unexcused', by: 'staff' },
} as const satisfies Record<string, { label: string; payroll: AbsenceKind | null; by: 'ask' | 'report' | 'staff' }>
export type LeaveKind = keyof typeof leaveKinds

export interface AbsenceData {
  /** Child sick: name of the child; alone: single parent. */
  child?: string
  alone?: boolean
  /** Special leave: what for. */
  occasion?: string
  /** Maternity: expected day, day of birth, twelve instead of eight weeks. */
  expected?: string
  born?: string | null
  twelveWeeks?: boolean
  /** Parental leave: birthday of the child, day of the request, working part-time meanwhile, cut of the leave declared. */
  childBorn?: string
  asked?: string
  partTime?: boolean
  cut?: boolean
}
interface AbsenceRow {
  id: number
  clientId: number
  employeeId: number
  kind: LeaveKind
  start: string
  end: string
  halfStart: number
  halfEnd: number
  days: number
  status: 'requested' | 'approved' | 'rejected' | 'cancelled'
  note: string | null
  illness: string | null
  certificate: 'none' | 'asked' | 'received'
  documentId: number | null
  data: string
  cancelAsked: number
  createdAt: string
  createdBy: number | null
  decidedAt: string | null
  decidedBy: number | null
  reason: string | null
}
export interface AbsenceEntry extends Omit<AbsenceRow, 'data' | 'halfStart' | 'halfEnd' | 'cancelAsked' | 'clientId'> {
  halfStart: boolean
  halfEnd: boolean
  /** The employee wants to take back approved time off. */
  cancelAsked: boolean
  data: AbsenceData
}
const toEntry = ({ data, halfStart, halfEnd, cancelAsked, clientId: _, ...row }: AbsenceRow): AbsenceEntry => ({ ...row, data: json<AbsenceData>(data, {}), halfStart: Boolean(halfStart), halfEnd: Boolean(halfEnd), cancelAsked: Boolean(cancelAsked) })

export interface AbsenceQuery {
  employeeId?: number
  from?: string
  to?: string
  status?: AbsenceRow['status'][]
}
export const listAbsences = (db: Db, clientId: number, q: AbsenceQuery = {}): AbsenceEntry[] =>
  db
    .all<AbsenceRow>(
      `SELECT * FROM hrAbsences WHERE clientId = $clientId AND ($employeeId IS NULL OR employeeId = $employeeId) AND ($to IS NULL OR start <= $to) AND ($from IS NULL OR "end" >= $from)
       AND ($status IS NULL OR status IN (SELECT value FROM json_each($status))) ORDER BY start, id`,
      { clientId, employeeId: q.employeeId, from: q.from, to: q.to, status: q.status ? JSON.stringify(q.status) : null },
    )
    .map(toEntry)
export function getAbsence(db: Db, clientId: number, id: number): AbsenceEntry {
  const row = db.one<AbsenceRow>('SELECT * FROM hrAbsences WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diesen Eintrag gibt es nicht.', undefined, 404)
  return toEntry(row)
}

export const spanOf = (a: Pick<AbsenceEntry, 'start' | 'end' | 'halfStart' | 'halfEnd'>) => ({ from: a.start, to: a.end, halfStart: a.halfStart, halfEnd: a.halfEnd })

/** § 9 BUrlG: days ill with a certificate are not leave. */
const certifiedSick = (all: AbsenceEntry[]) => all.filter((a) => a.kind === 'sick' && a.status === 'approved' && a.certificate === 'received')
/** The days of leave an entry uses up. */
export function leaveDays(p: Person, a: AbsenceEntry, all: AbsenceEntry[]): { date: IsoDate; days: number }[] {
  const sick = certifiedSick(all)
  const span = spanOf(a)
  return [...eachDay(a.start, a.end)].flatMap((date) => {
    const days = dayValue(date, p.calendar) * shareOf(span, date)
    return days && !sick.some((s) => s.start <= date && s.end >= date) ? [{ date, days }] : []
  })
}

const total = (list: { days: number }[]) => list.reduce((n, d) => n + d.days, 0)
const ref = (id: number) => `leave:${id}`

const countDays = (p: Person, a: AbsenceEntry, all: AbsenceEntry[]) => (a.kind === 'vacation' ? total(leaveDays(p, a, all)) : workingDays(spanOf(a), p.calendar))
/** Counts the days again: weekly hours and holidays may have changed since they were stored. */
export function recount(db: Db, client: Client, list: AbsenceEntry[]): AbsenceEntry[] {
  const people = new Map([...new Set(list.map((a) => a.employeeId))].map((id) => [id, { p: person(db, client, id), all: listAbsences(db, client.id, { employeeId: id }) }]))
  return list.map((a) => ({ ...a, days: countDays(people.get(a.employeeId)!.p, a, people.get(a.employeeId)!.all) }))
}

/** Keeps the days, and the copy payroll works with, in step after every change. */
function refresh(db: Db, p: Person, a: AbsenceEntry, userId: number | null): void {
  const all = listAbsences(db, p.client.id, { employeeId: p.e.id })
  const days = countDays(p, a, all)
  if (days !== a.days) db.update('hrAbsences', a.id, { days })
  const kind = leaveKinds[a.kind].payroll
  if (kind && a.status === 'approved') setAbsence(db, p.client.id, { employeeId: p.e.id, kind, start: a.start, end: a.end, days, note: a.note, ref: ref(a.id), userId })
  else removeAbsence(db, p.client.id, { ref: ref(a.id) })
}
/** Leave around a sick note changes with it. */
function refreshLeaveAround(db: Db, p: Person, from: IsoDate, to: IsoDate, userId: number | null) {
  for (const a of listAbsences(db, p.client.id, { employeeId: p.e.id, from, to, status: ['approved', 'requested'] })) if (a.kind === 'vacation') refresh(db, p, a, userId)
}

export interface AbsenceInput {
  employeeId: number
  kind: LeaveKind
  start: string
  end: string
  halfStart?: boolean
  halfEnd?: boolean
  note?: string | null
  illness?: string | null
  certificate?: AbsenceRow['certificate']
  documentId?: number | null
  data?: AbsenceData
}
/** Sickness and maternity protection may fall into leave; everything else must be free. */
const mayOverlap = (a: LeaveKind, b: LeaveKind) => ['sick', 'maternity'].includes(a) !== ['sick', 'maternity'].includes(b)

function check(db: Db, p: Person, i: AbsenceInput, id: number | null) {
  if (i.end < i.start) throw new AppError('Das Ende liegt vor dem Beginn.', 'end')
  if (i.start < p.e.start || (p.e.end && i.end > p.e.end)) throw new AppError('Die Zeit liegt außerhalb des Arbeitsverhältnisses.', 'start')
  if (addDays(i.start, 366 * 3) < i.end) throw new AppError('Bitte höchstens drei Jahre auf einmal eintragen.', 'end')
  const other = listAbsences(db, p.client.id, { employeeId: p.e.id, from: i.start, to: i.end, status: ['requested', 'approved'] }).find((a) => a.id !== id && !mayOverlap(i.kind, a.kind))
  if (other) throw new AppError(`Vom ${formatDate(other.start)} bis ${formatDate(other.end)} ist schon „${leaveKinds[other.kind].label}“ eingetragen.`, 'start')
  if (['vacation', 'flex', 'special', 'unpaid', 'childSick', 'training'].includes(i.kind) && workingDays({ from: i.start, to: i.end }, p.calendar) === 0) throw new AppError('In dieser Zeit wird ohnehin nicht gearbeitet.', 'start')
  const closed = db.value<string>('SELECT month FROM hrSheets WHERE employeeId = ? AND approvedAt IS NOT NULL AND month BETWEEN ? AND ? LIMIT 1', [p.e.id, i.start.slice(0, 7), i.end.slice(0, 7)])
  if (closed) throw new AppError(`Der Stundenzettel für ${closed.slice(5)}/${closed.slice(0, 4)} ist abgeschlossen. Bitte zuerst wieder öffnen.`, 'start')
}

/** Tells those who decide: people of the client with the right, otherwise the firm. */
export function tellEmployer(db: Db, clientId: number, title: string, href: string, except: number | null): void {
  const to = peopleOf(db, clientId, 'client', 'lohn:write').length ? 'client' : 'firm'
  notify(db, { clientId, to, permission: 'lohn:write', title, href: `/m/${clientId}${href}`, except })
}
export const tellEmployee = (db: Db, p: Person, title: string, href: string, text?: string): void => {
  if (p.e.userId) notify(db, { userId: p.e.userId, title, text, href: `/ich${href}` })
}

export function addAbsence(db: Db, client: Client, input: AbsenceInput, o: { userId: number | null; by: 'employee' | 'employer' }): number {
  return db.tx(() => {
    const p = person(db, client, input.employeeId)
    const kind = leaveKinds[input.kind]
    const i = input.kind === 'maternity' && input.data?.expected ? { ...input, ...maternitySpan(input.data) } : input
    if (o.by === 'employee') {
      requireEmployed(p)
      if (kind.by === 'staff') throw new AppError('Das trägt Ihr Arbeitgeber ein.')
      if (kind.by === 'report' && i.start < addDays(today(), -14)) throw new AppError('Das liegt länger als zwei Wochen zurück. Bitte wenden Sie sich an Ihren Arbeitgeber.', 'start')
    }
    check(db, p, i, null)
    const status = o.by === 'employer' || kind.by === 'report' ? 'approved' : 'requested'
    const now = new Date().toISOString()
    const id = db.insert('hrAbsences', {
      clientId: client.id, employeeId: p.e.id, kind: i.kind, start: i.start, end: i.end, halfStart: i.halfStart ?? false, halfEnd: i.start !== i.end && (i.halfEnd ?? false), days: 0, status,
      note: i.note, illness: i.illness, certificate: i.certificate ?? 'none', documentId: i.documentId, data: JSON.stringify(i.data ?? {}), createdAt: now, createdBy: o.userId,
      decidedAt: o.by === 'employer' ? now : null, decidedBy: o.by === 'employer' ? o.userId : null,
    })
    const a = getAbsence(db, client.id, id)
    refresh(db, p, a, o.userId)
    if (i.kind === 'sick') refreshLeaveAround(db, p, i.start, i.end, o.userId)
    if (o.by === 'employee' && i.kind === 'vacation') {
      const accounts = leaveAccount(db, p, today(), true)
      const short = accounts.find((y) => y.rest < 0 && y.year >= yearOf(i.start) && y.year <= yearOf(i.end))
      if (short) throw new AppError(`Dafür reicht Ihr Urlaub ${short.year} nicht: Es fehlen ${String(-short.rest).replace('.', ',')} Tage.`, 'end')
    }
    writeAudit(db, o.userId, client.id, 'create', 'absence', id, i)
    if (o.by === 'employee') tellEmployer(db, client.id, kind.by === 'report' ? `${p.name}: ${kind.label} ab ${formatDate(i.start)}` : `${p.name} beantragt ${kind.label}`, '/personal', o.userId)
    else tellEmployee(db, p, `${kind.label} ${formatDate(i.start)} bis ${formatDate(i.end)} wurde eingetragen`, '/urlaub')
    return id
  })
}
const maternitySpan = (d: AbsenceData) => {
  const { from, to } = maternity({ expected: d.expected!, born: d.born, twelveWeeks: d.twelveWeeks })
  return { start: from, end: to }
}

/** Changes by the employer; a changed request stays a request. */
export function changeAbsence(db: Db, client: Client, id: number, input: Partial<Omit<AbsenceInput, 'employeeId' | 'kind'>>, userId: number | null): void {
  db.tx(() => {
    const before = getAbsence(db, client.id, id)
    if (before.status === 'cancelled' || before.status === 'rejected') throw new AppError('Dieser Eintrag ist nicht mehr gültig.')
    const p = person(db, client, before.employeeId)
    const merged = { ...before, ...input, data: { ...before.data, ...input.data } }
    const next = before.kind === 'maternity' && merged.data.expected ? { ...merged, ...maternitySpan(merged.data) } : merged
    check(db, p, next, id)
    db.update('hrAbsences', id, { start: next.start, end: next.end, halfStart: next.halfStart, halfEnd: next.start !== next.end && next.halfEnd, note: next.note, illness: next.illness, certificate: next.certificate, documentId: next.documentId, data: JSON.stringify(next.data) })
    refresh(db, p, getAbsence(db, client.id, id), userId)
    if (before.kind === 'sick') refreshLeaveAround(db, p, before.start < next.start ? before.start : next.start, before.end > next.end ? before.end : next.end, userId)
    writeAudit(db, userId, client.id, 'update', 'absence', id, { before, after: next })
  })
}

export function decideAbsence(db: Db, client: Client, id: number, approve: boolean, reason: string | null, userId: number): void {
  db.tx(() => {
    const a = getAbsence(db, client.id, id)
    if (a.status !== 'requested' && !a.cancelAsked) throw new AppError('Über diesen Antrag ist schon entschieden.')
    if (!approve && !reason?.trim()) throw new AppError('Bitte einen Grund nennen, der Mitarbeiter liest ihn.', 'reason')
    const p = person(db, client, a.employeeId)
    const now = new Date().toISOString()
    const label = leaveKinds[a.kind].label
    if (a.cancelAsked) {
      db.update('hrAbsences', id, { cancelAsked: 0, status: approve ? 'cancelled' : 'approved', decidedAt: now, decidedBy: userId, reason })
      tellEmployee(db, p, approve ? `Storniert: ${label} ab ${formatDate(a.start)}` : `${label} ab ${formatDate(a.start)} bleibt bestehen`, '/urlaub', reason ?? undefined)
    } else {
      if (approve) check(db, p, a, id)
      db.update('hrAbsences', id, { status: approve ? 'approved' : 'rejected', decidedAt: now, decidedBy: userId, reason })
      tellEmployee(db, p, `${label} ab ${formatDate(a.start)} ${approve ? 'ist genehmigt' : 'ist abgelehnt'}`, '/urlaub', reason ?? undefined)
    }
    refresh(db, p, getAbsence(db, client.id, id), userId)
    writeAudit(db, userId, client.id, approve ? 'approve' : 'reject', 'absence', id, { reason })
  })
}

/** Takes an entry back. The employee can do that alone until it is approved. */
export function cancelAbsence(db: Db, client: Client, id: number, o: { userId: number; by: 'employee' | 'employer'; reason?: string | null }): 'cancelled' | 'asked' {
  return db.tx(() => {
    const a = getAbsence(db, client.id, id)
    if (a.status !== 'requested' && a.status !== 'approved') throw new AppError('Dieser Eintrag ist nicht mehr gültig.')
    const p = person(db, client, a.employeeId)
    const label = leaveKinds[a.kind].label
    if (o.by === 'employee' && a.status === 'approved') {
      if (leaveKinds[a.kind].by !== 'ask' || a.end < today()) throw new AppError('Das kann nur Ihr Arbeitgeber ändern.')
      db.update('hrAbsences', id, { cancelAsked: 1 })
      tellEmployer(db, client.id, `${p.name} möchte ${label} ab ${formatDate(a.start)} zurücknehmen`, '/personal', o.userId)
      return 'asked'
    }
    db.update('hrAbsences', id, { status: 'cancelled', decidedAt: new Date().toISOString(), decidedBy: o.userId, reason: o.reason })
    refresh(db, p, getAbsence(db, client.id, id), o.userId)
    if (a.kind === 'sick') refreshLeaveAround(db, p, a.start, a.end, o.userId)
    if (o.by === 'employer') tellEmployee(db, p, `${label} ab ${formatDate(a.start)} wurde gestrichen`, '/urlaub', o.reason ?? undefined)
    writeAudit(db, o.userId, client.id, 'cancel', 'absence', id)
    return 'cancelled'
  })
}

interface YearRow {
  year: number
  opening: number | null
  adjustment: number
  note: string | null
  informedAt: string | null
  informedDays: number | null
}
export const yearRows = (db: Db, employeeId: number): YearRow[] => db.all<YearRow>('SELECT year, opening, adjustment, note, informedAt, informedDays FROM hrYears WHERE employeeId = ? ORDER BY year', [employeeId])

/** Entitlement of one year from the contract and the law. */
export function entitlement(db: Db, p: Person, year: number, all = listAbsences(db, p.client.id, { employeeId: p.e.id })): Leave {
  const profile = profileOf(db, p.e.id)
  const d = p.e.disability
  const parentalMonths = all.filter((a) => a.kind === 'parental' && a.status === 'approved' && a.data.cut !== false && !a.data.partTime).reduce((n, a) => n + wholeCalendarMonths(a.start, a.end, year), 0)
  return leaveOf({
    year, start: p.e.start, end: p.e.end, birthDate: p.e.birthDate, sections: leaveSections(p), parentalMonths, proRata: hrSettings(p.client).proRata,
    disabled: d && d.degree >= 50 && !d.equal ? { from: profile.disabledFrom, until: d.until } : null,
  })
}

export interface AccountYear extends LeaveAccount {
  leave: Leave
  /** Days brought in from before the accounts were kept here. */
  opening: number
  note: string | null
  informedAt: string | null
  carryReason: string
  /** Requested, not decided yet. */
  asked: number
}
/** The leave account from the first year kept here up to the year after `asOf` when leave is planned there. */
export function leaveAccount(db: Db, p: Person, asOf: IsoDate = today(), withRequests = false): AccountYear[] {
  const all = listAbsences(db, p.client.id, { employeeId: p.e.id })
  const rows = yearRows(db, p.e.id)
  const leaves = all.filter((a) => a.kind === 'vacation' && (a.status === 'approved' || a.status === 'requested'))
  const seen = [...rows.map((r) => r.year), ...leaves.map((a) => yearOf(a.start)), yearOf(asOf)]
  const from = Math.max(yearOf(p.e.start), Math.min(...seen))
  const to = Math.min(p.e.end ? yearOf(p.e.end) : 9999, Math.max(yearOf(asOf), ...leaves.map((a) => yearOf(a.end))))
  const years = Array.from({ length: Math.max(1, to - from + 1) }, (_, i) => from + i)
  const policy = hrSettings(p.client).carry
  const over = (kinds: LeaveKind[], day: IsoDate) => all.find((a) => a.status === 'approved' && kinds.includes(a.kind) && a.start <= day && a.end >= day)
  const input = years.map((year) => {
    const row = rows.find((r) => r.year === year)
    const leave = entitlement(db, p, year, all)
    const last = makeDate(year, 12, 31)
    const carry = carryUntil(year, { policy, informedAt: row?.informedAt, sickAtYearEnd: Boolean(over(['sick'], last)), protectedUntil: over(['maternity', 'parental'], last)?.end })
    return { year, entitlement: leave.total, adjustment: row?.adjustment ?? 0, opening: row?.opening ?? 0, carry, leave, row }
  })
  const daysOf = (status: AbsenceEntry['status']) => leaves.filter((a) => a.status === status).flatMap((a) => leaveDays(p, a, all))
  const asked = daysOf('requested')
  const accounts = leaveAccounts(input, [...daysOf('approved'), ...(withRequests ? asked : [])], asOf)
  return accounts.map((a, n) => ({
    ...a, leave: input[n]!.leave, opening: input[n]!.opening, note: input[n]!.row?.note ?? null, informedAt: input[n]!.row?.informedAt ?? null, carryReason: input[n]!.carry.reason,
    asked: total(asked.filter((d) => yearOf(d.date) === a.year)),
  }))
}
export const accountOf = (db: Db, p: Person, year: number, asOf: IsoDate = today()): AccountYear | undefined => leaveAccount(db, p, asOf).find((a) => a.year === year)

/** Continued pay for every sickness of an employee. */
export function sickPayOf(p: Person, all: AbsenceEntry[]): Map<number, SickPay> {
  const spells = all.filter((a) => a.kind === 'sick' && a.status === 'approved').map((a) => ({ id: a.id, from: a.start, to: a.end, illness: a.illness }))
  return new Map(sickPay(spells, p.e.start).map((s) => [s.id, s]))
}

/** Absences of a person as others may see them. */
export const absentOn = (all: AbsenceEntry[], date: IsoDate): AbsenceEntry | undefined => {
  const hits = all.filter((a) => a.status === 'approved' && a.start <= date && a.end >= date)
  return hits.find((a) => a.kind === 'sick' || a.kind === 'maternity') ?? hits[0]
}
export const nameOf = (db: Db, client: Client, employeeId: number): string => fullName(person(db, client, employeeId).e)
