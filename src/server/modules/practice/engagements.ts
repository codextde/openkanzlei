import { z } from 'zod'
import { pad } from '../../../core/dates.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, firm, zCents, zDate, zId } from '../../module.ts'
import { type Billing, billingKinds, type EngagementKind, engagementKinds, type EngagementState, engagementStates, monthlyKinds } from './kinds.ts'
import { hectaresOf } from '../../../core/practice/fee.ts'
import { autoValue, orderedOf, servicesOf } from './feeData.ts'
import { orderType, startTypeProcedure, typeDefaults, zServices } from './orderTypes.ts'
import { inSight, mustBeStaff, mustSee, rowOf, seen } from './rights.ts'
import { figures } from './values.ts'

export interface EngagementRow {
  id: number
  clientId: number
  year: number
  kind: EngagementKind
  title: string
  status: EngagementState
  userId: number | null
  /** When the order was given, if not at the start: decides which version of the StBVV counts (§ 41). */
  ordered: string | null
  start: string | null
  due: string | null
  budgetMinutes: number
  billing: Billing
  /** Agreed amount: per year when flat, per month when monthly. */
  fee: number | null
  hourlyRate: number | null
  /** JSON of PlannedService[]; empty means the usual ones for this kind. */
  services: string
  note: string | null
  /** Part of a larger order of the same client. */
  parentId: number | null
  orderTypeId: number | null
  /** Gets its successor every year without anybody asking. */
  renews: number
  renewedFrom: number | null
  createdAt: string
  createdBy: number | null
  doneAt: string | null
}
export interface EngagementView extends EngagementRow {
  clientName: string
  clientNumber: number
  userName: string | null
  minutes: number
  /** Net amount on issued invoices. */
  billed: number
  /** Cost of the hours at the staff's cost rate. */
  cost: number
  typeName: string | null
  parentTitle: string | null
}

const zKind = z.enum(Object.keys(engagementKinds) as [EngagementKind])
const zState = z.enum(Object.keys(engagementStates) as [EngagementState])

export const engagementSql = `SELECT e.*, c.name AS clientName, c.number AS clientNumber, u.name AS userName, t.name AS typeName, p.title AS parentTitle,
    (SELECT COALESCE(SUM(minutes), 0) FROM workTimes WHERE engagementId = e.id) AS minutes, (SELECT COALESCE(SUM(minutes * cost / 60), 0) FROM workTimes WHERE engagementId = e.id) AS cost,
    (SELECT COALESCE(SUM(l.amount), 0) FROM feeLines l JOIN feeInvoices i ON i.id = l.invoiceId WHERE l.engagementId = e.id AND i.status = 'issued' AND i.kind <> 'advance') AS billed
  FROM engagements e JOIN clients c ON c.id = e.clientId LEFT JOIN users u ON u.id = e.userId LEFT JOIN engagementTypes t ON t.id = e.orderTypeId LEFT JOIN engagements p ON p.id = e.parentId`

const load = (c: Ctx, id: number) => rowOf<EngagementRow>(c, 'engagements', id, 'Diesen Auftrag')

/** Usual title and span of the work for a year. */
export function engagementDefaults(kind: EngagementKind, year: number): { title: string; start: string; due: string } {
  if (monthlyKinds.includes(kind)) return { title: `${engagementKinds[kind]} ${year}`, start: `${year}-01-01`, due: `${year}-12-31` }
  if (kind === 'accounts') return { title: `Jahresabschluss ${year}`, start: `${year + 1}-03-01`, due: `${year + 1}-10-31` }
  if (kind === 'returns') return { title: `Steuererklärungen ${year}`, start: `${year + 1}-04-01`, due: `${year + 1}-12-31` }
  return { title: `${engagementKinds[kind]} ${year}`, start: `${year}-01-01`, due: `${year}-12-31` }
}

export type NewEngagement = Pick<EngagementRow, 'clientId' | 'year' | 'kind'> & Partial<Omit<EngagementRow, 'id' | 'createdAt'>>
export const addEngagement = (db: Db, e: NewEngagement): number => db.insert('engagements', { ...engagementDefaults(e.kind, e.year), ...e, createdAt: new Date().toISOString() })

