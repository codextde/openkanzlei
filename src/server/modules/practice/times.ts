import { z } from 'zod'
import { addDays, today, weekday } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import { type Absence, workMinutes } from '../../../core/practice/schedule.ts'
import { holidays, isWorkday } from '../../../core/tax/deadlines.ts'
import { atSite, leads } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, firm, zCents, zDate, zId } from '../../module.ts'
import { readRow } from '../../rows.ts'
import type { EngagementRow } from './engagements.ts'
import { absenceKinds } from './kinds.ts'
import { placeOf } from './place.ts'
import { mustBeStaff, mustLead, mustLeadFirm, mustSee } from './rights.ts'

export interface TimeRow {
  id: number
  userId: number
  date: string
  startAt: string | null
  minutes: number
  clientId: number | null
  engagementId: number | null
  activity: string
  text: string | null
  billable: number
  /** Cents per hour for the client, and what the hour costs the firm; both as of the day of entry. */
  rate: number
  cost: number
  invoiceId: number | null
  createdAt: string
}
export interface Profile {
  userId: number
  /** Minutes per weekday, Monday first. */
  week: number[]
  hourlyRate: number
  costRate: number
  /** Share of working time that should be billable, percent. */
  target: number
  vacationDays: number
}
export interface Activity {
  id: number
  code: string
  name: string
  billable: number
  active: number
}

export const standardActivities: [code: string, name: string, billable: boolean][] = [
  ['BUCH', 'Buchführung', true], ['LOHN', 'Lohnabrechnung', true], ['JA', 'Jahresabschluss', true], ['STE', 'Steuererklärungen', true], ['BESCH', 'Bescheidprüfung und Einspruch', true], ['BP', 'Betriebsprüfung', true],
  ['BER', 'Beratung und Besprechung', true], ['TEL', 'Telefon und E-Mail', true], ['ORG', 'Kanzleiorganisation', false], ['FORT', 'Fortbildung', false], ['AKQ', 'Neue Mandanten', false],
]
export function ensureActivities(db: Db): void {
  if (db.value('SELECT id FROM activities LIMIT 1') !== null) return
  for (const [code, name, billable] of standardActivities) db.insert('activities', { code, name, billable })
}

const usualProfile = { week: [480, 480, 480, 480, 480, 0, 0], hourlyRate: 9500, costRate: 5500, target: 75, vacationDays: 30 }
export function profileOf(db: Db, userId: number): Profile {
  const row = db.one<Omit<Profile, 'week'> & { week: string }>('SELECT * FROM staffProfiles WHERE userId = ?', [userId])
  return row ? { ...row, week: readRow('Arbeitszeit', row, (r) => JSON.parse(r.week) as number[]) } : { userId, ...usualProfile }
}

/** Agreed rate of the engagement, otherwise the person's. */
const rateFor = (db: Db, engagementId: number | null | undefined, profile: Profile) => (engagementId ? db.value<number>('SELECT hourlyRate FROM engagements WHERE id = ?', [engagementId]) : null) ?? profile.hourlyRate

interface TimeInput {
  date: string
  startAt?: string | null
  minutes: number
  clientId: number | null
  engagementId?: number | null
  activity: string
  text?: string | null
  billable: boolean
}
export function addTime(db: Db, userId: number, i: TimeInput): number {
  const profile = profileOf(db, userId)
  return db.insert('workTimes', { ...i, userId, billable: i.clientId !== null && i.billable, rate: rateFor(db, i.engagementId, profile), cost: profile.costRate, createdAt: new Date().toISOString() })
}

function checkTime(c: Ctx, i: Pick<TimeInput, 'clientId' | 'engagementId' | 'activity'>): Activity {
  mustSee(c, i.clientId, 'read')
  ensureActivities(c.db)
  const activity = c.db.one<Activity>('SELECT * FROM activities WHERE code = ?', [i.activity])
  if (!activity) throw new AppError('Diese Tätigkeit gibt es nicht.', 'activity')
  if (activity.billable && i.clientId === null) throw new AppError(`${activity.name} braucht einen Mandanten.`, 'clientId')
  if (i.engagementId && c.db.one<EngagementRow>('SELECT * FROM engagements WHERE id = ?', [i.engagementId])?.clientId !== i.clientId) throw new AppError('Der Auftrag gehört zu einem anderen Mandanten.', 'engagementId')
  return activity
}

