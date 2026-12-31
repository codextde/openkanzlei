import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import { emptyLine } from '../../../core/einvoice/sales.ts'
import { formatEuro, round, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, zCents, zDate, zId } from '../../module.ts'
import { type PaymentState, paymentStates } from './booking.ts'
import { createFrom, progressOf } from './convert.ts'
import { getDoc, getPartner, type SalesDoc, type SalesStatus, saveDraft, totalsOf } from './docs.ts'
import { finalize } from './finish.ts'
import { headFor } from './projectBill.ts'
import { getProject, type ProjectRow } from './projects.ts'
import { settingsOf } from './settings.ts'

const zInstalment = z.object({
  id: zId.optional(), /** part: a part of the work with its own price, taxed when it is done; advance: a payment ahead. */ kind: z.enum(['advance', 'part']), name: z.string().trim().min(1, 'Die Bezeichnung fehlt').max(200),
  percent: z.number().positive().max(100).nullable().default(null), amount: zCents.positive().nullable().default(null), milestone: z.boolean().default(false), due: zDate.nullable().default(null), lineId: zId.nullable().default(null),
})
export const zPlan = z.object({ price: zCents.positive('Der Festpreis fehlt'), rate: z.number().min(0).max(30).default(19), orderId: zId.nullable().default(null), instalments: z.array(zInstalment).max(60, 'Höchstens 60 Raten') })
export type PlanInput = z.infer<typeof zPlan>

interface InstalmentRow {
  id: number
  projectId: number
  kind: 'advance' | 'part'
  name: string
  percent: number | null
  amount: number | null
  milestone: number
  due: string | null
  reachedAt: string | null
  lineId: number | null
  docId: number | null
  /** What its invoice says; somebody may have changed the draft. */
  billed: number | null
}
/** `docId` only while the document counts: a cancelled invoice gives its instalment back. */
const rowsOf = (db: Db, where: string, params: number[]): InstalmentRow[] =>
  db.all(`SELECT i.id, i.projectId, i.kind, i.name, i.percent, i.amount, i.milestone, i.due, i.reachedAt, i.lineId, d.id AS docId, CASE WHEN d.grossPrices THEN d.gross ELSE d.net END AS billed FROM salesInstalments i LEFT JOIN salesDocs d ON d.id = i.docId AND d.status <> 'cancelled' WHERE ${where} ORDER BY i.projectId, i.position`, params)
function getInstalment(db: Db, clientId: number, id: number): InstalmentRow {
  const [row] = rowsOf(db, 'i.id = ? AND i.clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Rate gibt es nicht.', undefined, 404)
  return row
}
const valueOf = (row: Pick<InstalmentRow, 'amount' | 'percent'> & { billed?: number | null }, price: number): number => row.billed ?? row.amount ?? round((price * (row.percent ?? 0)) / 100)

function liveOrder(db: Db, project: ProjectRow): SalesDoc | null {
  const order = project.orderId ? getDoc(db, project.clientId, project.orderId) : null
  return order?.status === 'cancelled' ? null : order
}
/** What an order costs, or some of its positions, in the basis of its prices. */
function costOf(order: SalesDoc, lineIds?: number[]): number {
  const totals = totalsOf({ ...order, advances: [], lines: lineIds ? order.lines.filter((l) => lineIds.includes(l.id)) : order.lines })
  return order.grossPrices ? totals.gross : totals.net
}

interface BillRow {
  id: number
  number: string | null
  status: SalesStatus
}
/** The invoice that ends the project: everything of the order is on invoices, and this one is none of the instalments. */
function finalOf(db: Db, orderId: number | null): BillRow | null {
  if (!orderId || progressOf(db, orderId).some((p) => p.quantity - p.invoiced > 1e-9)) return null
  return db.one("SELECT id, number, status FROM salesDocs WHERE orderId = ? AND kind IN ('invoice','final') AND status <> 'cancelled' AND id NOT IN (SELECT docId FROM salesInstalments WHERE docId IS NOT NULL) ORDER BY id DESC LIMIT 1", [orderId])
}
const billText = (db: Db, id: number) => {
  const number = db.value<string>('SELECT number FROM salesDocs WHERE id = ?', [id])
  return number ? `auf der Rechnung ${number}` : 'auf einem Rechnungsentwurf'
}

