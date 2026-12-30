import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate, today } from '../../../core/dates.ts'
import { round, sum } from '../../../core/money.ts'
import { emptyLine, itemsOf } from '../../../core/einvoice/sales.ts'
import { unitShort } from '../../../core/einvoice/units.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { ink, moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { getDoc, type SalesDoc, saveDraft, zDoc } from './docs.ts'

export type MoveKind = 'opening' | 'receipt' | 'delivery' | 'return' | 'correction' | 'count'
export interface Move {
  id: number
  articleId: number
  date: string
  kind: MoveKind
  /** Positive: into the stock. */
  quantity: number
  /** Cents per unit, for receipts. */
  cost: number | null
  docId: number | null
  text: string | null
}
interface NewMove extends Omit<Move, 'id' | 'cost' | 'docId' | 'text'> {
  cost?: number | null
  docId?: number | null
  rootLineId?: number | null
  text?: string | null
}
export function addMove(db: Db, clientId: number, move: NewMove, userId: number | null): number {
  if (!db.value('SELECT id FROM articles WHERE id = ? AND clientId = ? AND stock = 1', [move.articleId, clientId])) throw new AppError('Für diesen Artikel wird kein Bestand geführt.', 'articleId')
  if (move.quantity === 0) throw new AppError('Die Menge fehlt.', 'quantity')
  return db.insert('stockMoves', { ...move, clientId, createdAt: new Date().toISOString(), createdBy: userId })
}

const tracked = (db: Db, clientId: number, articleId: number | null) => Boolean(articleId && db.value('SELECT stock FROM articles WHERE id = ? AND clientId = ?', [articleId, clientId]))

/** Goods leave with the delivery note, or with the invoice when there is none. Each order line leaves only once. */
export function moveStock(db: Db, client: Client, doc: SalesDoc, userId: number | null): void {
  if (doc.kind === 'cancel') {
    for (const m of db.all<Move & { rootLineId: number | null }>('SELECT * FROM stockMoves WHERE docId = ? AND clientId = ?', [doc.sourceId, client.id]))
      addMove(db, client.id, { articleId: m.articleId, date: doc.date, kind: 'return', quantity: -m.quantity, cost: m.cost, docId: doc.id, rootLineId: m.rootLineId, text: `Storno ${doc.number}` }, userId)
    return
  }
  const kinds = doc.kind === 'delivery' ? "('delivery')" : doc.kind === 'invoice' || doc.kind === 'final' ? "('invoice','final')" : null
  if (!kinds) return
  for (const l of itemsOf(doc) as SalesDoc['lines']) {
    if (!tracked(db, client.id, l.articleId)) continue
    const root = l.rootLineId ?? l.id
    const before = db.value<number>(`SELECT COALESCE(SUM(x.quantity), 0) FROM salesLines x JOIN salesDocs d ON d.id = x.docId WHERE COALESCE(x.rootLineId, x.id) = ? AND d.kind IN ${kinds} AND d.status IN ('final','done') AND d.id <> ?`, [root, doc.id]) ?? 0
    const left = -(db.value<number>('SELECT COALESCE(SUM(quantity), 0) FROM stockMoves WHERE rootLineId = ?', [root]) ?? 0)
    const quantity = Math.min(l.quantity, round(before + l.quantity - left, 6))
    if (quantity > 0) addMove(db, client.id, { articleId: l.articleId!, date: doc.deliveryDate ?? doc.date, kind: 'delivery', quantity: -quantity, docId: doc.id, rootLineId: root, text: doc.buyer.name }, userId)
  }
}

export interface StockRow {
  articleId: number
  number: string
  name: string
  category: string | null
  unit: string
  quantity: number
  /** Moving average of the purchase prices, cents per unit. */
  cost: number
  value: number
  minStock: number | null
  /** Ordered by customers, not delivered yet. */
  reserved: number
  /** Ordered from suppliers, not received yet. */
  onOrder: number
  supplierId: number | null
  supplier: string | null
}

