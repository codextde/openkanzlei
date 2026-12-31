import { z } from 'zod'
import { colleague, getClient, known, visibleClients } from '../../access.ts'
import { AppError, type Client, firm, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { dueOf, ensureReturn, kindsIn, nameOf, refusal, zKind, zTaxYear } from './returns.ts'
import { isEstYear } from './est.ts'
import type { AssessmentStatus, ReturnStatus } from './states.ts'
import { logReturn, type ReturnRow } from './store.ts'

export interface BoardLine {
  clientId: number
  clientNumber: number
  clientName: string
  kind: ReturnRow['kind']
  name: string
  /** null: this return is due but nobody has started it. */
  id: number | null
  status: ReturnStatus | null
  due: string | null
  userId: number | null
  userName: string | null
  total: number | null
  payable: number | null
  /** Documents asked for and not here yet. */
  waiting: number
  approval: 'open' | 'approved' | 'rejected' | null
  assessment: { id: number; status: AssessmentStatus; objectionEnd: string } | null
}
const maximum = 2000

export const boardApi = {
  /** Every return of a year over all clients, also those that nobody has started. */
  board: firm('steuern:read', { year: zTaxYear }, (c, i) => {
    const visible = visibleClients(c.db, c.user, 'steuern:read')
    if (!visible.length) return { rows: [] as BoardLine[], staff: [] }
    const clients = c.db.all<Client>(`SELECT * FROM clients WHERE id IN (${visible.join(',')}) AND archived = 0 AND (since IS NULL OR since <= ?) AND (until IS NULL OR until >= ?) ORDER BY number`, [`${i.year + 1}-12-31`, `${i.year}-01-01`])
    type Found = ReturnRow & { userName: string | null; waiting: number; approval: BoardLine['approval']; aId: number | null; aStatus: AssessmentStatus | null; aEnd: string | null }
    const rows = Map.groupBy(
      c.db.all<Found>(
        `SELECT r.*, u.name AS userName, (SELECT COUNT(*) FROM taxItems t WHERE t.returnId = r.id AND t.state = 'asked') AS waiting,
           (SELECT status FROM approvals p WHERE p.ref = 'tax:' || r.id AND p.status <> 'withdrawn' ORDER BY p.id DESC LIMIT 1) AS approval, a.id AS aId, a.status AS aStatus, a.objectionEnd AS aEnd
         FROM taxReturns r LEFT JOIN users u ON u.id = r.userId LEFT JOIN taxAssessments a ON a.id = (SELECT id FROM taxAssessments x WHERE x.returnId = r.id ORDER BY x.date DESC, x.id DESC LIMIT 1)
         WHERE r.year = ? AND r.clientId IN (${visible.join(',')}) ORDER BY r.kind = 'other', r.kind`, [i.year]),
      (r) => r.clientId)
    const lines = readRows('Mandant', clients, (k): BoardLine[] => {
      const head = { clientId: k.id, clientNumber: k.number, clientName: k.name }
      const own = rows.get(k.id) ?? []
      const missing = kindsIn(c.db, k, i.year).filter((kind) => !own.some((r) => r.kind === kind) && (kind !== 'est' || isEstYear(i.year)))
      return [
        ...own.map((r): BoardLine => ({
          ...head, kind: r.kind, name: nameOf(r), id: r.id, status: r.status, due: dueOf(c.db, r), userId: r.userId, userName: r.userName, total: r.total, payable: r.payable, waiting: r.waiting, approval: r.status === 'client' ? r.approval : null,
          assessment: r.aId ? { id: r.aId, status: r.aStatus!, objectionEnd: r.aEnd! } : null,
        })),
        ...missing.map((kind): BoardLine => ({ ...head, kind, name: nameOf({ kind, year: i.year, title: '' }), id: null, status: null, due: dueOf(c.db, { id: 0, clientId: k.id, kind, year: i.year, due: null }), userId: null, userName: null, total: null, payable: null, waiting: 0, approval: null, assessment: null })),
      ]
    }).flat()
    return { rows: lines, staff: c.db.all<{ id: number; name: string }>(`SELECT id, name FROM users WHERE kind = 'staff' AND active = 1 AND ${known(c.user)} ORDER BY name`) }
  }),
  /** Starts the returns of several clients at once. */
  startReturns: firm('steuern:write', { year: zTaxYear, items: z.array(z.object({ clientId: zId, kind: zKind })).min(1).max(maximum) }, (c, i) => {
    for (const { clientId, kind } of i.items) {
      if (!c.can('steuern:write', clientId)) throw new AppError('Für einen der Mandanten fehlt Ihnen das Recht.', undefined, 403)
      const owner = getClient(c.db, clientId)
      if (kind === 'other' || !kindsIn(c.db, owner, i.year).includes(kind)) throw new AppError(`${owner.name}: ${kind === 'other' ? 'Diese Erklärung bitte einzeln anfangen.' : refusal(c.db, owner, kind)}`)
      ensureReturn(c.db, owner, i.year, kind, { userId: c.user.id })
    }
    c.audit('create', 'taxReturns', null, i)
    return { count: i.items.length }
  }),
  assignReturns: firm('steuern:write', { ids: z.array(zId).min(1).max(maximum), userId: zId.nullable() }, (c, i) => {
    const name = i.userId === null ? null : c.db.value<string>(`SELECT name FROM users WHERE id = ? AND kind = 'staff' AND active = 1 AND ${colleague(c.user)}`, [i.userId])
    if (i.userId !== null && !name) throw new AppError('Diese Person arbeitet nicht in der Kanzlei.', 'userId')
    for (const id of i.ids) {
      const clientId = c.db.value<number>('SELECT clientId FROM taxReturns WHERE id = ?', [id])
      if (!clientId || !c.can('steuern:write', clientId)) throw new AppError('Diese Steuererklärung gibt es nicht.', undefined, 404)
      c.db.update('taxReturns', id, { userId: i.userId })
      logReturn(c.db, id, 'assigned', c.user.id, name ?? 'Niemand')
    }
    c.audit('assign', 'taxReturns', null, i)
    return true
  }),
}
