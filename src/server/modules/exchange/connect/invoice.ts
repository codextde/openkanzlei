import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { formatDate } from '../../../../core/dates.ts'
import { formatCents } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, zCents, zDate } from '../../../module.ts'
import { moneyCell, plainTable, reportPdf } from '../../../pdf.ts'
import { autoApproval } from '../../documents/approvals.ts'
import { autoRun } from '../../documents/flows.ts'
import { applyReading } from '../../documents/reader.ts'
import type { Field, Reading } from '../../documents/read/types.ts'
import { type Doc, takeIn } from '../../documents/store.ts'

/** An invoice another program has written already. It goes the way of every document: inbox, proposal, posting. */

const word = (max: number) => z.string().trim().max(max)
const zCategory = z.enum(['S', 'Z', 'E', 'AE', 'K', 'G', 'O']).default('S').describe('Steuerfall nach EN 16931: S steuerpflichtig, Z Nullsatz, E steuerfrei, AE Umkehr der Steuerschuld, K Lieferung in der EU, G Ausfuhr, O nicht steuerbar')
const zRate = z.number().min(0).max(30).describe('Steuersatz in Prozent')
export const zInvoice = z.object({
  externalId: word(120).min(1).optional().describe('Ihre eigene Nummer. Dieselbe Nummer wird nicht zweimal angenommen.'),
  direction: z.enum(['out', 'in']).describe('out: Rechnung an einen Kunden, in: Rechnung eines Lieferanten'),
  number: word(60).min(1).describe('Rechnungsnummer'),
  date: zDate, dueDate: zDate.optional(), serviceDate: zDate.optional(),
  credit: z.boolean().default(false).describe('true: Gutschrift. Die Beträge bleiben positiv.'),
  currency: z.string().regex(/^[A-Z]{3}$/).default('EUR'),
  partner: z.object({ account: word(12).optional().describe('Kontonummer in OpenKanzlei, wenn bekannt'), name: word(120).min(1), street: word(120).optional(), zip: word(12).optional(), city: word(80).optional(), country: z.string().length(2).default('DE'), vatId: word(20).optional(), email: word(120).optional(), iban: word(40).optional() }),
  lines: z.array(z.object({ text: word(300).min(1), net: zCents, rate: zRate, category: zCategory })).max(1000).default([]).describe('Posten, netto in Cent. Ohne Posten bucht OpenKanzlei je Steuersatz eine Summe.'),
  taxes: z.array(z.object({ rate: zRate, category: zCategory, net: zCents, tax: zCents })).min(1).max(20).describe('Summen je Steuersatz in Cent'),
  paid: z.enum(['cash', 'card', 'debit']).optional().describe('Schon bezahlt: bar, mit Karte oder per Lastschrift'),
  file: z.object({ name: word(200).min(1), content: z.string() }).optional().describe('Die Rechnung selbst, Inhalt als Base64. Ohne Datei entsteht ein Blatt mit den Daten.'),
})
export type InvoiceInput = z.output<typeof zInvoice>

/** The sums have to fit before anything is kept; rounding by line may cost a cent each. */
export function checkSums(i: InvoiceInput): number {
  const slack = Math.max(1, i.lines.length)
  i.taxes.forEach((t, n) => {
    const due = t.category === 'S' ? Math.round((t.net * t.rate) / 100) : 0
    if (Math.abs(t.tax - due) > slack) throw new AppError(`${formatCents(t.net)} zu ${t.rate} % ergeben ${formatCents(due)} Steuer, angegeben sind ${formatCents(t.tax)}.`, `taxes[${n}].tax`)
    if (!i.lines.length) return
    const net = i.lines.filter((l) => l.rate === t.rate && l.category === t.category).reduce((sum, l) => sum + l.net, 0)
    if (Math.abs(net - t.net) > slack) throw new AppError(`Die Posten zu ${t.rate} % ergeben ${formatCents(net)}, die Summe nennt ${formatCents(t.net)}.`, 'lines')
  })
  const stray = i.lines.find((l) => !i.taxes.some((t) => t.rate === l.rate && t.category === l.category))
  if (stray) throw new AppError(`Zum Posten „${stray.text}“ mit ${stray.rate} % fehlt die Summe unter „taxes“.`, 'lines')
  return i.taxes.reduce((sum, t) => sum + t.net + t.tax, 0)
}