/** Quantities and values after the moving average (§ 256 HGB with § 240 Abs. 4 HGB). */
export function stockList(db: Db, clientId: number, asOf = today()): StockRow[] {
  const state = new Map<number, { quantity: number; cost: number }>()
  for (const m of db.all<Move>('SELECT * FROM stockMoves WHERE clientId = ? AND date <= ? ORDER BY date, id', [clientId, asOf])) {
    const s = state.get(m.articleId) ?? { quantity: 0, cost: 0 }
    if (m.quantity > 0 && m.cost !== null) s.cost = s.quantity <= 0 ? m.cost : (s.quantity * s.cost + m.quantity * m.cost) / (s.quantity + m.quantity)
    s.quantity = round(s.quantity + m.quantity, 6)
    state.set(m.articleId, s)
  }
  const reserved = new Map(db.all<{ articleId: number; open: number }>(
    `SELECT l.articleId, SUM(MAX(0, l.quantity - COALESCE((SELECT -SUM(m.quantity) FROM stockMoves m WHERE m.rootLineId = l.id), 0))) AS open
     FROM salesLines l JOIN salesDocs d ON d.id = l.docId WHERE d.clientId = ? AND d.kind = 'order' AND d.status = 'final' AND l.articleId IS NOT NULL GROUP BY l.articleId`, [clientId]).map((r) => [r.articleId, r.open]))
  const onOrder = new Map(db.all<{ articleId: number; open: number }>(
    `SELECT l.articleId, SUM(MAX(0, l.quantity - COALESCE((SELECT SUM(m.quantity) FROM stockMoves m WHERE m.rootLineId = l.id), 0))) AS open
     FROM salesLines l JOIN salesDocs d ON d.id = l.docId WHERE d.clientId = ? AND d.kind = 'purchase' AND d.status = 'final' AND l.articleId IS NOT NULL GROUP BY l.articleId`, [clientId]).map((r) => [r.articleId, r.open]))
  return db.all<{ id: number; number: string; name: string; category: string | null; unit: string; cost: number | null; minStock: number | null; supplierId: number | null; supplier: string | null }>(
    'SELECT a.id, a.number, a.name, a.category, a.unit, a.cost, a.minStock, a.supplierId, p.name AS supplier FROM articles a LEFT JOIN partners p ON p.id = a.supplierId WHERE a.clientId = ? AND a.stock = 1 AND a.active = 1 ORDER BY a.number', [clientId],
  ).map((a) => {
    const s = state.get(a.id) ?? { quantity: 0, cost: 0 }
    const cost = s.cost || (a.cost ?? 0)
    return { articleId: a.id, number: a.number, name: a.name, category: a.category, unit: a.unit, quantity: s.quantity, cost, value: Math.max(0, round(s.quantity * cost)), minStock: a.minStock, reserved: reserved.get(a.id) ?? 0, onOrder: onOrder.get(a.id) ?? 0, supplierId: a.supplierId, supplier: a.supplier }
  })
}

export interface ReceiptLine {
  lineId: number
  articleId: number | null
  name: string
  unit: string
  ordered: number
  received: number
}
export const receiptLines = (db: Db, docId: number): ReceiptLine[] =>
  db.all(`SELECT l.id AS lineId, l.articleId, l.name, l.unit, l.quantity AS ordered, COALESCE((SELECT SUM(m.quantity) FROM stockMoves m WHERE m.rootLineId = l.id), 0) AS received FROM salesLines l WHERE l.docId = ? AND l.type = 'item' ORDER BY l.position`, [docId])

