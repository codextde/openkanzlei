import { z } from 'zod'
import { addDays, today, weekday } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import type { Absence } from '../../../core/practice/schedule.ts'
import { isWorkday } from '../../../core/tax/deadlines.ts'
import { atSite, leads } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Ctx, firm, zDate, zId } from '../../module.ts'
import { type EngagementKind, engagementKinds, qualificationKinds, trainingKinds } from './kinds.ts'
import { placeOf } from './place.ts'
import { mustBeStaff, mustLead } from './rights.ts'
import { finishDeadline, setDeadline } from './service.ts'
import { profileOf } from './times.ts'

export const staffSchema = `
  CREATE TABLE staffQualifications (id INTEGER PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL, title TEXT NOT NULL, since TEXT, validUntil TEXT, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE TABLE staffTrainings (id INTEGER PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id), date TEXT NOT NULL, minutes INTEGER NOT NULL CHECK (minutes > 0), kind TEXT NOT NULL, title TEXT NOT NULL, provider TEXT, aml INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX staffTrainingsByUser ON staffTrainings(userId, date);
  CREATE TABLE staffPlaces (userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL, place TEXT NOT NULL CHECK (place IN ('office','home')), PRIMARY KEY (userId, date));
  CREATE TABLE staffPlans (userId INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, homeDays TEXT NOT NULL DEFAULT '[]', skills TEXT NOT NULL DEFAULT '[]', trainingHours INTEGER NOT NULL DEFAULT 0);`

export interface StaffPlan {
  /** Usual days at home, Monday is 1. */
  homeDays: number[]
  /** Kinds of work somebody can take over; empty means nobody has said. */
  skills: EngagementKind[]
  /** Hours of training a year the firm wants. */
  trainingHours: number
}
export function staffPlan(db: Db, userId: number): StaffPlan {
  const row = db.one<{ homeDays: string; skills: string; trainingHours: number }>('SELECT * FROM staffPlans WHERE userId = ?', [userId])
  return { homeDays: json(row?.homeDays ?? null, []), skills: json(row?.skills ?? null, []), trainingHours: row?.trainingHours ?? 0 }
}

export type Whereabouts = 'office' | 'home' | 'away' | 'free'
/** Where somebody works on each day of a span: absences first, then the day's own entry, then the usual week. */
export function whereabouts(db: Db, userId: number, from: string, to: string): Map<string, Whereabouts> {
  const { week } = profileOf(db, userId)
  const { homeDays } = staffPlan(db, userId)
  const place = placeOf(db, null)
  const away = db.all<Absence>('SELECT start, "end", half FROM staffAbsences WHERE userId = ? AND "end" >= ? AND start <= ?', [userId, from, to])
  const own = new Map(db.all<{ date: string; place: 'office' | 'home' }>('SELECT date, place FROM staffPlaces WHERE userId = ? AND date >= ? AND date <= ?', [userId, from, to]).map((r) => [r.date, r.place]))
  const days = new Map<string, Whereabouts>()
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const absent = away.find((a) => a.start <= d && a.end >= d)
    if (absent && !absent.half) days.set(d, 'away')
    else if (own.has(d)) days.set(d, own.get(d)!)
    else if (!(week[weekday(d) - 1] ?? 0) || !isWorkday(d, place)) days.set(d, 'free')
    else days.set(d, homeDays.includes(weekday(d)) ? 'home' : 'office')
  }
  return days
}

const selfOrLead = (c: Ctx, userId: number) => (userId === c.user.id ? undefined : mustLead(c, userId))
const text = (max: number) => z.string().trim().max(max).nullable().optional()
export interface TrainingRow {
  id: number
  userId: number
  date: string
  minutes: number
  kind: keyof typeof trainingKinds
  title: string
  provider: string | null
  aml: number
}
export interface QualificationRow {
  id: number
  userId: number
  kind: keyof typeof qualificationKinds
  title: string
  since: string | null
  validUntil: string | null
  note: string | null
}

