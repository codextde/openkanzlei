import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import type { RvgLine } from '../../../core/fees/rvg.ts'
import type { FeeSource } from '../../../core/legal/assessment.ts'
import { type CostRiskInput, costRisk } from '../../../core/legal/costs.ts'
import { frameAreas } from '../../../core/legal/frameFees.ts'
import { formatCents, formatEuro, sum, type Cents } from '../../../core/money.ts'
import type { FeeLineInput } from '../../../core/practice/fee.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, fileResponse, type RouteCtx, zDate, zId } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { reportPdf } from '../../pdf.ts'
import { h2, keep, small, table } from '../advisory/printKit.ts'
import { feeSettings } from '../practice/feeData.ts'
import { createDraft, type ExpenseRow, type InvoiceRow, paidAdvances, writeLines } from '../practice/fees.ts'
import { outlaysOf } from './account.ts'
import { desk, matterOf, type MatterRow, openMatter, partOf, routeMatter } from './base.ts'
import { type FeeRow, feesOf, sourceOf, zFrame, zRisk, zRvg } from './feeData.ts'

/** Without the line for 0 % VAT. */
const lines = (list: RvgLine[]) => list.filter((l) => l.amount !== 0)
const rate = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 1 })
/** "Verfahrensgebühr, 1,3 aus 12.000,00 €, Nr. 3100 VV RVG": all that § 10 Abs. 2 RVG asks for. */
export const lineText = (l: RvgLine): string => [l.label, l.rate !== undefined && l.value ? `${rate(l.rate)} aus ${formatEuro(l.value)}` : null, l.law].filter(Boolean).join(', ')

/** Draft in the firm's own invoicing; number, dispatch and payment go on from there. */
export function draftFee(db: Db, matter: MatterRow, row: FeeRow, o: { advance: boolean; date: string; userId: number }): number {
  const items = feesOf(sourceOf(row)!, 0).lines.filter((l) => l.no !== 7008).map((l): FeeLineInput => ({ kind: 'flat', text: lineText(l), quantity: 1, rate: l.amount }))
  const expenses = o.advance ? [] : db.all<ExpenseRow>('SELECT e.* FROM legalExpenses l JOIN feeExpenses e ON e.id = l.expenseId WHERE l.matterId = ? AND e.invoiceId IS NULL ORDER BY e.date, e.id', [matter.id])
  items.push(...expenses.map((x): FeeLineInput => ({ kind: 'expense', text: `${x.text} (${formatDate(x.date)})`, quantity: 1, rate: x.amount })))
  const id = createDraft(db, { clientId: matter.clientId, lines: [], timeIds: [], expenses }, { userId: o.userId, date: o.date })
  const mine = new Set(db.all<{ id: number }>('SELECT invoiceId AS id FROM legalInvoices WHERE matterId = ?', [matter.id]).map((r) => r.id))
  const advances = o.advance ? [] : paidAdvances(db, matter.clientId).filter((a) => mine.has(a.id)).map((a) => a.id)
  const outlays = o.advance ? [] : outlaysOf(db, matter.id)
  const spent = sum(outlays.map((x) => (x.direction === 'out' ? x.amount : -x.amount)))
  const about = `${matter.title}, unser Zeichen ${matter.number}`
  db.update('feeInvoices', id, {
    kind: o.advance ? 'advance' : 'invoice', title: o.advance ? 'Vorschussrechnung' : 'Rechnung', postage: 0,
    intro: o.advance ? `in der Sache ${about} bitten wir nach § 9 RVG um einen Vorschuss:` : `in der Sache ${about} berechnen wir nach dem Rechtsanwaltsvergütungsgesetz:`,
  })
  if (spent > 0) db.update('feeInvoices', id, { closing: `Außerdem haben wir für Sie ${formatEuro(spent)} verauslagt (${outlays.filter((x) => x.direction === 'out').map((x) => `${x.text}, ${x.party}, ${formatDate(x.date)}`).join('; ')}). Diesen Betrag bitten wir zusätzlich zu erstatten; als durchlaufender Posten enthält er keine Umsatzsteuer (§ 10 Abs. 1 S. 4 UStG).\n\n${feeSettings(db).closing}` })
  writeLines(db, db.one<InvoiceRow>('SELECT * FROM feeInvoices WHERE id = ?', [id])!, items, advances)
  db.insert('legalInvoices', { invoiceId: id, matterId: matter.id })
  return id
}