/** Goods receipt for an order: raises the stock at the ordered price; the order is done when everything has come. */
export function receiveGoods(db: Db, client: Client, docId: number, date: string, lines: { lineId: number; quantity: number }[], userId: number | null): void {
  const doc = getDoc(db, client.id, docId)
  if (doc.kind !== 'purchase' || doc.status !== 'final') throw new AppError('Zu dieser Bestellung lässt sich kein Wareneingang buchen.')
  const totals = new Map(doc.lines.map((l) => [l.id, l]))
  for (const { lineId, quantity } of lines) {
    const line = totals.get(lineId)
    if (!line) throw new AppError('Diese Position gibt es nicht.')
    if (quantity === 0 || !tracked(db, client.id, line.articleId)) continue
    const net = line.unitPrice * (1 - (line.discountPercent ?? 0) / 100) * (1 - (doc.discountPercent ?? 0) / 100)
    addMove(db, client.id, { articleId: line.articleId!, date, kind: 'receipt', quantity, cost: round(net / (doc.fxRate ?? 1), 4), docId, rootLineId: lineId, text: doc.buyer.name }, userId)
  }
  if (receiptLines(db, docId).every((l) => !tracked(db, client.id, l.articleId) || l.received >= l.ordered - 1e-9)) db.update('salesDocs', docId, { status: 'done' })
}

/** Inventur: the counted quantity becomes the stock of that day. */
export function countStock(db: Db, client: Client, date: string, counts: { articleId: number; quantity: number }[], userId: number | null): number {
  const book = new Map(stockList(db, client.id, date).map((r) => [r.articleId, r.quantity]))
  let changed = 0
  for (const c of counts) {
    const difference = round(c.quantity - (book.get(c.articleId) ?? 0), 6)
    if (difference === 0) continue
    addMove(db, client.id, { articleId: c.articleId, date, kind: 'count', quantity: difference, text: `Inventur ${formatDate(date)}` }, userId)
    changed++
  }
  return changed
}

/** One draft per supplier with everything that is below its minimum. */
export function orderMissing(db: Db, client: Client, userId: number | null): number[] {
  const short = stockList(db, client.id).filter((r) => r.minStock !== null && r.supplierId && r.quantity - r.reserved + r.onOrder < r.minStock)
  return [...new Set(short.map((r) => r.supplierId!))].map((supplierId) => {
    const lines = short.filter((r) => r.supplierId === supplierId).map((r) => ({ ...emptyLine(), articleId: r.articleId, articleNumber: r.number, name: r.name, unit: r.unit, unitPrice: r.cost, quantity: Math.ceil(r.minStock! * 2 - (r.quantity - r.reserved + r.onOrder)) }))
    return saveDraft(db, client, zDoc.parse({ date: today(), partnerId: supplierId, lines, format: 'pdf' }), { kind: 'purchase' }, userId)
  })
}

export function inventoryPdf(db: Db, client: Client, asOf: string): Promise<Uint8Array> {
  const rows = stockList(db, client.id, asOf).filter((r) => r.quantity !== 0)
  const right = (text: string, bold = false): TableCell => ({ text, alignment: 'right', bold })
  const content: Content = rows.length === 0 ? 'Kein Bestand.' : {
    table: {
      headerRows: 1, widths: ['auto', '*', 'auto', 'auto', 'auto', 'auto'],
      body: [
        ['Artikel', 'Bezeichnung', 'Menge', 'Einheit', 'Einstandspreis', 'Wert'].map((text, i) => ({ text, style: 'th', alignment: i > 1 && i !== 3 ? 'right' : 'left' }) as TableCell),
        ...rows.map((r): TableCell[] => [r.number, r.name, right(r.quantity.toLocaleString('de-DE')), unitShort(r.unit), right((r.cost / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })), moneyCell(r.value)]),
        [{ text: 'Summe', bold: true, colSpan: 5 }, '', '', '', '', moneyCell(sum(rows.map((r) => r.value)), { bold: true })],
      ],
    },
    layout: plainTable,
  }
  return reportPdf(db, client, { title: 'Bestandsliste', subtitle: `Stand ${formatDate(asOf)}, bewertet mit dem gleitenden Durchschnitt der Einkaufspreise`, content: [content, { text: '\n\nGezählt und geprüft: Datum, Unterschrift', color: ink.muted }] })
}