/** Writes price and instalments. What is on an invoice, and what stands in the order, stays as it is. */
export function savePlan(db: Db, client: Client, projectId: number, plan: PlanInput | null): void {
  let project = getProject(db, client.id, projectId)
  // An order nobody has finished is only the shadow of the old plan.
  if (project.orderId && liveOrder(db, project)?.status === 'draft' && !db.value('SELECT id FROM salesDocs WHERE orderId = ?', [project.orderId])) {
    db.remove('salesDocs', project.orderId)
    project = getProject(db, client.id, projectId)
  }
  const old = rowsOf(db, 'i.projectId = ?', [projectId])
  const billed = old.filter((r) => r.docId)
  const final = finalOf(db, liveOrder(db, project)?.id ?? null)
  if (!plan) {
    const doc = billed[0]?.docId ?? final?.id
    if (doc) throw new AppError(`Der Festpreis steht schon ${billText(db, doc)}. Er lässt sich nicht mehr entfernen.`, 'plan')
    db.run('DELETE FROM salesInstalments WHERE projectId = ?', [projectId])
    db.update('salesProjects', projectId, { price: null, priceRate: null, orderId: null })
    return
  }
  let order = liveOrder(db, project)
  if (plan.orderId && plan.orderId !== order?.id) {
    if (order && (billed.length || final)) throw new AppError(`Dieses Projekt gehört zum Auftrag ${order.number}, dazu gibt es schon Rechnungen.`, 'plan')
    if (!planOrders(db, client, project.partnerId).some((o) => o.id === plan.orderId)) throw new AppError('Dieser Auftrag lässt sich hier nicht verwenden.', 'plan')
    order = getDoc(db, client.id, plan.orderId)
  } else if (order && plan.price !== costOf(order)) throw new AppError(`Der Preis steht im Auftrag ${order.number}. Zum Ändern bitte zuerst den Auftrag stornieren.`, 'plan')
  const price = order ? costOf(order) : plan.price
  const rows = plan.instalments.map((r) => {
    if (!r.milestone && !r.due) throw new AppError(`„${r.name}“ braucht ein Datum oder einen Meilenstein.`, 'plan')
    if (order && r.kind === 'part') {
      if (!order.lines.some((l) => l.id === r.lineId && l.type === 'item')) throw new AppError(`Bitte wählen, welche Position des Auftrags ${order.number} „${r.name}“ ist.`, 'plan')
      return { ...r, percent: null, amount: costOf(order, [r.lineId!]) }
    }
    if ((r.percent === null) === (r.amount === null)) throw new AppError(`„${r.name}“ braucht einen Anteil oder einen Betrag.`, 'plan')
    return { ...r, lineId: null }
  })
  const lines = rows.flatMap((r) => r.lineId ?? [])
  if (new Set(lines).size < lines.length) throw new AppError('Eine Position des Auftrags steht zweimal im Plan.', 'plan')
  const over = sum(rows.map((r) => valueOf(r, price))) - price
  if (over > 0) throw new AppError(`Die Raten sind zusammen ${formatEuro(over)} höher als der Festpreis.`, 'plan')
  for (const b of billed) {
    const now = rows.find((r) => r.id === b.id)
    if (!now || (['kind', 'name', 'percent', 'amount', 'lineId'] as const).some((key) => now[key] !== b[key])) throw new AppError(`„${b.name}“ steht schon ${billText(db, b.docId!)} und lässt sich nicht mehr ändern.`, 'plan')
  }
  db.update('salesProjects', projectId, { price, priceRate: plan.rate, orderId: order?.id ?? null })
  for (const o of old) if (!rows.some((r) => r.id === o.id)) db.remove('salesInstalments', o.id)
  rows.forEach(({ id, ...r }, position) => {
    const before = id && old.find((o) => o.id === id)
    if (id && !before) throw new AppError('Diese Rate gibt es nicht.', 'plan')
    if (before) db.update('salesInstalments', before.id, { ...r, position, reachedAt: r.milestone ? before.reachedAt : null })
    else db.insert('salesInstalments', { ...r, position, projectId, clientId: client.id })
  })
}

