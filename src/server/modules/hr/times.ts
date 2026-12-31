import { addDays, addMonths, endOfMonth, formatDate, startOfMonth, today, weekday, type IsoDate } from '../../../core/dates.ts'
import { eachDay, holidayName, plannedHours, shareOf } from '../../../core/hr/days.ts'
import { breakTotal, checkDay, type Finding, type LocalTime, minutesBetween, requiredBreak, type Shift, supplementMinutes, type Supplements, workMinutes } from '../../../core/hr/worktime.ts'
import { writeAudit } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { absentOn, type AbsenceEntry, leaveKinds, listAbsences, spanOf, tellEmployee, tellEmployer } from './absences.ts'
import { isYouth, nowLocal, type Person, person, type Profile, profileOf, requireEmployed } from './people.ts'
import { hrSettings } from './settings.ts'

interface ShiftRow {
  id: number
  clientId: number
  employeeId: number
  day: string
  start: string
  end: string | null
  breaks: string
  breakMinutes: number
  note: string | null
  cost: string | null
  source: 'clock' | 'manual'
  status: 'running' | 'valid' | 'proposed' | 'rejected' | 'replaced' | 'removed'
  replaces: number | null
  removal: number
  reason: string | null
  answer: string | null
  createdAt: string
  createdBy: number | null
}
/** A break without an end is still running. */
export type Pause = [from: LocalTime, to: LocalTime | null]
export interface ShiftEntry extends Omit<ShiftRow, 'breaks' | 'removal' | 'clientId'> {
  breaks: Pause[]
  removal: boolean
  minutes: number
  pause: number
}
const closedShift = (s: { start: string; end: string; breaks: Pause[]; breakMinutes: number }): Shift => ({ start: s.start, end: s.end, breaks: s.breaks.map(([a, b]) => [a, b ?? s.end]), breakMinutes: s.breakMinutes })
function toShift({ clientId: _, ...row }: ShiftRow): ShiftEntry {
  const breaks = json<Pause[]>(row.breaks, [])
  const now = row.end ?? nowLocal()
  const shift = closedShift({ ...row, breaks, end: now > row.start ? now : row.start })
  return { ...row, breaks, removal: Boolean(row.removal), minutes: Math.max(0, workMinutes(shift)), pause: breakTotal(shift) }
}

export const listShifts = (db: Db, clientId: number, q: { employeeId?: number; from?: string; to?: string; status?: ShiftRow['status'][] }): ShiftEntry[] =>
  readRows('Arbeitszeit', db.all<ShiftRow>(
      `SELECT * FROM hrShifts WHERE clientId = $clientId AND ($employeeId IS NULL OR employeeId = $employeeId) AND ($from IS NULL OR day >= $from) AND ($to IS NULL OR day <= $to)
       AND status IN (SELECT value FROM json_each($status)) ORDER BY start, id`,
      { clientId, employeeId: q.employeeId, from: q.from, to: q.to, status: JSON.stringify(q.status ?? ['running', 'valid']) },
    ), toShift)
function getShift(db: Db, clientId: number, id: number): ShiftEntry {
  const row = db.one<ShiftRow>('SELECT * FROM hrShifts WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Zeit gibt es nicht.', undefined, 404)
  return toShift(row)
}
export const runningShift = (db: Db, employeeId: number): ShiftEntry | null => {
  const row = db.one<ShiftRow>("SELECT * FROM hrShifts WHERE employeeId = ? AND status = 'running'", [employeeId])
  return row && toShift(row)
}

/** In a signed month nothing changes any more until it is opened again. */
function requireOpen(db: Db, employeeId: number, day: IsoDate) {
  const sheet = db.one<{ approvedAt: string | null }>('SELECT approvedAt FROM hrSheets WHERE employeeId = ? AND month = ? AND (signedAt IS NOT NULL OR approvedAt IS NOT NULL)', [employeeId, day.slice(0, 7)])
  if (sheet) throw new AppError(sheet.approvedAt ? 'Der Stundenzettel für diesen Monat ist abgeschlossen. Bitte zuerst wieder öffnen.' : 'Der Stundenzettel ist schon unterschrieben. Bitte zuerst die Unterschrift zurücknehmen.')
}

