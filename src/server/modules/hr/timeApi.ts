import { z } from 'zod'
import { addDays, endOfMonth, isDate, today } from '../../../core/dates.ts'
import { averageDay } from '../../../core/hr/worktime.ts'
import { AppError, client, zDate, zId, zMonth } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { changeEmployee } from '../payroll/service.ts'
import { fullName, person, profileOf, saveProfile, staffBetween, toPerson } from './people.ts'
import { approveSheet, branches, handoverLines, needsRecord, payOut, reopenSheet } from './sheets.ts'
import { accountStart, balanceAt, bookBalance, decideShift, listShifts, removeShift, saveShift, sheetOf, timeDays, timeMonth } from './times.ts'

export const zTime = z.string().regex(/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/, 'Uhrzeit prüfen').refine((s) => isDate(s.slice(0, 10)), 'Diesen Tag gibt es nicht.')
export const zShift = { start: zTime, end: zTime, breakMinutes: z.number().int().min(0).max(720).default(0), note: z.string().trim().max(200).nullable().optional(), cost: z.string().trim().max(36).nullable().optional(), reason: z.string().trim().max(300).nullable().optional() }
const zWeek = z.array(z.number().min(0).max(24)).length(7)
export interface Model {
  id: number
  name: string
  week: number[]
  breakMinutes: number
  start: string | null
  end: string | null
  people: number
}

