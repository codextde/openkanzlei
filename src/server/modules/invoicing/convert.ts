import { addDays, formatDate, today } from '../../../core/dates.ts'
import { round } from '../../../core/money.ts'
import { emptyLine, foreignRate, itemsOf, type SalesKind, salesKinds, type SalesLine } from '../../../core/einvoice/sales.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { advancesOf } from './booking.ts'
import { type DocInput, getDoc, noOssAdvance, type SalesDoc, saveDraft, totalsOf } from './docs.ts'
import { settingsOf } from './settings.ts'

export interface Progress {
  lineId: number
  name: string
  unit: string
  quantity: number
  delivered: number
  invoiced: number
}
/** What of an order has been delivered and invoiced; drafts count, cancelled documents do not. */
export function progressOf(db: Db, orderId: number): Progress[] {
  return db.all<Progress>(
    `SELECT l.id AS lineId, l.name, l.unit, l.quantity,
       COALESCE((SELECT SUM(x.quantity) FROM salesLines x JOIN salesDocs d ON d.id = x.docId WHERE x.rootLineId = l.id AND d.kind IN ('delivery') AND d.status <> 'cancelled'), 0) AS delivered,
       COALESCE((SELECT SUM(x.quantity) FROM salesLines x JOIN salesDocs d ON d.id = x.docId WHERE x.rootLineId = l.id AND d.kind IN ('invoice','final') AND d.status <> 'cancelled'), 0) AS invoiced
     FROM salesLines l WHERE l.docId = ? AND l.type = 'item' ORDER BY l.position`, [orderId])
}

/** Which kinds may be made from which. */
export const nextKinds: Partial<Record<SalesKind, SalesKind[]>> = { quote: ['order', 'invoice'], order: ['delivery', 'invoice', 'advance', 'final'], delivery: ['invoice'], invoice: ['credit'], final: ['credit'] }

function inputFrom(doc: SalesDoc, client: Client, kind: SalesKind): DocInput {
  const s = settingsOf(client)
  const now = today()
  const terms = doc.dueDate ? Math.max(0, Math.round((Date.parse(doc.dueDate) - Date.parse(doc.date)) / 86_400_000)) : s.termDays
  return {
    date: now, partnerId: doc.partnerId, language: doc.language, currency: doc.currency, fxRate: doc.fxRate, taxCase: doc.taxCase, grossPrices: doc.grossPrices, deliveryDate: null, periodStart: null, periodEnd: null,
    dueDate: ['invoice', 'advance', 'final'].includes(kind) ? addDays(now, terms) : null, validUntil: kind === 'quote' ? addDays(now, s.quoteDays) : null, skontoDays: doc.skontoDays, skontoPercent: doc.skontoPercent, discountPercent: doc.discountPercent,
    intro: null, closing: null, exemptionReason: doc.exemptionReason, buyerReference: doc.buyerReference, orderNumber: doc.orderNumber, contractNumber: doc.contractNumber, title: null, format: doc.format, paymentMeans: doc.paymentMeans,
    lines: doc.lines.map(({ id: _, net: __, ...l }) => ({ ...l, rootLineId: null })),
  }
}

export function copyDoc(db: Db, client: Client, id: number, userId: number | null): number {
  const doc = getDoc(db, client.id, id)
  const kind = doc.kind === 'cancel' || doc.kind === 'advance' || doc.kind === 'final' || doc.kind === 'credit' ? 'invoice' : doc.kind
  const input = inputFrom(doc, client, kind)
  return saveDraft(db, client, { ...input, lines: input.lines.map((l) => ({ ...l, quantity: doc.kind === 'cancel' ? -l.quantity : l.quantity })) }, { kind }, userId)
}

const text = (name: string): SalesLine => ({ ...emptyLine(), type: 'text', name })