/** The sheet that stands for an invoice without a file. */
export function dataSheet(db: Db, client: Client, i: InvoiceInput, source: string): Promise<Uint8Array> {
  const cell = (text: string, right = false) => ({ text, ...(right ? { alignment: 'right' as const } : {}) })
  const p = i.partner
  const content: Content[] = [
    { text: `Diese Seite zeigt die Daten einer Rechnung, die „${source}“ übergeben hat. Sie ist nicht die Rechnung selbst.`, style: 'muted', margin: [0, 0, 0, 8] },
    { table: { widths: [110, '*'], body: [
      [i.direction === 'out' ? 'Kunde' : 'Lieferant', [p.name, p.street, [p.zip, p.city].filter(Boolean).join(' '), p.country === 'DE' ? '' : p.country].filter(Boolean).join(', ')],
      ...(p.vatId ? [['USt-IdNr.', p.vatId]] : []), [i.credit ? 'Gutschrift' : 'Rechnung', i.number], ['Datum', formatDate(i.date)], ...(i.serviceDate ? [['Leistung', formatDate(i.serviceDate)]] : []), ...(i.dueDate ? [['Fällig', formatDate(i.dueDate)]] : []), ['Währung', i.currency],
    ] }, layout: 'noBorders', margin: [0, 0, 0, 8] },
    ...(i.lines.length ? [{ table: { headerRows: 1, widths: ['*', 50, 70], body: [[{ text: 'Posten', style: 'th' }, { text: 'Steuer', style: 'th', alignment: 'right' as const }, { text: 'Netto', style: 'th', alignment: 'right' as const }], ...i.lines.map((l) => [l.text, cell(`${l.rate} %`, true), moneyCell(l.net)])] }, layout: plainTable, margin: [0, 0, 0, 8] } as Content] : []),
    { table: { headerRows: 1, widths: ['*', 70, 70, 70], body: [
      ['Steuersatz', 'Netto', 'Steuer', 'Brutto'].map((text, n) => ({ text, style: 'th', ...(n ? { alignment: 'right' as const } : {}) })), ...i.taxes.map((t) => [`${t.rate} %${t.category === 'S' ? '' : ` (${t.category})`}`, moneyCell(t.net), moneyCell(t.tax), moneyCell(t.net + t.tax)]),
      [{ text: 'Summe', bold: true }, moneyCell(i.taxes.reduce((n, t) => n + t.net, 0), { bold: true }), moneyCell(i.taxes.reduce((n, t) => n + t.tax, 0), { bold: true }), moneyCell(i.taxes.reduce((n, t) => n + t.net + t.tax, 0), { bold: true })],
    ] }, layout: plainTable },
  ]
  return reportPdf(db, client, { title: `Rechnungsdaten ${i.number}`, subtitle: `Übergeben von „${source}“`, content })
}

function partnerOf(db: Db, clientId: number, i: InvoiceInput): number | null {
  const kind = i.direction === 'out' ? 'customer' : 'supplier'
  const p = i.partner
  if (p.account) {
    const id = db.value<number>('SELECT id FROM partners WHERE clientId = ? AND kind = ? AND account = ?', [clientId, kind, p.account])
    if (id === null) throw new AppError(`Konto ${p.account} ist hier kein ${kind === 'customer' ? 'Kunde' : 'Lieferant'}.`, 'partner.account')
    return id
  }
  return (p.vatId ? db.value<number>("SELECT id FROM partners WHERE clientId = ? AND kind = ? AND upper(replace(vatId, ' ', '')) = ?", [clientId, kind, p.vatId.replace(/\s/g, '').toUpperCase()]) : null)
    ?? db.value<number>('SELECT id FROM partners WHERE clientId = ? AND kind = ? AND lower(name) = lower(?) AND (? IS NULL OR zip IS NULL OR zip = ?)', [clientId, kind, p.name, p.zip ?? null, p.zip ?? null])
}

/** Files it and writes down what the sender says, so nothing has to be read from the picture. */
export function fileInvoice(db: Db, client: Client, i: InvoiceInput, file: { name: string; bytes: Uint8Array }, gross: number, userId: number): { id: number; known: boolean } {
  const taken = takeIn(db, client.id, { ...file, source: 'api', userId, target: 'inbox', kind: i.direction === 'out' ? 'invoice_out' : 'invoice_in' })
  if (taken.length !== 1) throw new AppError('Bitte genau eine Datei zur Rechnung mitgeben, kein Archiv.', 'file')
  const { id, known } = taken[0]!
  if (known) return { id, known }
  const f = <T>(value: T | undefined): Field<T> | undefined => (value === undefined || value === '' ? undefined : { value, sure: 1, from: 'xml' })
  const p = i.partner
  const reading: Reading = {
    source: 'xml', kind: i.direction === 'out' ? 'invoice_out' : 'invoice_in', credit: i.credit, partnerId: partnerOf(db, client.id, i),
    fields: {
      partner: f(p.name), street: f(p.street), zip: f(p.zip), city: f(p.city), country: f(p.country), vatId: f(p.vatId), iban: f(p.iban), email: f(p.email), number: f(i.number), date: f(i.date), serviceDate: f(i.serviceDate), dueDate: f(i.dueDate), currency: f(i.currency),
      net: f(i.taxes.reduce((n, t) => n + t.net, 0)), tax: f(i.taxes.reduce((n, t) => n + t.tax, 0)), gross: f(gross),
    },
    taxes: i.taxes, lines: i.lines, skonto: null, paid: i.paid ?? null, messages: [], pages: 1,
  }
  const text = [p.name, i.number, ...i.lines.map((l) => l.text)].join('\n')
  applyReading(db, db.one<Doc>('SELECT * FROM documents WHERE id = ?', [id])!, reading, text)
  autoApproval(db, client, id)
  autoRun(db, id)
  return { id, known: false }
}