/** One tap: start, take a break, go on, stop. */
export function clock(db: Db, p: Person, action: 'in' | 'pause' | 'resume' | 'out', userId: number, now: LocalTime = nowLocal()): ShiftEntry | null {
  return db.tx(() => {
    const open = runningShift(db, p.e.id)
    const day = now.slice(0, 10)
    if (action === 'in') {
      requireEmployed(p)
      if (open) throw new AppError('Sie sind schon eingestempelt.')
      if (day < p.e.start) throw new AppError(`Ihr Arbeitsverhältnis beginnt am ${formatDate(p.e.start)}.`)
      requireOpen(db, p.e.id, day)
      const last = db.value<string>("SELECT MAX(\"end\") FROM hrShifts WHERE employeeId = ? AND status = 'valid' AND day = ?", [p.e.id, day])
      db.insert('hrShifts', { clientId: p.client.id, employeeId: p.e.id, day, start: last && last > now ? last : now, source: 'clock', status: 'running', createdAt: new Date().toISOString(), createdBy: userId })
      return runningShift(db, p.e.id)
    }
    if (!open) throw new AppError('Sie sind nicht eingestempelt.')
    const breaks = [...open.breaks]
    const paused = breaks.at(-1)?.[1] === null
    if (action === 'pause') {
      if (paused) throw new AppError('Die Pause läuft schon.')
      breaks.push([now, null])
      db.update('hrShifts', open.id, { breaks: JSON.stringify(breaks) })
      return runningShift(db, p.e.id)
    }
    if (paused) {
      const from = breaks.pop()![0]
      if (from < now) breaks.push([from, now])
    } else if (action === 'resume') throw new AppError('Es läuft keine Pause.')
    if (action === 'resume') {
      db.update('hrShifts', open.id, { breaks: JSON.stringify(breaks) })
      return runningShift(db, p.e.id)
    }
    // Tapped twice by mistake: nothing worked, nothing to keep.
    if (now <= open.start) {
      db.remove('hrShifts', open.id)
      return null
    }
    if (minutesBetween(open.start, now) > 24 * 60) throw new AppError('Sie sind seit mehr als einem Tag eingestempelt. Bitte tragen Sie das richtige Ende nach.')
    const shift = closedShift({ start: open.start, end: now, breaks, breakMinutes: 0 })
    const breakMinutes = breaks.length || !hrSettings(p.client).autoBreak ? 0 : autoBreak(db, p, workMinutes(shift))
    db.update('hrShifts', open.id, { end: now, breaks: JSON.stringify(breaks), breakMinutes, status: 'valid' })
    return getShift(db, p.client.id, open.id)
  })
}
/** The break of the model, but never less than the law asks for, and only for long enough shifts. */
function autoBreak(db: Db, p: Person, minutes: number): number {
  const need = requiredBreak(minutes, isYouth(p.e, today()))
  if (!need) return 0
  const { modelId } = profileOf(db, p.e.id)
  return Math.max(need, modelId ? (db.value<number>('SELECT breakMinutes FROM hrModels WHERE id = ?', [modelId]) ?? 0) : 0)
}

export interface ShiftInput {
  start: LocalTime
  end: LocalTime
  breakMinutes: number
  note?: string | null
  cost?: string | null
  reason?: string | null
}
function checkShift(db: Db, p: Person, i: ShiftInput, replaces: number | null) {
  const day = i.start.slice(0, 10)
  if (i.end <= i.start) throw new AppError('Das Ende liegt vor dem Beginn.', 'end')
  const length = minutesBetween(i.start, i.end)
  if (length > 24 * 60) throw new AppError('Eine Schicht dauert höchstens 24 Stunden.', 'end')
  if (i.breakMinutes >= length) throw new AppError('Die Pause ist länger als die Arbeitszeit.', 'breakMinutes')
  if (i.end > nowLocal()) throw new AppError('Diese Zeit liegt in der Zukunft.', 'end')
  if (day < p.e.start || (p.e.end && day > p.e.end)) throw new AppError('Der Tag liegt außerhalb des Arbeitsverhältnisses.', 'start')
  const other = db.one<{ start: string; end: string | null }>(
    "SELECT start, \"end\" FROM hrShifts WHERE employeeId = $e AND status IN ('valid','running','proposed') AND removal = 0 AND id IS NOT $id AND replaces IS NOT $id AND start < $end AND COALESCE(\"end\", '9999') > $start LIMIT 1",
    { e: p.e.id, id: replaces ?? -1, start: i.start, end: i.end },
  )
  if (other) throw new AppError(`Von ${other.start.slice(11)} ${other.end ? `bis ${other.end.slice(11)} Uhr` : 'Uhr an'} ist schon eine Zeit eingetragen.`, 'start')
  requireOpen(db, p.e.id, day)
}