export interface CreateOptions {
  /** Down payment: a share or an amount of the order, and what it is for. */
  percent?: number | null
  amount?: number | null
  note?: string
  /** Part invoice: only these positions of the order. */
  lineIds?: number[]
}
/** Next document of the chain as a draft: order from quote, delivery and invoices from an order, one invoice for several deliveries. */
export function createFrom(db: Db, client: Client, ids: number[], kind: SalesKind, options: CreateOptions, userId: number | null): number {
  const docs = ids.map((id) => getDoc(db, client.id, id))
  const first = docs[0]!
  if (docs.some((d) => d.status === 'draft')) throw new AppError(`${salesKinds[first.kind].title} bitte zuerst fertigstellen.`)
  if (docs.some((d) => d.status === 'cancelled' || d.status === 'rejected')) throw new AppError('Dieses Dokument gilt nicht mehr.')
  if (docs.some((d) => !nextKinds[d.kind]?.includes(kind))) throw new AppError(`Aus diesem Dokument lässt sich keine ${salesKinds[kind].title} machen.`)
  if (docs.length > 1 && (kind !== 'invoice' || docs.some((d) => d.kind !== 'delivery'))) throw new AppError('Zusammenfassen lassen sich nur Lieferscheine zu einer Rechnung.')
  if (docs.some((d) => d.partnerId !== first.partnerId || d.taxCase !== first.taxCase || d.currency !== first.currency || d.grossPrices !== first.grossPrices || d.discountPercent !== first.discountPercent)) throw new AppError('Eine Sammelrechnung geht nur für denselben Kunden mit gleicher Steuer und gleichen Rabatten.')

  const input = inputFrom(first, client, kind)
  const link = { kind, sourceId: ids.length === 1 ? first.id : null, orderId: first.kind === 'order' ? first.id : docs.every((d) => d.orderId === first.orderId) ? first.orderId : null }

  if (first.kind === 'order') {
    if (kind === 'advance' && foreignRate(first.taxCase)) throw new AppError(noOssAdvance)
    if (kind === 'advance') return saveDraft(db, client, { ...input, discountPercent: null, skontoDays: null, skontoPercent: null, lines: advanceLines(db, first, options) }, link, userId)
    const open = new Map(progressOf(db, first.id).map((p) => [p.lineId, p.quantity - (kind === 'delivery' ? p.delivered : p.invoiced)]))
    const lines = first.lines.flatMap(({ id, net: _, ...l }) => (options.lineIds && !options.lineIds.includes(id) ? [] : l.type === 'text' ? [l] : (open.get(id) ?? 0) > 1e-9 ? [{ ...l, quantity: round(open.get(id)!, 6), rootLineId: id }] : []))
    if (!lines.some((l) => l.type === 'item')) throw new AppError(kind === 'delivery' ? 'Dieser Auftrag ist vollständig geliefert.' : 'Dieser Auftrag ist vollständig abgerechnet.')
    const advances = kind === 'final' ? advancesOf(db, client, first.id, input.date).map(({ open: _, ...a }) => a) : []
    if (kind === 'invoice' && !options.lineIds && db.value("SELECT id FROM salesDocs WHERE orderId = ? AND kind = 'advance' AND status = 'final'", [first.id])) throw new AppError('Zu diesem Auftrag gibt es Abschlagsrechnungen. Bitte eine Schlussrechnung schreiben, sie zieht die Abschläge ab.')
    if (kind === 'final' && db.value("SELECT id FROM salesDocs WHERE orderId = ? AND kind = 'final' AND status <> 'cancelled'", [first.id])) throw new AppError('Zu diesem Auftrag gibt es schon eine Schlussrechnung.')
    const delivered = db.one<{ date: string }>("SELECT MAX(COALESCE(deliveryDate, date)) AS date FROM salesDocs WHERE orderId = ? AND kind = 'delivery' AND status = 'final'", [first.id])?.date ?? null
    return saveDraft(db, client, { ...input, lines, deliveryDate: kind === 'delivery' ? input.date : delivered }, { ...link, advances }, userId)
  }
  if (first.kind === 'delivery') {
    const sorted = [...docs].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
    for (const d of sorted) if (isBilled(db, d)) throw new AppError(`Der Lieferschein ${d.number} ist schon abgerechnet.`)
    const lines = sorted.flatMap((d) => [...(sorted.length > 1 ? [text(`Lieferschein ${d.number} vom ${formatDate(d.date)}`)] : []), ...d.lines.map(({ id, net: _, ...l }) => ({ ...l, rootLineId: l.type === 'item' ? (l.rootLineId ?? id) : null }))])
    const [from, to] = [sorted[0]!, sorted.at(-1)!].map((d) => d.deliveryDate ?? d.date) as [string, string]
    return saveDraft(db, client, { ...input, lines, ...(from === to ? { deliveryDate: to } : { periodStart: from, periodEnd: to }) }, link, userId)
  }
  if (kind === 'credit') return saveDraft(db, client, { ...input, skontoDays: null, skontoPercent: null, deliveryDate: first.deliveryDate, periodStart: first.periodStart, periodEnd: first.periodEnd }, link, userId)
  return saveDraft(db, client, input, link, userId)
}

export function isBilled(db: Db, delivery: Pick<SalesDoc, 'lines'>): boolean {
  return itemsOf(delivery).length > 0 && (itemsOf(delivery) as SalesDoc['lines']).every((l) => {
    const root = l.rootLineId ?? l.id
    return (db.value<number>("SELECT COALESCE(SUM(x.quantity), 0) FROM salesLines x JOIN salesDocs d ON d.id = x.docId WHERE x.rootLineId = ? AND d.kind IN ('invoice','final') AND d.status <> 'cancelled'", [root]) ?? 0) >= l.quantity - 1e-9
  })
}

/** A share or an amount of the order, one line per tax rate. */
function advanceLines(db: Db, order: SalesDoc, options: CreateOptions): SalesLine[] {
  const totals = totalsOf({ ...order, advances: [] })
  const whole = order.grossPrices ? totals.gross : totals.net
  const count = (db.value<number>("SELECT COUNT(*) FROM salesDocs WHERE orderId = ? AND kind = 'advance' AND status <> 'cancelled'", [order.id]) ?? 0) + 1
  const share = options.amount ? options.amount / whole : (options.percent ?? 30) / 100
  if (!(share > 0 && share <= 1)) throw new AppError('Der Abschlag muss größer als 0 sein und darf den Auftrag nicht übersteigen.', 'percent')
  const label = options.amount ? '' : ` ${String(options.percent ?? 30).replace('.', ',')} %`
  return totals.taxes.map((t) => ({
    ...emptyLine(t.rate), unit: 'LS', unitPrice: round((order.grossPrices ? t.basis + t.amount : t.basis) * share), rate: t.rate, details: options.note ?? null,
    name: order.language === 'en' ? `Down payment ${count}${label} for order ${order.number}` : `${count}. Abschlag${label} zum Auftrag ${order.number}`,
  }))
}
