import { z } from 'zod'
import { addDays, formatDate, today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, firm, zDate, zId } from '../../module.ts'
import { placeOf } from './place.ts'
import { inSight, mustBeStaff, mustSee, rowOf, seen } from './rights.ts'
import { workOf } from './standIn.ts'
import { insteadOf } from '../system/service.ts'
import { addDeadline, type DeadlineKind, deadlineKinds, type DeadlineRow, logDeadline, noticeFor } from './service.ts'

const zKind = z.enum(Object.keys(deadlineKinds) as [DeadlineKind])
const zReason = z.string().trim().min(3, 'Bitte einen Grund nennen').max(300)

export interface DeadlineView extends DeadlineRow {
  clientName: string | null
  clientNumber: number | null
  userName: string | null
  doneName: string | null
  checkName: string | null
  /** Incoming letter it came from. */
  postId: number | null
}

export const deadlineSql = `SELECT d.*, c.name AS clientName, c.number AS clientNumber, u.name AS userName, f.name AS doneName, s.name AS checkName, (SELECT id FROM postItems WHERE deadlineId = d.id LIMIT 1) AS postId
  FROM deadlines d LEFT JOIN clients c ON c.id = d.clientId LEFT JOIN users u ON u.id = d.userId LEFT JOIN users f ON f.id = d.doneBy LEFT JOIN users s ON s.id = d.checkedBy`

const load = (c: Ctx, id: number) => rowOf<DeadlineRow>(c, 'deadlines', id, 'Diese Frist')

/** Alone in the firm nobody else can look: then the second look needs a reason instead of a second person. */
const otherStaff = (db: Db, userId: number) => (db.value<number>("SELECT COUNT(*) FROM users WHERE kind = 'staff' AND active = 1 AND id <> ?", [userId]) ?? 0) > 0

function change(c: Ctx, row: DeadlineRow, action: string, reason: string | null, values: Record<string, string | number | boolean | null | undefined>, data?: unknown) {
  c.db.update('deadlines', row.id, values)
  const standIn = insteadOf(c.db, c.user.id, row.userId)
  logDeadline(c.db, row.id, action, c.user.id, reason, standIn ? { ...(data as object), standIn } : data)
}

const requested = (row: DeadlineRow) => {
  if (row.extensionState !== 'requested') throw new AppError('Für diese Frist ist keine Verlängerung beantragt.')
}
export function grantExtension(c: Ctx, row: DeadlineRow, day?: string, reason?: string): void {
  requested(row)
  const until = day ?? row.extensionUntil!
  if (until <= row.due) throw new AppError(`Die neue Frist muss nach dem ${formatDate(row.due)} liegen.`, 'until')
  change(c, row, 'extensionGranted', reason || 'Fristverlängerung bewilligt', { extensionState: 'granted', extensionUntil: until, due: until, notice: noticeFor(row.kind, until, placeOf(c.db, row.clientId)) }, { from: row.due, to: until })
}
export function rejectExtension(c: Ctx, row: DeadlineRow, reason?: string): void {
  requested(row)
  change(c, row, 'extensionRejected', reason || null, { extensionState: 'rejected' })
}