const zInput = z.discriminatedUnion('kind', [z.object({ kind: z.literal('rvg'), input: zRvg }), z.object({ kind: z.literal('frame'), input: zFrame }), z.object({ kind: z.literal('risk'), input: zRisk })])
export interface FeeView extends Omit<FeeRow, 'input'> {
  input: string
  total: Cents
  invoiceNumber: string | null
  invoiceStatus: 'draft' | 'issued' | null
}
function totalOf(row: Pick<FeeRow, 'kind' | 'input'>): Cents {
  const source = sourceOf(row)
  return source ? feesOf(source).total : costRisk(readRow('Gebührenrechnung', row, (r) => JSON.parse(r.input) as CostRiskInput))[0]!.total
}
/** A wrong combination of fees is the user's to correct. */
function checked(row: Pick<FeeRow, 'kind' | 'input'>): void {
  try {
    totalOf(row)
  } catch (e) {
    if (e instanceof RangeError) throw new AppError(e.message)
    throw e
  }
}

export const feeApi = {
  fees: desk('read', { matterId: zId }, (c, i) => {
    matterOf(c, i.matterId, 'read')
    return c.db.all<FeeRow & { invoiceNumber: string | null; invoiceStatus: 'draft' | 'issued' | null }>('SELECT f.*, i.number AS invoiceNumber, i.status AS invoiceStatus FROM legalFees f LEFT JOIN feeInvoices i ON i.id = f.invoiceId WHERE f.matterId = ? ORDER BY f.id DESC', [i.matterId]).map((r): FeeView => ({ ...r, total: totalOf(r) }))
  }),
  saveFee: desk('write', { id: zId.optional(), matterId: zId, title: z.string().trim().min(2, 'Bitte benennen').max(160), calculation: zInput }, (c, i) => {
    const matter = openMatter(c, i.matterId)
    const values = { title: i.title, kind: i.calculation.kind, input: JSON.stringify(i.calculation.input) }
    checked(values)
    if (i.id) {
      const row = partOf<FeeRow>(c, 'legalFees', i.id, 'Diese Berechnung')
      if (row.matterId !== matter.id) throw new AppError('Diese Berechnung gehört zu einer anderen Akte.')
      if (row.invoiceId) throw new AppError('Aus dieser Berechnung ist schon eine Rechnung entstanden. Bitte eine neue anlegen.')
      c.db.update('legalFees', row.id, values)
      return { id: row.id }
    }
    return { id: c.db.insert('legalFees', { matterId: matter.id, ...values, createdAt: new Date().toISOString(), createdBy: c.user.id }) }
  }),
  removeFee: desk('write', { id: zId }, (c, i) => {
    const row = partOf<FeeRow>(c, 'legalFees', i.id, 'Diese Berechnung')
    if (row.invoiceId) throw new AppError('Aus dieser Berechnung ist eine Rechnung entstanden. Sie bleibt in der Akte.')
    c.db.remove('legalFees', row.id)
    return true
  }),
  invoiceFee: desk('write', { id: zId, advance: z.boolean(), date: zDate }, (c, i) => {
    const row = partOf<FeeRow>(c, 'legalFees', i.id, 'Diese Berechnung')
    const source = sourceOf(row)
    if (!source) throw new AppError('Aus dem Kostenrisiko entsteht keine Rechnung.')
    if (source.kind === 'frame' && source.input.appointed) throw new AppError('Diese Vergütung zahlt die Staatskasse. Bitte dafür die Festsetzung nach § 55 RVG beantragen.')
    if (row.invoiceId) throw new AppError('Für diese Berechnung gibt es schon eine Rechnung.')
    const matter = openMatter(c, row.matterId)
    return c.db.tx(() => {
      const invoiceId = draftFee(c.db, matter, row, { advance: i.advance, date: i.date, userId: c.user.id })
      c.db.update('legalFees', row.id, { invoiceId })
      c.audit('invoice', 'legalFee', row.id, { invoiceId, advance: i.advance })
      return { invoiceId }
    })
  }),
}

