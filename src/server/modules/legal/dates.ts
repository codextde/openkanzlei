import { z } from 'zod'
import { addDays, formatDate, isDate, today } from '../../../core/dates.ts'
import { type HearingKind, hearingKinds } from '../../../core/legal/labels.ts'
import { type ComputedPeriod, computePeriod, periodRule, type PeriodRule } from '../../../core/legal/periods.ts'
import type { State } from '../../../core/tax/est.ts'
import { visibleClients } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, zDate, zId } from '../../module.ts'
import { mustBeStaff } from '../practice/rights.ts'
import { addDeadline, deadlineFeed, setDeadline } from '../practice/service.ts'
import { desk, legalSettings, type MatterRow, openMatter, partOf } from './base.ts'

const zTime = z.string().regex(/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/, 'Datum und Uhrzeit fehlen').refine((s) => isDate(s.slice(0, 10)), 'Diesen Tag gibt es nicht.')
const zHearing = { at: zTime, kind: z.enum(Object.keys(hearingKinds) as [HearingKind, ...HearingKind[]]), place: z.string().trim().max(200).nullable(), userId: zId.nullable(), note: z.string().trim().max(2000).nullable() }

/** Periods of one event: the one chosen and the one that hangs on it (appeal and its grounds). */
export function periodsFor(rule: PeriodRule, event: string, state: State): ComputedPeriod[] {
  const linked = rule.with ? periodRule(rule.with) : undefined
  return [rule, ...(linked ? [linked] : [])].map((r) => computePeriod(r, event, state))
}
/** Into the firm's deadline book. Strict means: a second person looks before it is ticked off. */
export function bookPeriod(db: Db, matter: MatterRow, p: ComputedPeriod, userId: number | null, by: number | null): number {
  const count = p.rule.unit === 'month' ? (p.rule.count === 1 ? 'ein Monat' : `${p.rule.count} Monate`) : p.rule.count === 1 ? 'eine Woche' : `${p.rule.count} Wochen`
  const moved = p.due !== p.statutory ? `, vom ${formatDate(p.statutory)} auf den nächsten Werktag verschoben (§ 222 Abs. 2 ZPO, § 193 BGB)` : ''
  return addDeadline(db, {
    clientId: matter.clientId, kind: 'court', title: `${p.rule.label}, ${matter.number} ${matter.title}`.slice(0, 160), received: p.start, due: p.due, notice: p.notice, strict: true, ref: `legal:${matter.id}:${crypto.randomUUID()}`, source: 'module', userId, createdBy: by,
    note: `${p.rule.law}: ${count} ab ${p.rule.start} am ${formatDate(p.start)}${moved}.${p.rule.strict ? ' Notfrist, nicht verlängerbar.' : ''}`,
  })
}

/** Hearings in everybody's calendar subscription; court periods come from the deadline book. */
deadlineFeed((db, r) => {
  if (!legalSettings(db).enabled) return []
  return db
    .all<{ id: number; at: string; kind: HearingKind; place: string | null; note: string | null; number: string; title: string; clientName: string }>(
      `SELECT h.id, h.at, h.kind, h.place, h.note, m.number, m.title, c.name AS clientName FROM legalHearings h JOIN legalMatters m ON m.id = h.matterId JOIN clients c ON c.id = m.clientId
       WHERE h.state = 'planned' AND h.at >= $from AND ($all OR COALESCE(h.userId, m.userId) = $userId) AND m.clientId IN (SELECT value FROM json_each($seen)) ORDER BY h.at LIMIT 2000`,
      { from: addDays(today(), -60), all: r.all, userId: r.user.id, seen: JSON.stringify(r.clientIds) })
    .map((h) => ({ uid: `hearing-${h.id}@openkanzlei`, at: h.at, title: `${hearingKinds[h.kind]}, Akte ${h.number}${r.names ? `: ${h.clientName}, ${h.title}` : ''}`, text: r.names ? h.note : null, place: h.place }))
})

export interface CalendarEntry {
  id: string
  /** "2027-02-10" or "2027-02-10T10:30" */
  at: string
  type: 'deadline' | 'hearing'
  label: string
  strict: boolean
  done: boolean
  place: string | null
  matterId: number
  matterNumber: string
  matterTitle: string
  clientName: string
  userName: string | null
}