/** Enters or corrects a time. The old entry is kept; what the employee changes afterwards waits for approval. */
export function saveShift(db: Db, p: Person, input: ShiftInput, o: { replaces?: number | null; userId: number | null; by: 'employee' | 'employer' }): { id: number; proposed: boolean } {
  return db.tx(() => {
    if (o.by === 'employee') requireEmployed(p)
    const before = o.replaces ? ownShift(db, p, o.replaces) : null
    checkShift(db, p, input, before?.id ?? null)
    if (before) requireOpen(db, p.e.id, before.day)
    const day = input.start.slice(0, 10)
    const proposed = o.by === 'employee' && hrSettings(p.client).approveTimes && (before !== null || day !== today())
    if (before && !input.reason?.trim()) throw new AppError('Bitte kurz sagen, warum die Zeit geändert wird.', 'reason')
    if (before) db.run("DELETE FROM hrShifts WHERE replaces = ? AND status = 'proposed'", [before.id])
    const id = db.insert('hrShifts', {
      clientId: p.client.id, employeeId: p.e.id, day, start: input.start, end: input.end, breakMinutes: input.breakMinutes, note: input.note, cost: input.cost, reason: input.reason,
      source: 'manual', status: proposed ? 'proposed' : 'valid', replaces: before?.id, createdAt: new Date().toISOString(), createdBy: o.userId,
    })
    if (before && !proposed) db.update('hrShifts', before.id, { status: 'replaced' })
    writeAudit(db, o.userId, p.client.id, before ? 'correct' : 'create', 'shift', id, { before, after: input })
    if (proposed) tellEmployer(db, p.client.id, `${p.name}: Arbeitszeit vom ${formatDate(day)} prüfen`, '/personal', o.userId)
    else if (o.by === 'employer') tellEmployee(db, p, `Ihre Arbeitszeit vom ${formatDate(day)} wurde ${before ? 'berichtigt' : 'eingetragen'}`, '/zeiten', input.reason ?? undefined)
    return { id, proposed }
  })
}
function ownShift(db: Db, p: Person, id: number): ShiftEntry {
  const s = getShift(db, p.client.id, id)
  if (s.employeeId !== p.e.id) throw new AppError('Diese Zeit gibt es nicht.', undefined, 404)
  if (s.status !== 'valid' && s.status !== 'running') throw new AppError('Diese Zeit wurde schon geändert.')
  return s
}

export function removeShift(db: Db, p: Person, id: number, reason: string, o: { userId: number; by: 'employee' | 'employer' }): { proposed: boolean } {
  return db.tx(() => {
    const s = db.one<ShiftRow>('SELECT * FROM hrShifts WHERE id = ? AND employeeId = ? AND clientId = ?', [id, p.e.id, p.client.id])
    if (!s) throw new AppError('Diese Zeit gibt es nicht.', undefined, 404)
    if (s.status === 'proposed') {
      db.remove('hrShifts', id)
      return { proposed: false }
    }
    ownShift(db, p, id)
    requireOpen(db, p.e.id, s.day)
    if (!reason.trim()) throw new AppError('Bitte kurz sagen, warum die Zeit gelöscht wird.', 'reason')
    const proposed = o.by === 'employee' && hrSettings(p.client).approveTimes
    if (proposed) {
      db.run("DELETE FROM hrShifts WHERE replaces = ? AND status = 'proposed'", [id])
      db.insert('hrShifts', { clientId: p.client.id, employeeId: p.e.id, day: s.day, start: s.start, end: s.end, breaks: s.breaks, breakMinutes: s.breakMinutes, source: 'manual', status: 'proposed', replaces: id, removal: 1, reason, createdAt: new Date().toISOString(), createdBy: o.userId })
      tellEmployer(db, p.client.id, `${p.name}: Arbeitszeit vom ${formatDate(s.day)} prüfen`, '/personal', o.userId)
    } else db.update('hrShifts', id, { status: 'removed', reason })
    writeAudit(db, o.userId, p.client.id, 'remove', 'shift', id, { reason, proposed })
    return { proposed }
  })
}