export function feeContent(source: FeeSource): Content[] {
  const r = feesOf(source)
  const shown = lines(r.lines)
  if (source.kind === 'frame') return [
    { text: `${frameAreas[source.input.area]}, ${source.input.appointed ? 'gerichtlich bestellter oder beigeordneter Anwalt' : 'Wahlanwalt'}`, margin: [0, 0, 0, 8] },
    table(['Gebühr', 'Vorschrift', 'Betrag in €'], [...shown.map((l) => [l.rate === undefined ? l.label : `${l.label}, ${rate(l.rate)} aus ${formatEuro(l.value ?? 0)}`, l.law, l.amount]), ['Summe', '', r.total]], { bold: [shown.length], widths: ['*', 'auto', 'auto'] }),
    small('Berechnung nach dem Rechtsanwaltsvergütungsgesetz. Innerhalb des Rahmens bestimmt der Anwalt die Gebühr nach Umfang, Schwierigkeit, Bedeutung und den Verhältnissen des Auftraggebers (§ 14 RVG). Sie ist keine Rechnung.'),
  ]
  return [
    { text: `Gegenstandswert ${formatEuro(source.input.value)}`, margin: [0, 0, 0, 8] },
    table(['Gebühr', 'Vorschrift', 'Satz', 'Aus Wert', 'Betrag in €'], [...shown.map((l) => [l.label, l.law, l.rate === undefined ? '' : rate(l.rate), l.value ?? null, l.amount]), ['Summe', '', '', null, r.total]], { bold: [shown.length] }),
    small('Berechnung nach dem Rechtsanwaltsvergütungsgesetz. Sie ist keine Rechnung.'),
  ]
}
function riskContent(row: FeeRow): Content[] {
  const input = readRow('Gebührenrechnung', row, (r) => JSON.parse(r.input) as CostRiskInput)
  const list = costRisk(input)
  return [
    { text: `Streitwert ${formatEuro(input.value)}. Was es kostet, wenn der Prozess ganz verloren geht:`, margin: [0, 0, 0, 8] },
    table(['Instanz', 'Eigener Anwalt', 'Anwalt der Gegenseite', 'Gericht', 'Zeugen, Gutachten', 'Zusammen', 'Seit Beginn'], list.map((i) => [i.label, i.own, i.other, i.court, i.evidence, i.total, i.running])),
    ...list.flatMap((i): Content[] => [h2(`${i.label}, Wert ${formatCents(i.value)} €`), table(['Position', 'Vorschrift', 'Betrag in €'], [...lines(i.ownLines).map((l) => [l.label + (l.rate === undefined ? '' : `, ${rate(l.rate)}`), l.law, l.amount]), [i.courtLabel, 'GKG', i.court]])]),
    small(`Bei einem Teilerfolg werden die Kosten nach dem Verhältnis von Gewinn und Verlust geteilt (§ 92 ZPO).${input.labour ? ' Im Arbeitsgericht trägt in erster Instanz jede Seite ihren Anwalt selbst (§ 12a ArbGG).' : ''} Reisekosten und Vollstreckung sind nicht enthalten.`),
  ]
}
export const feeRoutes = {
  'GET /legal/matters/:id/fees/:fee/pdf': async (c: RouteCtx) => {
    const matter = routeMatter(c)
    const row = c.db.one<FeeRow>('SELECT * FROM legalFees WHERE id = ? AND matterId = ?', [Number(c.params.fee), matter.id])
    if (!row) throw new AppError('Diese Berechnung gibt es nicht.', undefined, 404)
    const source = sourceOf(row)
    const bytes = await reportPdf(c.db, getClient(c.db, matter.clientId), { title: row.title, subtitle: `Akte ${matter.number}, ${matter.title}, ${formatDate(today())}`, content: keep(source ? feeContent(source) : riskContent(row)) })
    return fileResponse(bytes, `${row.title.replace(/[\\/:*?"<>|]+/g, ' ')}.pdf`, 'application/pdf', true)
  },
}