export interface PlanOrder {
  id: number
  number: string
  date: string
  price: number
  lines: { id: number; name: string; value: number }[]
}
/** Orders of a customer a project can hang on. */
export function planOrders(db: Db, client: Client, partnerId: number): PlanOrder[] {
  getPartner(db, client.id, partnerId)
  return db.all<{ id: number }>(
    `SELECT id FROM salesDocs d WHERE clientId = ? AND partnerId = ? AND kind = 'order' AND status IN ('final','accepted') AND currency = 'EUR' AND NOT EXISTS (SELECT 1 FROM salesProjects p WHERE p.orderId = d.id)
     AND NOT EXISTS (SELECT 1 FROM salesDocs f WHERE f.orderId = d.id AND f.kind IN ('invoice','advance','final') AND f.status <> 'cancelled') ORDER BY date DESC, id DESC`, [client.id, partnerId]).map(({ id }) => {
    const order = getDoc(db, client.id, id)
    return { id, number: order.number!, date: order.date, price: costOf(order), lines: linesOf(order) }
  })
}
const linesOf = (order: SalesDoc) => order.lines.filter((l) => l.type === 'item').map((l) => ({ id: l.id, name: l.name, value: costOf(order, [l.id]) }))

export type InstalmentState = 'later' | 'due' | 'draft' | 'included' | PaymentState['state']
export interface InstalmentView extends Omit<InstalmentRow, 'milestone' | 'docId' | 'billed'> {
  milestone: boolean
  value: number
  state: InstalmentState
  doc: { id: number; number: string | null } | null
}
export interface PlanView {
  price: number
  rate: number
  /** Prices are gross. */
  gross: boolean
  order: PlanOrder | null
  /** Sum of all instalments. */
  planned: number
  rest: number
  instalments: InstalmentView[]
  final: (BillRow & { state: InstalmentState }) | null
}
const isDue = (row: Pick<InstalmentRow, 'milestone' | 'reachedAt' | 'due'>, day: string) => (row.milestone ? Boolean(row.reachedAt && row.reachedAt <= day) : row.due! <= day)

export function planOf(db: Db, client: Client, projectId: number): PlanView | null {
  const project = getProject(db, client.id, projectId)
  if (project.price === null) return null
  const { price } = project
  const states = paymentStates(db, client.id, today())
  const stateOf = (id: number): InstalmentState => {
    const doc = getDoc(db, client.id, id)
    return doc.status === 'draft' ? 'draft' : (states({ ...doc, account: getPartner(db, client.id, doc.partnerId!).account })?.state ?? 'open')
  }
  const order = liveOrder(db, project)
  const final = finalOf(db, order?.id ?? null)
  const instalments = rowsOf(db, 'i.projectId = ?', [projectId]).map(({ docId, billed, ...r }): InstalmentView => ({
    ...r, milestone: Boolean(r.milestone), value: valueOf({ ...r, billed }, price), state: docId ? stateOf(docId) : final ? 'included' : isDue(r, today()) ? 'due' : 'later',
    doc: docId ? { id: docId, number: db.value<string>('SELECT number FROM salesDocs WHERE id = ?', [docId]) } : null,
  }))
  const planned = sum(instalments.map((i) => i.value))
  return {
    price, rate: project.priceRate ?? 19, gross: order?.grossPrices ?? settingsOf(client).grossPrices, planned, rest: price - planned, instalments,
    order: order?.number ? { id: order.id, number: order.number, date: order.date, price, lines: linesOf(order) } : null, final: final && { ...final, state: stateOf(final.id) },
  }
}

/** Open instalments of all projects that can go on an invoice by that day. */
export function dueInstalments(db: Db, clientId: number, until: string) {
  const ended = new Map<number, boolean>()
  return rowsOf(db, 'i.clientId = ?', [clientId]).filter((r) => !r.docId && isDue(r, until)).flatMap((r) => {
    const project = getProject(db, clientId, r.projectId)
    if (!ended.has(project.id)) ended.set(project.id, finalOf(db, liveOrder(db, project)?.id ?? null) !== null)
    if (ended.get(project.id)) return []
    return [{ id: r.id, projectId: project.id, project: project.name, customer: getPartner(db, clientId, project.partnerId).name, kind: r.kind, name: r.name, milestone: Boolean(r.milestone), due: r.due, reachedAt: r.reachedAt, value: valueOf(r, project.price!) }]
  })
}

/** Adds what a fixed price is worth to the list of projects, and what of it is on invoices. */
export function withPlans<P extends { id: number; price: number | null; orderId: number | null; value: number; billed: number }>(db: Db, clientId: number, projects: P[]): P[] {
  const rows = Map.groupBy(rowsOf(db, 'i.clientId = ?', [clientId]), (r) => r.projectId)
  return projects.map((p) => {
    if (p.price === null) return p
    const billed = finalOf(db, liveOrder(db, getProject(db, clientId, p.id))?.id ?? null) ? p.price : sum((rows.get(p.id) ?? []).filter((r) => r.docId).map((r) => valueOf(r, p.price!)))
    return { ...p, value: p.value + p.price, billed: p.billed + billed }
  })
}