export function decideShift(db: Db, client: Client, id: number, approve: boolean, answer: string | null, userId: number): void {
  db.tx(() => {
    const s = getShift(db, client.id, id)
    if (s.status !== 'proposed') throw new AppError('Darüber ist schon entschieden.')
    if (!approve && !answer?.trim()) throw new AppError('Bitte einen Grund nennen, der Mitarbeiter liest ihn.', 'answer')
    const p = person(db, client, s.employeeId)
    if (approve) {
      requireOpen(db, p.e.id, s.day)
      if (!s.removal) checkShift(db, p, { ...s, end: s.end! }, s.replaces === null ? s.id : s.replaces)
      if (s.replaces) db.update('hrShifts', s.replaces, { status: s.removal ? 'removed' : 'replaced' })
    }
    db.update('hrShifts', id, { status: approve ? (s.removal ? 'removed' : 'valid') : 'rejected', answer, decidedAt: new Date().toISOString(), decidedBy: userId })
    writeAudit(db, userId, client.id, approve ? 'approve' : 'reject', 'shift', id, { answer })
    tellEmployee(db, p, `Ihre Änderung der Arbeitszeit vom ${formatDate(s.day)} ist ${approve ? 'genehmigt' : 'abgelehnt'}`, '/zeiten', answer ?? undefined)
  })
}

export interface TimeDay {
  date: IsoDate
  holiday: string | null
  absence: { id: number; label: string; kind: AbsenceEntry['kind'] } | null
  /** Minutes: agreed, worked, and counted for paid time off. */
  planned: number
  worked: number
  credit: number
  pause: number
  diff: number
  shifts: ShiftEntry[]
  proposals: ShiftEntry[]
  findings: Finding[]
}
/** Every day between two dates with what was agreed, worked and credited. */
export function timeDays(db: Db, p: Person, from: IsoDate, to: IsoDate): TimeDay[] {
  const a = p.e.start > from ? p.e.start : from
  const b = p.e.end && p.e.end < to ? p.e.end : to
  if (a > b) return []
  const now = today()
  const profile = profileOf(db, p.e.id)
  const all = listShifts(db, p.client.id, { employeeId: p.e.id, from: addDays(a, -2), to: b, status: ['running', 'valid', 'proposed'] })
  const byDay = Map.groupBy(all, (s) => s.day)
  const absences = listAbsences(db, p.client.id, { employeeId: p.e.id, from: a, to: b, status: ['approved'] })
  let previousEnd: LocalTime | null = all.filter((s) => s.day < a && s.status === 'valid').at(-1)?.end ?? null
  return [...eachDay(a, b)].map((date) => {
    const list = byDay.get(date) ?? []
    const shifts = list.filter((s) => s.status !== 'proposed')
    const planned = Math.round(plannedHours(date, p.calendar) * 60)
    const absence = absentOn(absences, date)
    const worked = shifts.reduce((n, s) => n + s.minutes, 0)
    // Time off for overtime is paid with hours from the account.
    const credit = absence && absence.kind !== 'flex' ? Math.round(planned * shareOf(spanOf(absence), date)) : 0
    const done = shifts.filter((s) => s.end).map((s) => closedShift({ ...s, end: s.end! }))
    const findings = done.length ? checkDay(done, { place: p.calendar.place, previousEnd, youth: isYouth(p.e, date), expecting: Boolean(profile.expecting) && date <= addMonths(profile.expecting!, 1) }) : []
    if (shifts.some((s) => !s.end && s.day < now)) findings.push({ rule: 'max', level: 'bad', text: 'Kein Ende eingetragen.' })
    previousEnd = done.at(-1)?.end ?? previousEnd
    const counts = date < now || worked > 0
    return {
      date, holiday: holidayName(date, p.calendar.place), absence: absence ? { id: absence.id, label: leaveKinds[absence.kind].label, kind: absence.kind } : null,
      planned, worked, credit, pause: shifts.reduce((n, s) => n + s.pause, 0), diff: counts ? worked + credit - planned : 0, shifts, proposals: list.filter((s) => s.status === 'proposed'), findings,
    }
  })
}