export const staffApi = {
  /** Colleagues see who can do what; records and hours are for the person and the management. */
  team: firm('kanzlei:read', { year: z.number().int().min(2000).max(2100) }, (c, i) => {
    const now = today()
    return c.db.all<{ id: number; name: string }>(`SELECT id, name FROM users WHERE kind = 'staff' AND active = 1 AND ${atSite(c.user)} ORDER BY name`).map((u) => {
      const full = u.id === c.user.id || leads(c.db, c.user, u.id)
      const trainings = full ? c.db.all<TrainingRow>('SELECT * FROM staffTrainings WHERE userId = ? AND substr(date, 1, 4) = ? ORDER BY date DESC', [u.id, String(i.year)]) : []
      const until = `${i.year}-12-31` < now ? `${i.year}-12-31` : now
      return {
        ...u, full, ...staffPlan(c.db, u.id),
        qualifications: c.db.all<QualificationRow>('SELECT * FROM staffQualifications WHERE userId = ? ORDER BY since', [u.id]).map((q) => (full ? q : { ...q, note: null, validUntil: null })),
        trainings,
        minutes: sum(trainings.filter((t) => t.date <= now).map((t) => t.minutes)), planned: sum(trainings.filter((t) => t.date > now).map((t) => t.minutes)),
        home: full && `${i.year}-01-01` <= now ? [...whereabouts(c.db, u.id, `${i.year}-01-01`, until).values()].filter((p) => p === 'home').length : 0,
      }
    })
  }),
  saveStaffPlan: firm('kanzlei:write', { userId: zId, homeDays: z.array(z.number().int().min(1).max(7)).max(7), skills: z.array(z.enum(Object.keys(engagementKinds) as [EngagementKind])), trainingHours: z.number().int().min(0).max(400) }, (c, i) => {
    mustLead(c, i.userId)
    c.db.run('INSERT OR REPLACE INTO staffPlans (userId, homeDays, skills, trainingHours) VALUES (?, ?, ?, ?)', [i.userId, JSON.stringify([...new Set(i.homeDays)].sort()), JSON.stringify([...new Set(i.skills)]), i.trainingHours])
    c.audit('save', 'staffPlan', i.userId, i)
    return true
  }),

  saveQualification: firm('kanzlei:write', { id: zId.optional(), userId: zId, kind: z.enum(Object.keys(qualificationKinds) as [keyof typeof qualificationKinds]), title: z.string().trim().min(2, 'Bitte benennen').max(160), since: zDate.nullable().optional(), validUntil: zDate.nullable().optional(), note: text(400) }, (c, { id, ...i }) => {
    selfOrLead(c, i.userId)
    mustBeStaff(c, i.userId)
    if (i.since && i.validUntil && i.validUntil <= i.since) throw new AppError('Das Ende liegt vor dem Beginn.', 'validUntil')
    if (id) {
      if (c.db.value<number>('SELECT userId FROM staffQualifications WHERE id = ?', [id]) !== i.userId) throw new AppError('Diese Qualifikation gibt es nicht.', undefined, 404)
      c.db.update('staffQualifications', id, i)
    } else id = c.db.insert('staffQualifications', { ...i, createdAt: new Date().toISOString(), createdBy: c.user.id })
    if (i.validUntil) setDeadline(c.db, { clientId: null, kind: 'other', title: `${i.title} läuft ab`, due: i.validUntil, ref: `qualification:${id}`, userId: i.userId })
    else finishDeadline(c.db, `qualification:${id}`, c.user.id)
    c.audit('save', 'qualification', id, i)
    return { id }
  }),
  removeQualification: firm('kanzlei:write', { id: zId }, (c, i) => {
    const row = c.db.one<QualificationRow>('SELECT * FROM staffQualifications WHERE id = ?', [i.id])
    if (!row) return false
    selfOrLead(c, row.userId)
    finishDeadline(c.db, `qualification:${i.id}`, c.user.id)
    c.audit('delete', 'qualification', i.id, row)
    return c.db.remove('staffQualifications', i.id) > 0
  }),

  /** One course for several people at once; days to come count in the capacity. */
  saveTraining: firm('kanzlei:write', { id: zId.optional(), userIds: z.array(zId).min(1, 'Wer hat teilgenommen?').max(200), date: zDate, minutes: z.number().int().min(5, 'Dauer fehlt').max(6000), kind: z.enum(Object.keys(trainingKinds) as [keyof typeof trainingKinds]), title: z.string().trim().min(3, 'Thema fehlt').max(200), provider: text(120), aml: z.boolean() }, (c, { id, userIds, ...i }) => {
    for (const userId of userIds) (selfOrLead(c, userId), mustBeStaff(c, userId))
    if (id) {
      const row = c.db.one<TrainingRow>('SELECT * FROM staffTrainings WHERE id = ?', [id])
      if (!row || !userIds.includes(row.userId)) throw new AppError('Diese Fortbildung gibt es nicht.', undefined, 404)
      c.db.update('staffTrainings', id, i)
      c.audit('update', 'training', id, { before: row, after: i })
    } else for (const userId of new Set(userIds)) c.audit('create', 'training', c.db.insert('staffTrainings', { ...i, userId, createdAt: new Date().toISOString(), createdBy: c.user.id }), i)
    return true
  }),
  removeTraining: firm('kanzlei:write', { id: zId }, (c, i) => {
    const row = c.db.one<TrainingRow>('SELECT * FROM staffTrainings WHERE id = ?', [i.id])
    if (!row) return false
    selfOrLead(c, row.userId)
    c.audit('delete', 'training', i.id, row)
    return c.db.remove('staffTrainings', i.id) > 0
  }),

  places: firm('kanzlei:read', { from: zDate, to: zDate }, (c, i) => {
    if (i.to < i.from || i.to > addDays(i.from, 62)) throw new AppError('Bitte höchstens zwei Monate wählen.', 'to')
    return c.db.all<{ id: number; name: string }>(`SELECT id, name FROM users WHERE kind = 'staff' AND active = 1 AND ${atSite(c.user)} ORDER BY name`).map((u) => ({ ...u, mine: u.id === c.user.id || leads(c.db, c.user, u.id), days: [...whereabouts(c.db, u.id, i.from, i.to)].map(([date, place]) => ({ date, place })) }))
  }),
  setPlace: firm('kanzlei:write', { userId: zId, date: zDate, place: z.enum(['office', 'home']).nullable() }, (c, i) => {
    selfOrLead(c, i.userId)
    c.db.run('DELETE FROM staffPlaces WHERE userId = ? AND date = ?', [i.userId, i.date])
    if (i.place) c.db.insert('staffPlaces', i)
    return true
  }),
}