export function reachMilestone(db: Db, clientId: number, id: number, date: string | null): void {
  const row = getInstalment(db, clientId, id)
  if (!row.milestone) throw new AppError('Diese Rate hat ein festes Datum.')
  if (row.docId) throw new AppError(`„${row.name}“ steht schon ${billText(db, row.docId)}.`)
  db.update('salesInstalments', id, { reachedAt: date })
}

/** The order all invoices of the fixed price belong to: the parts with their own price, and the rest. Written with the first invoice. */
async function ensureOrder(db: Db, client: Client, projectId: number, userId: number): Promise<number> {
  const orderId = db.tx(() => {
    const project = getProject(db, client.id, projectId)
    if (project.price === null) throw new AppError('Dieses Projekt hat keinen Festpreis.')
    const known = liveOrder(db, project)
    if (known) return known.id
    const parts = rowsOf(db, "i.projectId = ? AND i.kind = 'part'", [projectId]).map((r) => ({ id: r.id, name: r.name, value: valueOf(r, project.price!) }))
    const rest = project.price - sum(parts.map((p) => p.value))
    const lines = [...parts, ...(rest > 0 ? [{ name: project.name, value: rest }] : [])].map((p) => ({ ...emptyLine(project.priceRate ?? 19), name: p.name, unit: 'LS', unitPrice: p.value, costCenter: project.costCenter }))
    const id = saveDraft(db, client, { ...headFor(db, client, project.partnerId, today()), discountPercent: null, lines }, { kind: 'order' }, userId)
    db.update('salesProjects', projectId, { orderId: id })
    const lineIds = db.all<{ id: number }>('SELECT id FROM salesLines WHERE docId = ? ORDER BY position', [id])
    parts.forEach((p, i) => db.update('salesInstalments', p.id, { lineId: lineIds[i]!.id }))
    return id
  })
  if (getDoc(db, client.id, orderId).status === 'draft') await finalize(db, client, orderId, userId)
  return orderId
}

/** Draft of the invoice for one instalment. */
export async function billInstalment(db: Db, client: Client, id: number, userId: number): Promise<number> {
  const open = () => {
    const row = getInstalment(db, client.id, id)
    if (row.docId) throw new AppError(`„${row.name}“ steht schon ${billText(db, row.docId)}.`)
    const final = finalOf(db, getProject(db, client.id, row.projectId).orderId)
    if (final) throw new AppError(`Zu diesem Projekt gibt es schon die Schlussrechnung${final.number ? ` ${final.number}` : ' als Entwurf'}.`)
    return row
  }
  const orderId = await ensureOrder(db, client, open().projectId, userId)
  return db.tx(() => {
    const row = open()
    const docId = row.kind === 'advance' ? createFrom(db, client, [orderId], 'advance', { percent: row.percent, amount: row.amount, note: row.name }, userId) : createFrom(db, client, [orderId], 'invoice', { lineIds: [row.lineId!] }, userId)
    const reachedAt = row.milestone ? (row.reachedAt ?? today()) : null
    if (row.kind === 'part') db.update('salesDocs', docId, { deliveryDate: reachedAt ?? today() })
    db.update('salesInstalments', id, { docId, reachedAt })
    return docId
  })
}

/** Draft of the invoice that ends the project: everything of the order that is on no invoice yet, less the down payments received (§ 14 Abs. 5 Satz 2 UStG). */
export async function billFinal(db: Db, client: Client, projectId: number, userId: number): Promise<number> {
  const orderId = await ensureOrder(db, client, projectId, userId)
  return db.tx(() => {
    const billed = rowsOf(db, 'i.projectId = ?', [projectId]).filter((r) => r.docId)
    const draft = billed.find((r) => getDoc(db, client.id, r.docId!).status === 'draft')
    if (draft) throw new AppError(`Zu „${draft.name}“ gibt es noch einen Entwurf. Bitte zuerst fertigstellen oder löschen.`)
    const docId = createFrom(db, client, [orderId], billed.length ? 'final' : 'invoice', {}, userId)
    if (!getDoc(db, client.id, docId).deliveryDate) {
      const span = db.one<{ first: string | null; last: string | null }>('SELECT MIN(date) AS first, MAX(date) AS last FROM salesTimes WHERE projectId = ?', [projectId])
      db.update('salesDocs', docId, span?.first && span.last && span.first < span.last ? { periodStart: span.first, periodEnd: span.last } : { deliveryDate: span?.last ?? today() })
    }
    return docId
  })
}