const ownTime = (c: Ctx, id: number): TimeRow => {
  const row = c.db.one<TimeRow>('SELECT * FROM workTimes WHERE id = ?', [id])
  if (!row || (row.userId !== c.user.id && !leads(c.db, c.user, row.userId))) throw new AppError('Diese Zeit gibt es nicht.', undefined, 404)
  if (row.invoiceId) throw new AppError('Diese Zeit ist schon abgerechnet.')
  return row
}
/** Others' hours are for the management. */
const whose = (c: Ctx, userId: number | undefined): number => {
  if (userId && userId !== c.user.id) mustLead(c, userId)
  return userId ?? c.user.id
}

const zActivity = z.string().trim().min(1, 'Tätigkeit wählen').max(12)
const zTime = {
  date: zDate, startAt: z.string().regex(/^\d\d:\d\d$/).nullable().optional(), minutes: z.number().int().min(1, 'Dauer fehlt').max(1440), clientId: zId.nullable(), engagementId: zId.nullable().optional(),
  activity: zActivity, text: z.string().trim().max(300).nullable().optional(), billable: z.boolean(),
}

interface Timer {
  userId: number
  startedAt: string
  clientId: number | null
  engagementId: number | null
  activity: string
  text: string | null
}
const berlin = (iso: string) => new Date(iso).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' })
function stop(c: Ctx): number | null {
  const timer = c.db.one<Timer>('SELECT * FROM workTimers WHERE userId = ?', [c.user.id])
  if (!timer) return null
  c.db.run('DELETE FROM workTimers WHERE userId = ?', [c.user.id])
  const minutes = Math.min(1440, Math.round((Date.now() - Date.parse(timer.startedAt)) / 60_000))
  if (minutes < 1) return null
  const billable = Boolean(c.db.value('SELECT billable FROM activities WHERE code = ?', [timer.activity]))
  return addTime(c.db, c.user.id, { ...timer, date: new Date(timer.startedAt).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }), startAt: berlin(timer.startedAt), minutes, billable })
}

const view = `SELECT w.*, c.name AS clientName, c.number AS clientNumber, e.title AS engagement, a.name AS activityName, u.name AS userName FROM workTimes w
  LEFT JOIN clients c ON c.id = w.clientId LEFT JOIN engagements e ON e.id = w.engagementId LEFT JOIN activities a ON a.code = w.activity JOIN users u ON u.id = w.userId`
export type TimeView = Omit<TimeRow, 'cost'> & { clientName: string | null; clientNumber: number | null; engagement: string | null; activityName: string | null; userName: string }