/** One level below, same client: more would hide work instead of ordering it. */
function checkParent(db: Db, id: number | null, i: { clientId: number; parentId?: number | null }): void {
  if (!i.parentId) return
  const parent = db.one<EngagementRow>('SELECT * FROM engagements WHERE id = ?', [i.parentId])
  if (!parent || parent.clientId !== i.clientId || parent.id === id) throw new AppError('Der übergeordnete Auftrag passt nicht zu diesem Mandanten.', 'parentId')
  if (parent.parentId || (id && db.value('SELECT id FROM engagements WHERE parentId = ? LIMIT 1', [id]))) throw new AppError('Ein Unterauftrag kann keine eigenen Unteraufträge haben.', 'parentId')
}
function mustBeFinished(db: Db, id: number): void {
  const open = db.all<{ title: string }>("SELECT title FROM engagements WHERE parentId = ? AND status <> 'done'", [id])
  if (open.length) throw new AppError(`Zuerst ${open.length === 1 ? 'den Unterauftrag' : 'die Unteraufträge'} abschließen: ${open.map((o) => o.title).join(', ')}`)
}

export type MonthState = 'waiting' | 'working' | 'done' | 'none'
/** What the books say about a month: locked batches mean done, entries mean in work. */
function monthsFromLedger(db: Db, year: number): Map<string, MonthState> {
  const rows = db.all<{ clientId: number; month: string; open: number; locked: number }>(
    `SELECT b.clientId, substr(b.start, 1, 7) AS month, SUM(b.status = 'open') AS open, SUM(b.status = 'committed') AS locked FROM batches b
     WHERE b.start >= $from AND b.start <= $to AND b.origin NOT IN ('opening','payroll') AND EXISTS (SELECT 1 FROM entries WHERE batchId = b.id) GROUP BY b.clientId, month`,
    { from: `${year}-01-01`, to: `${year}-12-31` },
  )
  return new Map(rows.map((r) => [`${r.clientId}:${r.month}`, r.locked > 0 && r.open === 0 ? 'done' : 'working']))
}

