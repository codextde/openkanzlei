import { addDays, addMonths, today } from '../../../core/dates.ts'
import { dayValue } from '../../../core/hr/days.ts'
import type { Db } from '../../db.ts'
import { type Client, client } from '../../module.ts'
import { employees } from '../payroll/service.ts'
import { absentOn, leaveKinds, listAbsences, recount } from './absences.ts'
import { changeLabels, listChanges } from './changes.ts'
import { listJoiners } from './joiners.ts'
import { fullName, profileOf, toPerson } from './people.ts'
import { dueReminders, reminders } from './reminders.ts'
import { papers } from './retention.ts'
import { listShifts } from './times.ts'
import { listTrips } from './trips.ts'

export type Presence = 'in' | 'pause' | 'done' | 'absent' | 'expected' | 'free' | 'unknown'
export function presence(db: Db, c: Client, day = today()) {
  const absences = Map.groupBy(listAbsences(db, c.id, { from: day, to: day, status: ['approved'] }), (a) => a.employeeId)
  // Without any entry in the last weeks nobody expects a clocked start.
  const clocking = new Set(db.all<{ id: number }>('SELECT DISTINCT employeeId AS id FROM hrShifts WHERE clientId = ? AND day >= ?', [c.id, addDays(day, -42)]).map((r) => r.id))
  const shifts = Map.groupBy(listShifts(db, c.id, { from: addDays(day, -1), to: day }), (s) => s.employeeId)
  return employees(db, c.id, { date: day }).map((e) => {
    const p = toPerson(db, c, e)
    const absence = absentOn(absences.get(e.id) ?? [], day)
    const all = shifts.get(e.id) ?? []
    const running = all.find((s) => s.status === 'running')
    const done = all.filter((s) => s.day === day && s.end)
    const state: Presence = running ? (running.breaks.at(-1)?.[1] === null ? 'pause' : 'in') : done.length ? 'done' : absence ? 'absent' : dayValue(day, p.calendar) === 0 ? 'free' : profileOf(db, e.id).tracksTime && clocking.has(e.id) ? 'expected' : 'unknown'
    return { employeeId: e.id, name: p.name, department: e.department, state, since: running?.start ?? null, until: done.at(-1)?.end ?? null, label: absence && !running && !done.length ? leaveKinds[absence.kind].label : null, awayUntil: absence?.end ?? null }
  })
}

/** Everything that waits for the employer. */
export function requests(db: Db, c: Client, userId: number) {
  const names = new Map(employees(db, c.id, { who: 'all' }).map((e) => [e.id, fullName(e)]))
  const name = (id: number) => names.get(id) ?? ''
  const last = addMonths(`${today().slice(0, 7)}-01`, -1).slice(0, 7)
  return {
    leave: recount(db, c, listAbsences(db, c.id, { status: ['requested', 'approved'] }).filter((a) => a.status === 'requested' || a.cancelAsked)).map((a) => ({ ...a, label: leaveKinds[a.kind].label, name: name(a.employeeId) })),
    times: listShifts(db, c.id, { status: ['proposed'] }).map((s) => ({ id: s.id, employeeId: s.employeeId, name: name(s.employeeId), day: s.day, start: s.start, end: s.end, breakMinutes: s.pause, removal: s.removal, reason: s.reason, old: s.replaces ? db.one<{ start: string; end: string | null }>('SELECT start, "end" FROM hrShifts WHERE id = ?', [s.replaces]) : null })),
    trips: listTrips(db, c.id, { status: ['submitted'] }).map((t) => ({ id: t.id, name: name(t.employeeId), purpose: t.purpose, start: t.start, total: t.total })),
    changes: listChanges(db, c.id, { open: true }).map((r) => ({ ...r, name: name(r.employeeId), fields: Object.entries(r.patch).map(([k, v]) => ({ label: changeLabels[k as keyof typeof changeLabels], value: Array.isArray(v) ? v.map((x) => x.name || 'Kind').join(', ') : String(v ?? '') })) })),
    joiners: listJoiners(db, c.id).filter((j) => j.status === 'submitted').map((j) => ({ id: j.id, name: j.name, start: j.offer.start, submittedAt: j.submittedAt })),
    // Papers a colleague wants to delete; the second person looks here.
    erasures: papers(db, c, userId).filter((p) => p.state === 'proposed').length,
    sheets: db.value<number>('SELECT COUNT(*) FROM hrSheets WHERE clientId = ? AND signedAt IS NOT NULL AND approvedAt IS NULL', [c.id]) ?? 0,
    sheetMonth: last,
  }
}
export const requestCount = (r: ReturnType<typeof requests>): number => r.leave.length + r.times.length + r.trips.length + r.changes.length + r.joiners.length + (r.erasures ? 1 : 0)

export const overviewApi = {
  today: client('lohn:read', {}, (c) => ({
    day: today(), people: presence(c.db, c.client), requests: requests(c.db, c.client, c.user.id), reminders: dueReminders(reminders(c.db, c.client, c.user.id)),
    coming: listAbsences(c.db, c.clientId, { from: addDays(today(), 1), to: addDays(today(), 14), status: ['approved'] }).filter((a) => a.start > today()).map((a) => ({ id: a.id, name: fullName(employees(c.db, c.clientId, { who: 'all' }).find((e) => e.id === a.employeeId)!), label: leaveKinds[a.kind].label, start: a.start, end: a.end })),
  })),
  /** Small figures for the overview of the client. */
  todayCard: client('lohn:read', {}, (c) => {
    const people = presence(c.db, c.client)
    return { staff: people.length, here: people.filter((p) => ['in', 'pause', 'done'].includes(p.state)).length, absent: people.filter((p) => p.state === 'absent').map((p) => ({ name: p.name, label: p.label })), open: requestCount(requests(c.db, c.client, c.user.id)), reminders: dueReminders(reminders(c.db, c.client, c.user.id)).slice(0, 4).map((r) => ({ title: r.title, name: r.name, due: r.due })) }
  }),
}