export const timeApi = {
  timer: firm('kanzlei:read', {}, (c) =>
    c.db.one<Timer & { clientName: string | null; engagement: string | null; activityName: string }>(
      'SELECT t.*, c.name AS clientName, e.title AS engagement, a.name AS activityName FROM workTimers t LEFT JOIN clients c ON c.id = t.clientId LEFT JOIN engagements e ON e.id = t.engagementId LEFT JOIN activities a ON a.code = t.activity WHERE t.userId = ?',
      [c.user.id],
    ),
  ),
  /** Starting something else saves what was running. */
  startTimer: firm('kanzlei:write', { clientId: zId.nullable(), engagementId: zId.nullable().optional(), activity: zActivity, text: z.string().trim().max(300).nullable().optional() }, (c, i) => {
    checkTime(c, i)
    const saved = stop(c)
    c.db.insert('workTimers', { ...i, userId: c.user.id, startedAt: new Date().toISOString() })
    return { saved }
  }),
  changeTimer: firm('kanzlei:write', { text: z.string().trim().max(300).nullable() }, (c, i) => c.db.run('UPDATE workTimers SET text = ? WHERE userId = ?', [i.text, c.user.id]).changes > 0),
  stopTimer: firm('kanzlei:write', { discard: z.boolean().default(false) }, (c, i) => {
    if (i.discard) return (c.db.run('DELETE FROM workTimers WHERE userId = ?', [c.user.id]), { id: null })
    return { id: stop(c) }
  }),

  activities: firm('kanzlei:read', {}, (c) => (ensureActivities(c.db), c.db.all<Activity>('SELECT * FROM activities ORDER BY billable DESC, id'))),
  saveActivity: firm('kanzlei:write', { id: zId.optional(), code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,12}$/, 'zwei bis zwölf Buchstaben oder Ziffern'), name: z.string().trim().min(2).max(60), billable: z.boolean(), active: z.boolean() }, (c, { id, ...i }) => {
    mustLeadFirm(c)
    const old = id ? c.db.one<Activity>('SELECT * FROM activities WHERE id = ?', [id]) : null
    if (c.db.value('SELECT id FROM activities WHERE code = ? AND id IS NOT ?', [i.code, id ?? null])) throw new AppError('Dieses Kürzel gibt es schon.', 'code')
    if (old && old.code !== i.code && c.db.value('SELECT id FROM workTimes WHERE activity = ? LIMIT 1', [old.code])) throw new AppError('Mit diesem Kürzel sind schon Zeiten erfasst.', 'code')
    if (old) c.db.update('activities', old.id, i)
    else c.db.insert('activities', i)
    c.audit('save', 'activity', i.code, i)
    return true
  }),

  times: firm('kanzlei:read', { from: zDate, to: zDate, userId: zId.optional() }, (c, i) => {
    const rows = c.db.all<TimeView & { cost?: number }>(`${view} WHERE w.userId = $userId AND w.date >= $from AND w.date <= $to ORDER BY w.date, w.startAt IS NULL, w.startAt, w.id`, { userId: whose(c, i.userId), from: i.from, to: i.to })
    for (const row of rows) delete row.cost
    return rows as TimeView[]
  }),
  saveTime: firm('kanzlei:write', { id: zId.optional(), userId: zId.optional(), ...zTime }, (c, { id, userId, ...i }) => {
    if (i.date > today()) throw new AppError('Zeiten lassen sich nicht im Voraus erfassen.', 'date')
    checkTime(c, i)
    if (!id) return { id: addTime(c.db, whose(c, userId), i) }
    const row = ownTime(c, id)
    c.db.update('workTimes', id, { ...i, billable: i.clientId !== null && i.billable, rate: row.engagementId === (i.engagementId ?? null) ? row.rate : rateFor(c.db, i.engagementId, profileOf(c.db, row.userId)) })
    return { id }
  }),
  removeTime: firm('kanzlei:write', { id: zId }, (c, i) => {
    c.audit('delete', 'time', i.id, ownTime(c, i.id))
    return c.db.remove('workTimes', i.id) > 0
  }),
  /** Repeats the lines of the week before, without the minutes: what one usually works on. */
  usual: firm('kanzlei:read', {}, (c) =>
    c.db.all<{ clientId: number | null; engagementId: number | null; activity: string; clientName: string | null; activityName: string; engagement: string | null; n: number }>(
      `SELECT w.clientId, w.engagementId, w.activity, c.name AS clientName, a.name AS activityName, e.title AS engagement, COUNT(*) AS n FROM workTimes w LEFT JOIN clients c ON c.id = w.clientId LEFT JOIN activities a ON a.code = w.activity
       LEFT JOIN engagements e ON e.id = w.engagementId WHERE w.userId = ? AND w.date >= ? GROUP BY w.clientId, w.engagementId, w.activity ORDER BY n DESC, MAX(w.date) DESC LIMIT 8`,
      [c.user.id, addDays(today(), -30)],
    ),
  ),

  profiles: firm('kanzlei:read', {}, (c) => {
    return c.db
      .all<{ id: number; name: string; initials: string | null }>(`SELECT id, name, initials FROM users WHERE kind = 'staff' AND active = 1 AND ${atSite(c.user)} ORDER BY name`)
      .map((u) => {
        const { costRate, ...profile } = profileOf(c.db, u.id)
        return { ...u, ...profile, costRate: leads(c.db, c.user, u.id) ? costRate : null }
      })
  }),
  saveProfile: firm('kanzlei:write', { userId: zId, week: z.array(z.number().int().min(0).max(1440)).length(7), hourlyRate: zCents.nonnegative(), costRate: zCents.nonnegative(), target: z.number().int().min(0).max(100), vacationDays: z.number().int().min(0).max(100) }, (c, i) => {
    mustLead(c, i.userId)
    mustBeStaff(c, i.userId)
    c.db.run(
      'INSERT INTO staffProfiles (userId, week, hourlyRate, costRate, target, vacationDays) VALUES ($userId, $week, $hourlyRate, $costRate, $target, $vacationDays) ON CONFLICT(userId) DO UPDATE SET week = $week, hourlyRate = $hourlyRate, costRate = $costRate, target = $target, vacationDays = $vacationDays',
      { ...i, week: JSON.stringify(i.week) },
    )
    c.audit('save', 'staffProfile', i.userId, i)
    return true
  }),

  absences: firm('kanzlei:read', { from: zDate, to: zDate }, (c, i) => {
    return c.db
      .all<{ id: number; userId: number; name: string; kind: keyof typeof absenceKinds; start: string; end: string; half: number; note: string | null }>(
        `SELECT a.*, u.name FROM staffAbsences a JOIN users u ON u.id = a.userId WHERE a."end" >= ? AND a.start <= ? AND ${atSite(c.user, 'u')} ORDER BY a.start, u.name`, [i.from, i.to])
      // Why a colleague is away is nobody's business.
      .map((a) => (a.userId === c.user.id || leads(c.db, c.user, a.userId) ? a : { ...a, kind: 'other' as const, note: null }))
  }),
  /** Public holidays at the seat of the firm. */
  holidays: firm('kanzlei:read', { year: z.number().int().min(2000).max(2100) }, (c, i) => holidays(i.year, placeOf(c.db, null))),
  saveAbsence: firm('kanzlei:write', { id: zId.optional(), userId: zId, kind: z.enum(Object.keys(absenceKinds) as [keyof typeof absenceKinds]), start: zDate, end: zDate, half: z.boolean().default(false), note: z.string().trim().max(200).nullable().optional() }, (c, { id, ...i }) => {
    whose(c, i.userId)
    mustBeStaff(c, i.userId)
    if (i.end < i.start) throw new AppError('Das Ende liegt vor dem Anfang.', 'end')
    if (i.half && i.end !== i.start) throw new AppError('Halbe Tage bitte einzeln eintragen.', 'half')
    if (c.db.value('SELECT id FROM staffAbsences WHERE userId = $userId AND start <= $end AND "end" >= $start AND id IS NOT $id', { ...i, id: id ?? null })) throw new AppError('In diesem Zeitraum ist schon eine Abwesenheit eingetragen.', 'start')
    if (id && !c.db.value('SELECT id FROM staffAbsences WHERE id = ? AND userId = ?', [id, i.userId])) throw new AppError('Diese Abwesenheit gibt es nicht.', undefined, 404)
    if (id) c.db.update('staffAbsences', id, i)
    else c.db.insert('staffAbsences', { ...i, createdAt: new Date().toISOString(), createdBy: c.user.id })
    return true
  }),
  removeAbsence: firm('kanzlei:write', { id: zId }, (c, i) => {
    const row = c.db.one<{ userId: number }>('SELECT * FROM staffAbsences WHERE id = ?', [i.id])
    if (!row) return false
    whose(c, row.userId)
    c.audit('delete', 'absence', i.id, row)
    return c.db.remove('staffAbsences', i.id) > 0
  }),

  /** Days of leave in a year, taken and planned; half days count half. */
  vacation: firm('kanzlei:read', { year: z.number().int() }, (c, i) => {
    const place = placeOf(c.db, null)
    const [from, to] = [`${i.year}-01-01`, `${i.year}-12-31`]
    return c.db.all<{ id: number; name: string }>(`SELECT id, name FROM users WHERE kind = 'staff' AND active = 1 AND ${atSite(c.user)} ORDER BY name`).flatMap((u) => {
      if (u.id !== c.user.id && !leads(c.db, c.user, u.id)) return []
      const { week, vacationDays } = profileOf(c.db, u.id)
      let days = 0
      for (const a of c.db.all<Absence>(`SELECT start, "end", half FROM staffAbsences WHERE userId = ? AND kind = 'vacation' AND "end" >= ? AND start <= ?`, [u.id, from, to]))
        for (let d = a.start < from ? from : a.start; d <= a.end && d <= to; d = addDays(d, 1)) if ((week[weekday(d) - 1] ?? 0) > 0 && isWorkday(d, place)) days += a.half ? 0.5 : 1
      return [{ ...u, days, entitled: vacationDays }]
    })
  }),

  /** Target, recorded and billable minutes of one person in a span. */
  balance: firm('kanzlei:read', { from: zDate, to: zDate, userId: zId.optional() }, (c, i) => {
    const userId = whose(c, i.userId)
    const place = placeOf(c.db, null)
    const profile = profileOf(c.db, userId)
    const absences = c.db.all<Absence>('SELECT start, "end", half FROM staffAbsences WHERE userId = ?', [userId])
    const rows = c.db.all<{ minutes: number; billable: number }>('SELECT minutes, billable FROM workTimes WHERE userId = ? AND date >= ? AND date <= ?', [userId, i.from, i.to])
    const { plan, absent } = workMinutes(i.from, i.to, profile.week, (d) => !isWorkday(d, place), absences)
    return { target: plan - absent, recorded: sum(rows.map((r) => r.minutes)), billable: sum(rows.filter((r) => r.billable).map((r) => r.minutes)), week: profile.week }
  }),
}
