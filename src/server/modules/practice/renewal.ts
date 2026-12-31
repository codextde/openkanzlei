import { z } from 'zod'
import { formatDate, monthNames, today, year as yearOf } from '../../../core/dates.ts'
import { visibleClients, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { Failures } from '../../jobs.ts'
import { firm, zId } from '../../module.ts'
import { notify } from '../portal/service.ts'
import { getSetting, setSetting } from '../system/settings.ts'
import { addEngagement, type EngagementRow, engagementSql, type EngagementView } from './engagements.ts'
import { type EngagementKind, monthlyKinds } from './kinds.ts'
import { startTypeProcedure } from './orderTypes.ts'
import { inSight, mustLeadFirm, rowOf, seen } from './rights.ts'

const nextTitle = (e: Pick<EngagementRow, 'title' | 'year'>, to: number) => (e.title.includes(String(e.year)) ? e.title.replace(String(e.year), String(to)) : e.title)
const yearly: EngagementKind[] = ['bookkeeping', 'payroll', 'accounts', 'returns']

/** The order of the new year, if somebody or the renewal already made it. Bookkeeping, payroll, accounts and returns exist once a year. */
export function successor(db: Db, e: Pick<EngagementRow, 'id' | 'clientId' | 'kind' | 'title' | 'year' | 'parentId' | 'orderTypeId'>, to: number): number | null {
  const once = yearly.includes(e.kind) && !e.parentId && !e.orderTypeId
  return db.value<number>(
    `SELECT id FROM engagements WHERE year = $to AND clientId = $clientId AND (renewedFrom = $id OR (kind = $kind AND title = $title) OR ($once AND kind = $kind AND parentId IS NULL AND orderTypeId IS NULL)) LIMIT 1`,
    { to, clientId: e.clientId, id: e.id, kind: e.kind, title: nextTitle(e, to), once })
}

/** Takes one order into another year; a sub-order follows its parent, so parents go first. */
export function renewEngagement(db: Db, e: EngagementRow, to: number, o: { raise?: number; userId: number | null }): number | null {
  if (successor(db, e, to)) return null
  const spent = db.value<number>('SELECT SUM(minutes) FROM workTimes WHERE engagementId = ?', [e.id])
  const raised = (cents: number | null) => (cents === null ? null : Math.round((cents * (1 + (o.raise ?? 0) / 100)) / 100) * 100)
  const move = (date: string | null) => (date ? `${Number(date.slice(0, 4)) + to - e.year}${date.slice(4).replace('-02-29', '-02-28')}` : undefined)
  // Dates somebody set by hand move with the year; the usual ones come from the kind of work.
  const dates = e.orderTypeId ? { start: move(e.start), due: move(e.due) } : {}
  const parent = e.parentId ? db.one<EngagementRow>('SELECT * FROM engagements WHERE id = ?', [e.parentId]) : null
  const id = addEngagement(db, {
    clientId: e.clientId, year: to, kind: e.kind, title: nextTitle(e, to), userId: e.userId, budgetMinutes: e.budgetMinutes || Math.ceil((spent ?? 0) / 30) * 30, billing: e.billing, fee: raised(e.fee), hourlyRate: raised(e.hourlyRate), services: e.services, note: e.note,
    orderTypeId: e.orderTypeId, renews: e.renews, renewedFrom: e.id, parentId: parent && successor(db, parent, to), createdBy: o.userId, ...dates,
  })
  // Monthly tasks run on by themselves; everything else starts its procedure anew.
  if (!monthlyKinds.includes(e.kind)) startTypeProcedure(db, db.one<EngagementRow>('SELECT * FROM engagements WHERE id = ?', [id])!, o.userId)
  return id
}

export interface RenewalSettings {
  /** Month of the year before in which the orders appear. */
  month: number
}
export const renewalSettings = (db: Db): RenewalSettings => ({ month: 12, ...getSetting<Partial<RenewalSettings>>(db, 'practice.renewal', {}) })

/** Every order marked for it gets its successor; what somebody deleted stays deleted, because deleting ends the mark. */
export function renewDue(db: Db, now = today()): number {
  const to = Number(now.slice(5, 7)) >= renewalSettings(db).month ? yearOf(now) + 1 : yearOf(now)
  const rows = db.all<EngagementRow>(
    `SELECT e.* FROM engagements e JOIN clients c ON c.id = e.clientId WHERE e.renews = 1 AND e.year = $from AND c.archived = 0 AND (c."until" IS NULL OR c."until" >= $start) ORDER BY e.parentId IS NOT NULL, e.id`, { from: to - 1, start: `${to}-01-01` })
  const failed = new Failures('Aufträge für das neue Jahr')
  const created = rows.flatMap((e) => {
    try {
      return db.tx(() => renewEngagement(db, e, to, { userId: null })) ?? []
    } catch (error) {
      failed.add(e.clientId, error)
      return []
    }
  })
  if (created.length === 0) return (failed.report(db), 0)
  writeAudit(db, null, null, 'renew', 'engagement', null, { to, created: created.length })
  const title = created.length === 1 ? `Ein Auftrag für ${to} ist übernommen` : `${created.length} Aufträge für ${to} sind übernommen`
  for (const { userId } of db.all<{ userId: number }>("SELECT id AS userId FROM users WHERE kind = 'staff' AND active = 1 AND role IN ('admin','partner')")) notify(db, { userId, title, href: '/auftraege' })
  failed.report(db)
  return created.length
}

export const renewalApi = {
  /** What "take over into the next year" would create. */
  renewal: firm('kanzlei:read', { from: z.number().int(), to: z.number().int() }, (c, i) =>
    c.db
      .all<EngagementView>(`${engagementSql} WHERE ${inSight('e.clientId')} AND e.year = $from AND c.archived = 0 AND e.kind <> 'other' ORDER BY c.number, e.parentId IS NOT NULL, e.kind`, { seen: seen(c), from: i.from })
      .map((e) => ({ ...e, exists: successor(c.db, e, i.to) !== null })),
  ),
  renew: firm('kanzlei:write', { ids: z.array(zId).min(1).max(5000), to: z.number().int().min(2000).max(2100), raise: z.number().min(-50).max(100).default(0) }, (c, i) => {
    const rows = i.ids.map((id) => rowOf<EngagementRow>(c, 'engagements', id, 'Diesen Auftrag')).sort((a, b) => Number(a.parentId !== null) - Number(b.parentId !== null))
    const created = rows.filter((e) => renewEngagement(c.db, e, i.to, { raise: i.raise, userId: c.user.id }) !== null).length
    c.audit('renew', 'engagement', null, { to: i.to, created, raise: i.raise })
    return { created }
  }),
  setRenews: firm('kanzlei:write', { ids: z.array(zId).min(1).max(5000), renews: z.boolean() }, (c, i) => {
    for (const id of i.ids) c.db.update('engagements', rowOf<EngagementRow>(c, 'engagements', id, 'Diesen Auftrag').id, { renews: i.renews })
    c.audit('renews', 'engagement', null, i)
    return true
  }),
  renewalPlan: firm('kanzlei:read', {}, (c) => {
    const visible = new Set(visibleClients(c.db, c.user, 'kanzlei:read'))
    const { month } = renewalSettings(c.db)
    const now = today()
    const next = Number(now.slice(5, 7)) >= month ? yearOf(now) + 1 : yearOf(now)
    return { month, label: `${monthNames[month - 1]}`, next: formatDate(`${next}-${String(month).padStart(2, '0')}-01`), marked: c.db.all<{ clientId: number }>('SELECT clientId FROM engagements WHERE renews = 1 AND year = ?', [next]).filter((r) => visible.has(r.clientId)).length }
  }),
  saveRenewal: firm('kanzlei:write', { month: z.number().int().min(1).max(12) }, (c, i) => {
    mustLeadFirm(c)
    setSetting(c.db, 'practice.renewal', i)
    c.audit('save', 'renewal', null, i)
    return true
  }),
}