export const timeApi = {
  /** One line per person for a month. */
  timeOverview: client('lohn:read', { month: zMonth }, (c, i) => {
    const first = `${i.month}-01`
    const last = endOfMonth(first)
    return staffBetween(c.db, c.clientId, first, last).filter((e) => profileOf(c.db, e.id).tracksTime).map((e) => {
      const p = toPerson(c.db, c.client, e)
      const m = timeMonth(c.db, p, i.month)
      const start = accountStart(c.db, p)
      return {
        employeeId: e.id, name: p.name, number: e.number, planned: m.planned, worked: m.worked, credit: m.credit, diff: m.diff, balance: m.balance, sheet: m.sheet, record: needsRecord(c.client, e),
        bad: m.days.reduce((n, d) => n + d.findings.filter((f) => f.level === 'bad').length, 0), open: m.days.reduce((n, d) => n + d.proposals.length, 0),
        missing: start ? m.days.filter((d) => d.planned > 0 && !d.worked && !d.absence && d.date >= start && d.date < today()).length : 0,
      }
    })
  }),
  timeMonth: client('lohn:read', { employeeId: zId, month: zMonth }, (c, i) => {
    const p = person(c.db, c.client, i.employeeId)
    const m = timeMonth(c.db, p, i.month)
    const last = endOfMonth(`${i.month}-01`) < today() ? endOfMonth(`${i.month}-01`) : addDays(today(), -1)
    const past = timeDays(c.db, p, addDays(last, -24 * 7 + 1), last)
    const off = new Set(past.filter((d) => d.absence).map((d) => d.date))
    // The average needs some weeks to say anything.
    const known = past.filter((d) => d.worked).length >= 20
    return { ...m, name: p.name, tracks: Boolean(profileOf(c.db, p.e.id).tracksTime), average: known ? Math.round(averageDay(new Map(past.map((d) => [d.date, d.worked])), last, p.calendar.place, (d) => off.has(d))) : null, handover: handoverLines(c.db, p, m) }
  }),
  timeProposals: client('lohn:read', {}, (c) =>
    listShifts(c.db, c.clientId, { status: ['proposed'] }).map((s) => ({ ...s, name: person(c.db, c.client, s.employeeId).name, old: s.replaces ? (listShifts(c.db, c.clientId, { employeeId: s.employeeId, status: ['valid', 'running'] }).find((x) => x.id === s.replaces) ?? null) : null })),
  ),
  /** Entries that were changed, with who and why. */
  timeHistory: client('lohn:read', { employeeId: zId, day: zDate }, (c, i) => {
    person(c.db, c.client, i.employeeId)
    return listShifts(c.db, c.clientId, { employeeId: i.employeeId, from: i.day, to: i.day, status: ['valid', 'running', 'proposed', 'rejected', 'replaced', 'removed'] }).map((s) => ({ ...s, by: s.createdBy ? c.db.value<string>('SELECT name FROM users WHERE id = ?', [s.createdBy]) : null }))
  }),
  saveShift: client('lohn:write', { employeeId: zId, replaces: zId.nullable().default(null), ...zShift }, (c, { employeeId, replaces, ...i }) => saveShift(c.db, person(c.db, c.client, employeeId), i, { replaces, userId: c.user.id, by: 'employer' })),
  removeShift: client('lohn:write', { employeeId: zId, id: zId, reason: z.string().trim().max(300) }, (c, i) => removeShift(c.db, person(c.db, c.client, i.employeeId), i.id, i.reason, { userId: c.user.id, by: 'employer' })),
  decideShift: client('lohn:write', { id: zId, approve: z.boolean(), answer: z.string().trim().max(300).nullable().default(null) }, (c, i) => {
    decideShift(c.db, c.client, i.id, i.approve, i.answer, c.user.id)
    return true
  }),
  bookBalance: client('lohn:write', { employeeId: zId, day: zDate, minutes: z.number().int().min(-60_000).max(60_000), reason: z.string().trim().min(3).max(200) }, (c, i) => {
    const { employeeId, ...b } = i
    return { id: bookBalance(c.db, person(c.db, c.client, employeeId), { ...b, kind: 'correction' }, c.user.id) }
  }),
  payOutTime: client('lohn:write', { employeeId: zId, month: zMonth, minutes: z.number().int().positive() }, (c, i) => {
    payOut(c.db, c.client, i.employeeId, i.month, i.minutes, c.user.id)
    return true
  }),
  approveSheet: client('lohn:write', { employeeId: zId, month: zMonth }, async (c, i) => approveSheet(c.db, c.client, i.employeeId, i.month, c.user.id)),
  /** Closes a month for everybody whose sheet is ready; says who is left and why. */
  approveSheets: client('lohn:write', { month: zMonth, employeeIds: z.array(zId).max(2000) }, async (c, i) => {
    const left: { name: string; why: string }[] = []
    let done = 0
    for (const id of i.employeeIds) {
      try {
        await approveSheet(c.db, c.client, id, i.month, c.user.id)
        done++
      } catch (error) {
        if (!(error instanceof AppError)) throw error
        left.push({ name: person(c.db, c.client, id).name, why: error.message })
      }
    }
    return { done, left }
  }),
  reopenSheet: client('lohn:write', { employeeId: zId, month: zMonth, reason: z.string().trim().min(3, 'Grund fehlt').max(300) }, (c, i) => {
    reopenSheet(c.db, c.client, i.employeeId, i.month, i.reason, c.user.id)
    return true
  }),

  timeModels: client('lohn:read', {}, (c) =>
    readRows('Arbeitszeitmodell', c.db.all<Omit<Model, 'week'> & { week: string }>('SELECT id, name, week, breakMinutes, start, "end", (SELECT COUNT(*) FROM hrProfiles WHERE modelId = m.id) AS people FROM hrModels m WHERE clientId = ? AND archived = 0 ORDER BY name', [c.clientId]), (m): Model => ({ ...m, week: JSON.parse(m.week) as number[] })),
  ),
  saveTimeModel: client('lohn:write', { id: zId.optional(), name: z.string().trim().min(2).max(60), week: zWeek, breakMinutes: z.number().int().min(0).max(180), start: z.string().regex(/^\d\d:\d\d$/).nullable(), end: z.string().regex(/^\d\d:\d\d$/).nullable() }, (c, { id, ...i }) => {
    if (c.db.value('SELECT id FROM hrModels WHERE clientId = ? AND name = ? AND id IS NOT ?', [c.clientId, i.name, id ?? null])) throw new AppError('Ein Modell mit diesem Namen gibt es schon.', 'name')
    const row = { ...i, week: JSON.stringify(i.week) }
    if (id) {
      if (!c.db.value('SELECT id FROM hrModels WHERE id = ? AND clientId = ?', [id, c.clientId])) throw new AppError('Dieses Modell gibt es nicht.', undefined, 404)
      c.db.update('hrModels', id, row)
    } else id = c.db.insert('hrModels', { ...row, clientId: c.clientId })
    c.audit('save', 'timeModel', id, i)
    return { id }
  }),
  archiveTimeModel: client('lohn:write', { id: zId }, (c, i) => c.db.run('UPDATE hrModels SET archived = 1 WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0),
  /** The weekly hours are master data of payroll; the model writes them there from a day on. */
  assignTimeModel: client('lohn:write', { employeeId: zId, modelId: zId, from: zDate }, (c, i) => {
    const m = c.db.one<{ name: string; week: string }>('SELECT name, week FROM hrModels WHERE id = ? AND clientId = ? AND archived = 0', [i.modelId, c.clientId])
    if (!m) throw new AppError('Dieses Modell gibt es nicht.', undefined, 404)
    changeEmployee(c.db, c.clientId, i.employeeId, { week: JSON.parse(m.week) as number[] }, { validFrom: i.from, note: `Arbeitszeitmodell ${m.name}`, userId: c.user.id })
    saveProfile(c.db, c.clientId, i.employeeId, { modelId: i.modelId })
    c.audit('assign', 'timeModel', i.modelId, i)
    return true
  }),
  timeProfiles: client('lohn:read', {}, (c) =>
    staffBetween(c.db, c.clientId, today(), today()).map((e) => {
      const p = profileOf(c.db, e.id)
      return { ...p, employeeId: e.id, name: fullName(e), week: e.week, balance: p.tracksTime ? balanceAt(c.db, toPerson(c.db, c.client, e), addDays(today(), -1)) : null }
    }),
  ),
  saveTimeProfile: client('lohn:write', { employeeId: zId, tracksTime: z.boolean(), balanceFrom: zDate.nullable(), balanceStart: z.number().int().min(-60_000).max(60_000) }, (c, { employeeId, ...i }) => {
    if (i.balanceFrom && sheetOf(c.db, employeeId, i.balanceFrom.slice(0, 7))?.approvedAt) throw new AppError('Dieser Monat ist schon abgeschlossen.', 'balanceFrom')
    saveProfile(c.db, c.clientId, employeeId, { ...i, tracksTime: Number(i.tracksTime) })
    c.audit('update', 'timeProfile', employeeId, i)
    return true
  }),
  timeBranches: client('lohn:read', {}, () => branches),
}