export const engagementApi = {
  engagements: firm('kanzlei:read', { year: z.number().int().optional(), kind: zKind.optional(), userId: zId.optional(), clientId: zId.optional() }, (c, i) =>
    c.db.all<EngagementView>(
      `${engagementSql} WHERE ${inSight('e.clientId')} AND ($year IS NULL OR e.year = $year) AND ($kind IS NULL OR e.kind = $kind) AND ($userId IS NULL OR e.userId = $userId) AND ($clientId IS NULL OR e.clientId = $clientId) ORDER BY e.year DESC, c.number, e.kind`,
      { seen: seen(c), year: i.year, kind: i.kind, userId: i.userId, clientId: i.clientId },
    ),
  ),
  engagement: firm('kanzlei:read', { id: zId }, (c, i) => {
    const e = rowOf<EngagementRow>(c, 'engagements', i.id, 'Diesen Auftrag', 'read')
    const known = figures(c.db, e.clientId, e.year)
    const month = monthlyKinds.includes(e.kind) ? (e.start ?? `${e.year}-01-01`).slice(0, 7) : null
    return {
      row: c.db.one<EngagementView>(`${engagementSql} WHERE e.id = ?`, [i.id])!,
      services: servicesOf(c.db, e, getClient(c.db, e.clientId)).map((s) => ({ ...s, auto: autoValue(s.service, known, orderedOf(e), month), autoHectares: hectaresOf(s.service, known) })),
      ordered: orderedOf(e),
      children: c.db.all<EngagementView>(`${engagementSql} WHERE e.parentId = ? ORDER BY e.due, e.id`, [i.id]),
      month,
      valueYear: known.year,
      people: c.db.all<{ name: string; minutes: number }>('SELECT u.name, SUM(w.minutes) AS minutes FROM workTimes w JOIN users u ON u.id = w.userId WHERE w.engagementId = ? GROUP BY u.id ORDER BY minutes DESC', [i.id]),
      invoices: c.db.all<{ id: number; number: string | null; date: string; kind: string; amount: number }>('SELECT i.id, i.number, i.date, i.kind, SUM(l.amount) AS amount FROM feeLines l JOIN feeInvoices i ON i.id = l.invoiceId WHERE l.engagementId = ? GROUP BY i.id ORDER BY i.date', [i.id]),
    }
  }),
  saveEngagement: firm(
    'kanzlei:write',
    {
      id: zId.optional(), clientId: zId, year: z.number().int().min(2000).max(2100), kind: zKind, title: z.string().trim().min(2, 'Bitte benennen').max(120), status: zState.default('planned'), userId: zId.nullable(), ordered: zDate.nullable().optional(), start: zDate.nullable().optional(), due: zDate.nullable().optional(),
      budgetMinutes: z.number().int().min(0).max(1_000_000), billing: z.enum(Object.keys(billingKinds) as [Billing]), fee: zCents.nonnegative().nullable(), hourlyRate: zCents.nonnegative().nullable().optional(), note: z.string().max(4000).nullable().optional(),
      services: zServices, parentId: zId.nullable().optional(), orderTypeId: zId.nullable().optional(), renews: z.boolean().default(false),
    },
    (c, { id, services, ...i }) => {
      mustSee(c, i.clientId)
      mustBeStaff(c, i.userId)
      if (i.start && i.due && i.due < i.start) throw new AppError('Der Termin liegt vor dem Beginn.', 'due')
      if ((i.billing === 'flat' || i.billing === 'monthly') && !i.fee) throw new AppError('Bitte die vereinbarte Pauschale eintragen.', 'fee')
      checkParent(c.db, id ?? null, i)
      if (i.status === 'done' && id) mustBeFinished(c.db, id)
      const twin = c.db.value<number>('SELECT id FROM engagements WHERE clientId = ? AND year = ? AND kind = ? AND title = ? AND id IS NOT ?', [i.clientId, i.year, i.kind, i.title, id ?? null])
      if (twin) throw new AppError('Diesen Auftrag gibt es für das Jahr schon.', 'title')
      const row = { ...i, services: JSON.stringify(services), doneAt: i.status === 'done' ? new Date().toISOString() : null }
      if (!id) {
        const added = c.db.insert('engagements', { ...engagementDefaults(i.kind, i.year), ...row, createdAt: new Date().toISOString(), createdBy: c.user.id })
        c.audit('create', 'engagement', added, i)
        startTypeProcedure(c.db, { ...i, id: added }, c.user.id)
        return { id: added }
      }
      const before = load(c, id)
      if (before.clientId !== i.clientId && c.db.value('SELECT id FROM workTimes WHERE engagementId = ? LIMIT 1', [id])) throw new AppError('Auf dem Auftrag stehen Zeiten. Der Mandant lässt sich nicht mehr ändern.', 'clientId')
      c.db.update('engagements', id, row)
      c.audit('update', 'engagement', id, { before, after: i })
      return { id }
    },
  ),
  moveEngagements: firm('kanzlei:write', { ids: z.array(zId).min(1).max(1000), status: zState.optional(), userId: zId.nullable().optional() }, (c, i) => {
    mustBeStaff(c, i.userId)
    for (const id of i.ids) {
      const before = load(c, id)
      if (i.status === 'done') mustBeFinished(c.db, id)
      c.db.update('engagements', id, { status: i.status, userId: i.userId, ...(i.status ? { doneAt: i.status === 'done' ? new Date().toISOString() : null } : {}) })
      c.audit('update', 'engagement', id, { before: { status: before.status, userId: before.userId }, after: { status: i.status, userId: i.userId } })
    }
    return true
  }),
  removeEngagement: firm('kanzlei:write', { id: zId }, (c, i) => {
    const row = load(c, i.id)
    const used = c.db.value('SELECT id FROM workTimes WHERE engagementId = ? LIMIT 1', [i.id]) ?? c.db.value('SELECT id FROM feeLines WHERE engagementId = ? LIMIT 1', [i.id]) ?? c.db.value('SELECT id FROM feeExpenses WHERE engagementId = ? LIMIT 1', [i.id])
    if (used) throw new AppError('Auf dem Auftrag stehen Zeiten oder Rechnungen. Bitte auf „Fertig“ setzen statt löschen.')
    if (c.db.value('SELECT id FROM engagements WHERE parentId = ? LIMIT 1', [i.id])) throw new AppError('Zu diesem Auftrag gehören Unteraufträge. Bitte zuerst diese lösen oder löschen.')
    // Otherwise the renewal would bring it back tomorrow.
    if (row.renewedFrom) c.db.run('UPDATE engagements SET renews = 0 WHERE id = ?', [row.renewedFrom])
    c.db.run('UPDATE documentRequests SET engagementId = NULL WHERE engagementId = ?', [i.id])
    c.db.run('UPDATE workTimers SET engagementId = NULL WHERE engagementId = ?', [i.id])
    c.db.run('UPDATE documents SET engagementId = NULL WHERE engagementId = ?', [i.id])
    c.audit('delete', 'engagement', i.id, row)
    return c.db.remove('engagements', i.id) > 0
  }),

  /** Clients by month: who is missing at a glance. */
  monthMatrix: firm('kanzlei:read', { year: z.number().int(), kind: zKind }, (c, i) => {
    const rows = c.db.all<EngagementView>(`${engagementSql} WHERE ${inSight('e.clientId')} AND e.year = $year AND e.kind = $kind ORDER BY c.number`, { seen: seen(c), ...i })
    const set = new Map(c.db.all<{ engagementId: number; month: string; status: MonthState; note: string | null }>('SELECT m.* FROM engagementMonths m JOIN engagements e ON e.id = m.engagementId WHERE e.year = ? AND e.kind = ?', [i.year, i.kind]).map((m) => [`${m.engagementId}:${m.month}`, m]))
    const books = i.kind === 'bookkeeping' ? monthsFromLedger(c.db, i.year) : new Map<string, MonthState>()
    return rows.map((e) => ({
      ...e,
      months: Array.from({ length: 12 }, (_, m) => {
        const month = `${i.year}-${pad(m + 1)}`
        const own = set.get(`${e.id}:${month}`)
        return { month, status: own?.status ?? books.get(`${e.clientId}:${month}`) ?? null, note: own?.note ?? null, auto: !own }
      }),
    }))
  }),
  setMonth: firm('kanzlei:write', { id: zId, month: z.string().regex(/^\d{4}-\d\d$/), status: z.enum(['waiting', 'working', 'done', 'none']).nullable(), note: z.string().trim().max(200).nullable().optional() }, (c, i) => {
    load(c, i.id)
    c.db.run('DELETE FROM engagementMonths WHERE engagementId = ? AND month = ?', [i.id, i.month])
    if (i.status) c.db.insert('engagementMonths', { engagementId: i.id, month: i.month, status: i.status, note: i.note, changedAt: new Date().toISOString(), changedBy: c.user.id })
    c.audit('month', 'engagement', i.id, { month: i.month, status: i.status })
    return true
  }),

  createEngagements: firm('kanzlei:write', { year: z.number().int().min(2000).max(2100), clientIds: z.array(zId).min(1, 'Bitte Mandanten wählen').max(5000), kinds: z.array(zKind).default([]), typeIds: z.array(zId).default([]), userId: zId.nullable() }, (c, i) => {
    mustBeStaff(c, i.userId)
    if (i.kinds.length + i.typeIds.length === 0) throw new AppError('Bitte Leistungen wählen.', 'kinds')
    let created = 0
    for (const clientId of i.clientIds) {
      mustSee(c, clientId)
      for (const kind of i.kinds) {
        if (c.db.value('SELECT id FROM engagements WHERE clientId = ? AND year = ? AND kind = ?', [clientId, i.year, kind])) continue
        addEngagement(c.db, { clientId, year: i.year, kind, userId: i.userId, createdBy: c.user.id })
        created++
      }
      for (const orderTypeId of i.typeIds) {
        if (c.db.value('SELECT id FROM engagements WHERE clientId = ? AND year = ? AND orderTypeId = ?', [clientId, i.year, orderTypeId])) continue
        const row = { ...typeDefaults(orderType(c.db, orderTypeId), i.year), clientId, year: i.year, userId: i.userId, createdBy: c.user.id }
        startTypeProcedure(c.db, { ...row, id: addEngagement(c.db, row) }, c.user.id)
        created++
      }
    }
    c.audit('create', 'engagement', null, { year: i.year, kinds: i.kinds, typeIds: i.typeIds, created })
    return { created }
  }),
}