export const deadlineApi = {
  deadlines: firm(
    'kanzlei:read',
    { from: zDate.optional(), to: zDate.optional(), clientId: zId.optional(), userId: zId.optional(), kind: zKind.optional(), state: z.enum(['open', 'done', 'void', 'all']).default('open') },
    (c, i) =>
      c.db.all<DeadlineView>(
        `${deadlineSql} WHERE ${inSight('d.clientId', 'd.userId, d.createdBy')} AND ($from IS NULL OR d.due >= $from) AND ($to IS NULL OR d.due <= $to) AND ($clientId IS NULL OR d.clientId = $clientId) AND ($userId IS NULL OR d.userId IN (SELECT value FROM json_each($userId)))
         AND ($kind IS NULL OR d.kind = $kind) AND ($state = 'all' OR ($state = 'open' AND d.status IN ('open','check')) OR d.status = $state) ORDER BY d.due, c.number, d.id LIMIT 5000`,
        { seen: seen(c), from: i.from, to: i.to, clientId: i.clientId, userId: workOf(c, i.userId), kind: i.kind, state: i.state },
      ),
  ),
  deadline: firm('kanzlei:read', { id: zId }, (c, i) => {
    rowOf(c, 'deadlines', i.id, 'Diese Frist', 'read')
    return {
      row: c.db.one<DeadlineView>(`${deadlineSql} WHERE d.id = ?`, [i.id])!,
      log: c.db.all<{ id: number; at: string; action: string; reason: string | null; data: string | null; name: string | null }>('SELECT l.id, l.at, l.action, l.reason, l.data, u.name FROM deadlineLog l LEFT JOIN users u ON u.id = l.userId WHERE deadlineId = ? ORDER BY l.id', [i.id]),
      alone: !otherStaff(c.db, c.user.id),
    }
  }),
  /** Counters for the overview and the head of the book. */
  deadlineCounts: firm('kanzlei:read', { userId: zId.optional() }, (c, i) => {
    const now = today()
    return c.db.one<{ overdue: number; today: number; notice: number; week: number; check: number }>(
      `SELECT COALESCE(SUM(status = 'open' AND due < $now), 0) AS overdue, COALESCE(SUM(status = 'open' AND due = $now), 0) AS today, COALESCE(SUM(status = 'open' AND notice <= $now AND due > $now), 0) AS notice,
         COALESCE(SUM(status = 'open' AND due > $now AND due <= $week), 0) AS week, COALESCE(SUM(status = 'check'), 0) AS "check" FROM deadlines WHERE ${inSight('clientId', 'userId, createdBy')} AND ($userId IS NULL OR userId IN (SELECT value FROM json_each($userId)))`,
      { seen: seen(c), now, week: addDays(now, 7), userId: workOf(c, i.userId) },
    )!
  }),

  saveDeadline: firm(
    'kanzlei:write',
    { id: zId.optional(), clientId: zId.nullable(), kind: zKind, title: z.string().trim().min(2, 'Bitte benennen').max(160), received: zDate.nullable().optional(), due: zDate, notice: zDate.optional(), strict: z.boolean(), userId: zId.nullable(), note: z.string().max(4000).nullable().optional(), reason: z.string().trim().max(300).optional() },
    (c, i) => {
      mustSee(c, i.clientId)
      mustBeStaff(c, i.userId)
      const notice = i.notice ?? noticeFor(i.kind, i.due, placeOf(c.db, i.clientId))
      if (notice > i.due) throw new AppError('Die Vorfrist liegt nach der Frist.', 'notice')
      if (!i.id) return { id: addDeadline(c.db, { ...i, notice, ref: '', source: 'manual', createdBy: c.user.id }) }
      const row = load(c, i.id)
      if (row.status !== 'open') throw new AppError('Diese Frist ist erledigt oder gestrichen. Bitte zuerst wieder öffnen.')
      const after = { clientId: i.clientId, kind: i.kind, title: i.title, received: i.received ?? null, due: i.due, notice, strict: Number(i.strict), userId: i.userId, note: i.note ?? null }
      const changed = (Object.keys(after) as (keyof typeof after)[]).filter((k) => after[k] !== row[k])
      if (changed.length === 0) return { id: row.id }
      // A note or another clerk needs no reason, everything that touches the deadline itself does.
      if (changed.some((k) => k !== 'note' && k !== 'userId') && (i.reason?.length ?? 0) < 3) throw new AppError('Jede Änderung an einer Frist braucht einen Grund.', 'reason')
      change(c, row, row.due === i.due ? 'changed' : 'moved', i.reason || null, after, { from: row.due, to: i.due, before: Object.fromEntries(changed.map((k) => [k, row[k]])), after: Object.fromEntries(changed.map((k) => [k, after[k]])) })
      return { id: row.id }
    },
  ),
  assignDeadlines: firm('kanzlei:write', { ids: z.array(zId).min(1).max(500), userId: zId.nullable() }, (c, i) => {
    mustBeStaff(c, i.userId)
    for (const id of i.ids) {
      const row = load(c, id)
      if (row.userId !== i.userId) change(c, row, 'assigned', null, { userId: i.userId }, { userId: i.userId })
    }
    return true
  }),
  completeDeadlines: firm('kanzlei:write', { ids: z.array(zId).min(1).max(500), note: z.string().trim().max(300).optional() }, (c, i) => {
    let waiting = 0
    for (const id of i.ids) {
      const row = load(c, id)
      if (row.status !== 'open') continue
      if (row.strict) waiting++
      change(c, row, 'done', i.note || null, { status: row.strict ? 'check' : 'done', doneAt: new Date().toISOString(), doneBy: c.user.id })
    }
    return { waiting }
  }),
  /** Second look at a strict deadline, by somebody else. */
  checkDeadline: firm('kanzlei:write', { id: zId, reason: z.string().trim().max(300).optional() }, (c, i) => {
    const row = load(c, i.id)
    if (row.status !== 'check') throw new AppError('Diese Frist wartet nicht auf die zweite Prüfung.')
    if (row.doneBy === c.user.id) {
      if (otherStaff(c.db, c.user.id)) throw new AppError('Die zweite Prüfung macht eine andere Person als die, die die Frist erledigt hat.')
      if ((i.reason?.length ?? 0) < 3) throw new AppError('Sie arbeiten allein. Bitte kurz festhalten, wie Sie geprüft haben.', 'reason')
    }
    change(c, row, 'checked', i.reason || null, { status: 'done', checkedAt: new Date().toISOString(), checkedBy: c.user.id })
    return true
  }),
  reopenDeadline: firm('kanzlei:write', { id: zId, reason: zReason }, (c, i) => {
    const row = load(c, i.id)
    if (row.status === 'open') throw new AppError('Diese Frist ist offen.')
    change(c, row, 'reopened', i.reason, { status: 'open', doneAt: null, doneBy: null, checkedAt: null, checkedBy: null })
    return true
  }),
  /** Struck off, still visible in the book. */
  strikeDeadlines: firm('kanzlei:write', { ids: z.array(zId).min(1).max(500), reason: zReason }, (c, i) => {
    for (const id of i.ids) {
      const row = load(c, id)
      if (row.status !== 'void') change(c, row, 'struck', i.reason, { status: 'void' })
    }
    return true
  }),
  answerExtension: firm('kanzlei:write', { id: zId, granted: z.boolean(), until: zDate.optional(), reason: z.string().trim().max(300).optional() }, (c, i) => {
    const row = load(c, i.id)
    if (i.granted) grantExtension(c, row, i.until, i.reason)
    else rejectExtension(c, row, i.reason)
    return true
  }),
}