const sum = (days: TimeDay[], key: 'planned' | 'worked' | 'credit' | 'diff') => days.reduce((n, d) => n + d[key], 0)
/** First day the account runs from: set by hand, otherwise the month of the first entry. */
export function accountStart(db: Db, p: Person, profile: Profile = profileOf(db, p.e.id)): IsoDate | null {
  if (profile.balanceFrom) return profile.balanceFrom
  const first = db.value<string>("SELECT MIN(day) FROM hrShifts WHERE employeeId = ? AND status IN ('valid','running')", [p.e.id])
  return first && (startOfMonth(first) > p.e.start ? startOfMonth(first) : p.e.start)
}
/** Minutes on the time account at the end of a day. */
export function balanceAt(db: Db, p: Person, day: IsoDate): number {
  const profile = profileOf(db, p.e.id)
  const start = profile.tracksTime ? accountStart(db, p, profile) : null
  if (!start || start > day) return 0
  const booked = db.value<number>('SELECT SUM(minutes) FROM hrBalances WHERE employeeId = ? AND day >= ? AND day <= ?', [p.e.id, start, day]) ?? 0
  return profile.balanceStart + sum(timeDays(db, p, start, day), 'diff') + booked
}

export interface TimeMonth {
  month: string
  days: TimeDay[]
  planned: number
  worked: number
  credit: number
  diff: number
  before: number
  booked: number
  balance: number
  supplements: Supplements
  sheet: Sheet | null
}
export interface Sheet {
  id: number
  hash: string
  signedAt: string | null
  signedName: string | null
  approvedAt: string | null
  handedAt: string | null
  documentId: number | null
}
export const sheetOf = (db: Db, employeeId: number, month: string): Sheet | null => db.one<Sheet>('SELECT id, hash, signedAt, signedName, approvedAt, handedAt, documentId FROM hrSheets WHERE employeeId = ? AND month = ?', [employeeId, month])

export function timeMonth(db: Db, p: Person, month: string): TimeMonth {
  const first = `${month}-01`
  const last = endOfMonth(first)
  const start = accountStart(db, p)
  const days = timeDays(db, p, first, last).map((d) => (start && d.date < start ? { ...d, diff: 0 } : d))
  const before = balanceAt(db, p, addDays(first, -1))
  const booked = db.value<number>('SELECT SUM(minutes) FROM hrBalances WHERE employeeId = ? AND day BETWEEN ? AND ?', [p.e.id, first, last]) ?? 0
  const opening = start && start >= first && start <= last ? profileOf(db, p.e.id).balanceStart : 0
  const diff = sum(days, 'diff')
  const shifts = days.flatMap((d) => d.shifts.filter((s) => s.end).map((s) => closedShift({ ...s, end: s.end! })))
  return { month, days, planned: sum(days, 'planned'), worked: sum(days, 'worked'), credit: sum(days, 'credit'), diff, before: before + opening, booked, balance: before + opening + diff + booked, supplements: supplementMinutes(shifts, p.calendar.place), sheet: sheetOf(db, p.e.id, month) }
}

/** Correction or payout of the account by the employer. */
export function bookBalance(db: Db, p: Person, b: { day: string; minutes: number; kind: 'payout' | 'correction'; reason: string }, userId: number | null): number {
  requireOpen(db, p.e.id, b.day)
  const id = db.insert('hrBalances', { clientId: p.client.id, employeeId: p.e.id, ...b, createdAt: new Date().toISOString(), createdBy: userId })
  writeAudit(db, userId, p.client.id, b.kind, 'timeAccount', id, b)
  return id
}
export const isWeekend = (date: IsoDate): boolean => weekday(date) > 5