export const dateApi = {
  addPeriod: desk('write', { matterId: zId, rule: z.string(), event: zDate, linked: z.boolean().default(true), userId: zId.nullable() }, (c, i) => {
    const matter = openMatter(c, i.matterId)
    mustBeStaff(c, i.userId)
    const rule = periodRule(i.rule)
    if (!rule) throw new AppError('Diese Frist gibt es nicht.', 'rule')
    return c.db.tx(() => {
      const list = periodsFor(rule, i.event, matter.state).slice(0, i.linked ? 2 : 1)
      const ids = list.map((p) => bookPeriod(c.db, matter, p, i.userId, c.user.id))
      c.audit('addPeriod', 'legalMatter', matter.id, { rule: rule.key, event: i.event, due: list.map((p) => p.due) })
      return { ids }
    })
  }),
  /** Period set by the court or agreed: the day is typed in. */
  addDate: desk('write', { matterId: zId, title: z.string().trim().min(2, 'Bitte benennen').max(120), due: zDate, strict: z.boolean(), userId: zId.nullable() }, (c, i) => {
    const matter = openMatter(c, i.matterId)
    mustBeStaff(c, i.userId)
    const id = setDeadline(c.db, { clientId: matter.clientId, kind: 'court', title: `${i.title}, ${matter.number} ${matter.title}`.slice(0, 160), due: i.due, strict: i.strict, ref: `legal:${matter.id}:${crypto.randomUUID()}`, userId: i.userId })
    c.audit('addDate', 'legalMatter', matter.id, { title: i.title, due: i.due })
    return { id }
  }),

  saveHearing: desk('write', { id: zId.optional(), matterId: zId, ...zHearing, state: z.enum(['planned', 'done', 'cancelled']).default('planned'), result: z.string().trim().max(4000).nullable().default(null) }, (c, { id, ...i }) => {
    const matter = openMatter(c, i.matterId)
    mustBeStaff(c, i.userId)
    if (id) {
      if (partOf<{ matterId: number }>(c, 'legalHearings', id, 'Diesen Termin').matterId !== matter.id) throw new AppError('Dieser Termin gehört zu einer anderen Akte.')
      c.db.update('legalHearings', id, i)
    } else id = c.db.insert('legalHearings', i)
    c.audit('saveHearing', 'legalMatter', matter.id, { id, at: i.at, state: i.state })
    return { id }
  }),
  removeHearing: desk('write', { id: zId }, (c, i) => {
    const row = partOf<{ id: number; matterId: number; at: string }>(c, 'legalHearings', i.id, 'Diesen Termin')
    c.db.remove('legalHearings', row.id)
    c.audit('removeHearing', 'legalMatter', row.matterId, { at: row.at })
    return true
  }),

  /** Hearings and court periods of all matters. */
  calendar: desk('read', { from: zDate.optional(), to: zDate.optional() }, (c, i) => {
    const p = { from: i.from ?? addDays(today(), -30), to: i.to ?? addDays(today(), 400), seen: JSON.stringify(visibleClients(c.db, c.user, 'kanzlei:read')) }
    const base = "m.id AS matterId, m.number AS matterNumber, m.title AS matterTitle, c.name AS clientName, u.name AS userName"
    const hearings = c.db.all<Omit<CalendarEntry, 'type' | 'label' | 'strict' | 'done'> & { kind: HearingKind; state: string }>(`SELECT 'h' || h.id AS id, h.at, h.kind, h.state, h.place, ${base} FROM legalHearings h JOIN legalMatters m ON m.id = h.matterId JOIN clients c ON c.id = m.clientId LEFT JOIN users u ON u.id = h.userId
      WHERE h.state <> 'cancelled' AND substr(h.at, 1, 10) BETWEEN $from AND $to AND m.clientId IN (SELECT value FROM json_each($seen))`, p)
    const deadlines = c.db.all<Omit<CalendarEntry, 'type' | 'label' | 'strict' | 'done'> & { title: string; strict: number; status: string }>(`SELECT 'd' || d.id AS id, d.due AS at, d.title, d.strict, d.status, NULL AS place, ${base} FROM deadlines d JOIN legalMatters m ON d.ref LIKE 'legal:' || m.id || ':%' JOIN clients c ON c.id = m.clientId LEFT JOIN users u ON u.id = d.userId
      WHERE d.status <> 'void' AND d.due BETWEEN $from AND $to AND m.clientId IN (SELECT value FROM json_each($seen))`, p)
    return [
      ...hearings.map(({ kind, state, ...h }): CalendarEntry => ({ ...h, type: 'hearing', label: hearingKinds[kind], strict: false, done: state === 'done' })),
      ...deadlines.map(({ title, status, strict, ...d }): CalendarEntry => ({ ...d, type: 'deadline', label: title.replace(`, ${d.matterNumber} ${d.matterTitle}`, ''), strict: Boolean(strict), done: status === 'done' })),
    ].sort((a, b) => a.at.localeCompare(b.at))
  }),
}
