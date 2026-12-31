import type { Content, TableCell } from 'pdfmake/interfaces'
import { giroCode } from '../../../core/bank/sepa.ts'
import { formatIban } from '../../../core/checks.ts'
import { taxCaseInfo } from '../../../core/einvoice/sales.ts'
import type { Invoice } from '../../../core/einvoice/types.ts'
import { formatDate } from '../../../core/dates.ts'
import { formatCents, formatEuro } from '../../../core/money.ts'
import { spanLabel } from '../../../core/practice/fee.ts'
import { formatMinutes } from '../../../core/practice/schedule.ts'
import { qrSvg } from '../../../core/qr.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { ink, letterPdf, plainTable } from '../../pdf.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { clientFees, feeSettings } from './feeData.ts'
import { type InvoiceRow, linesOf, type LineRow } from './fees.ts'
import { type Address, clientAddress, letterValues } from './letters.ts'

const names = { invoice: 'Rechnung', advance: 'Vorschussrechnung', credit: 'Rechnungskorrektur' } as const
export const recipientOf = (row: InvoiceRow, client: Client): Address => (row.recipient ? (readRow('Rechnung der Kanzlei', row, (r) => JSON.parse(r.recipient!) as Address)) : clientAddress(client))
const deductionsOf = (db: Db, id: number) => db.all<{ number: string; date: string; net: number; vat: number }>('SELECT a.number, a.date, d.net, d.vat FROM feeDeductions d JOIN feeInvoices a ON a.id = d.advanceId WHERE d.invoiceId = ? ORDER BY a.date', [id])
const cancelled = (db: Db, row: InvoiceRow) => (row.cancels ? db.one<{ number: string; date: string }>('SELECT number, date FROM feeInvoices WHERE id = ?', [row.cancels]) : null)

/** Name, rule, table, value and rate: everything § 9 Abs. 2 StBVV wants to see for a fee. */
const lineCell = (l: LineRow): TableCell => ({ stack: [l.text, ...(l.law || l.detail ? [{ text: [l.law, l.detail].filter(Boolean).join(' · '), style: 'muted', fontSize: 8 }] : [])] })

/** The invoice as a letter: § 9 StBVV and § 14 UStG. */
export function invoicePdf(db: Db, row: InvoiceRow, client: Client, userName: string): Promise<Uint8Array> {
  const own = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const fees = clientFees(client)
  const values = letterValues(db, client, userName)
  const lines = linesOf(db, row.id)
  const taken = deductionsOf(db, row.id)
  const source = cancelled(db, row)
  const payable = row.gross - row.deducted
  const sumRow = (label: string, cents: number, bold = false): TableCell[] => [{ text: label, bold, alignment: 'right' }, { text: formatCents(cents), bold, alignment: 'right' }]
  const text = taxCaseInfo[row.taxCase].text
  const debit = row.payment === 'debit' && payable > 0
  const pay: Content[] =
    row.kind === 'credit'
      ? [{ text: payable < 0 ? 'Der Betrag wird mit der ursprünglichen Rechnung verrechnet. Was Sie schon gezahlt haben, erstatten wir Ihnen.' : '', margin: [0, 10, 0, 0] }]
      : debit
        ? [{ text: `Den Betrag von ${formatEuro(payable)} ziehen wir am ${formatDate(row.due)} per SEPA-Lastschrift von Ihrem Konto ${client.iban ? formatIban(client.iban).replace(/^(.{7}).*(.{4})$/, '$1 … $2') : ''} ein. Mandatsreferenz ${fees.mandateRef}, Gläubiger-ID ${feeSettings(db).creditorId}.`, margin: [0, 10, 0, 0] }]
        : payable > 0
          ? [{ columns: [
              { width: '*', stack: [{ text: `Bitte überweisen Sie ${formatEuro(payable)} bis zum ${formatDate(row.due)}.` }, ...(own.iban ? [{ text: `${own.bank ? `${own.bank}, ` : ''}IBAN ${formatIban(own.iban)}, Verwendungszweck ${row.number ?? 'Rechnungsnummer'}`, margin: [0, 3, 0, 0] as [number, number, number, number] }] : [])] },
              ...(own.iban && row.number ? [{ width: 62, stack: [{ svg: qrSvg(giroCode({ name: own.name, iban: own.iban, bic: own.bic, amount: payable, text: row.number })), width: 58 }, { text: 'Zahlen mit Code', fontSize: 6.5, color: ink.muted }] }] : []),
            ], columnGap: 16, margin: [0, 12, 0, 0], unbreakable: true } as Content]
          : []
  const times = row.timesheet ? db.all<{ date: string; name: string; activity: string | null; text: string | null; minutes: number }>('SELECT w.date, u.name, a.name AS activity, w.text, w.minutes FROM workTimes w JOIN users u ON u.id = w.userId LEFT JOIN activities a ON a.code = w.activity WHERE w.invoiceId = ? ORDER BY w.date, w.id', [row.id]) : []
  const content: Content[] = [
    ...(row.status === 'draft' ? [{ text: 'ENTWURF', color: ink.muted, bold: true, margin: [0, 0, 0, 6] } as Content] : []),
    { text: `${values.anrede},`, margin: [0, 0, 0, 8] },
    { text: row.intro ?? '', margin: [0, 0, 0, 8] },
    { table: { headerRows: 1, widths: ['*', 66], dontBreakRows: true, body: [[{ text: 'Leistung', style: 'th' }, { text: 'Betrag in €', style: 'th', alignment: 'right' }], ...lines.map((l): TableCell[] => [lineCell(l), { text: formatCents(l.amount), alignment: 'right', noWrap: true }])] }, layout: plainTable },
    { unbreakable: true, margin: [0, 6, 0, 0], table: { widths: ['*', 66], body: [
      sumRow('Summe netto', row.net), sumRow(row.vatRate ? `Umsatzsteuer ${row.vatRate.toLocaleString('de-DE')} %` : 'Umsatzsteuer', row.vat), sumRow(row.kind === 'credit' ? 'Korrekturbetrag' : 'Rechnungsbetrag', row.gross, taken.length === 0),
      ...taken.flatMap((d) => [sumRow(`abzüglich Vorschuss ${d.number} vom ${formatDate(d.date)}, netto ${formatCents(d.net)} €, Umsatzsteuer ${formatCents(d.vat)} €`, -(d.net + d.vat))]),
      ...(taken.length ? [sumRow('Noch zu zahlen', payable, true)] : []),
    ] }, layout: 'noBorders' },
    ...(text ? [{ text: `${text}${client.vatId && taxCaseInfo[row.taxCase].kind === 'AE' ? ` Ihre USt-IdNr.: ${client.vatId}` : ''}`, margin: [0, 8, 0, 0] } as Content] : []),
    ...pay,
    { text: row.closing ?? '', margin: [0, 12, 0, 12] },
    { stack: ['Mit freundlichen Grüßen', { text: values.unterzeichner!, margin: [0, 10, 0, 0] }], unbreakable: true },
    ...(times.length ? [{ text: 'Leistungsnachweis', style: 'h2', pageBreak: 'before' } as Content, { table: { headerRows: 1, widths: [54, 90, '*', 40], body: [['Datum', 'Wer', 'Was', 'Dauer'].map((t, i) => ({ text: t, style: 'th', alignment: i === 3 ? 'right' : 'left' }) as TableCell), ...times.map((t): TableCell[] => [formatDate(t.date), t.name, [t.activity, t.text].filter(Boolean).join(': '), { text: formatMinutes(t.minutes), alignment: 'right' }]), [{ text: 'Summe', colSpan: 3, bold: true }, '', '', { text: formatMinutes(times.reduce((n, t) => n + t.minutes, 0)), alignment: 'right', bold: true }]] }, layout: plainTable } as Content] : []),
  ]
  return letterPdf(db, {
    to: recipientOf(row, client), date: row.date, subject: `${row.kind === 'invoice' ? row.title : names[row.kind]} ${row.number ?? ''}${source ? ` zur Rechnung ${source.number} vom ${formatDate(source.date)}` : ''}`.trim(),
    facts: [['Rechnungsnr.', row.number ?? 'Entwurf'], ['Mandant', String(client.number)], [row.kind === 'advance' ? 'Zeitraum' : 'Leistung', spanLabel(row.serviceFrom, row.serviceTo)], ...(row.kind === 'credit' ? [] : [['Fällig', formatDate(row.due)] as [string, string]])],
    content: { stack: content },
  })
}

/** The same invoice for machines, EN 16931. */
export function eInvoice(db: Db, row: InvoiceRow, client: Client): Invoice {
  const own = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const fees = clientFees(client)
  const to = recipientOf(row, client)
  const source = cancelled(db, row)
  const { kind, text } = taxCaseInfo[row.taxCase]
  return {
    type: row.kind === 'credit' ? 'correction' : row.kind, number: row.number ?? 'Entwurf', issueDate: row.date, periodStart: row.serviceFrom, periodEnd: row.serviceTo, dueDate: row.due, terms: row.kind === 'credit' ? null : `Zahlbar bis ${formatDate(row.due)}`,
    buyerReference: fees.reference || null, customerNumber: String(client.number), exemptionReason: text ?? null, prepaid: row.deducted,
    preceding: [...deductionsOf(db, row.id).map((d) => ({ number: d.number, date: d.date })), ...(source ? [source] : [])],
    seller: { name: own.name, contact: own.owner, street: own.street, zip: own.zip, city: own.city, country: 'DE', vatId: own.vatId, taxNumber: own.taxNumber, registerId: own.registerNumber, phone: own.phone, email: own.email },
    buyer: { name: to.name, contact: to.contact, street: to.street, zip: to.zip, city: to.city, country: to.country, vatId: client.vatId, email: fees.email || client.email },
    lines: linesOf(db, row.id).map((l) => ({ name: l.text, details: [l.law, l.detail].filter(Boolean).join(' · ') || null, quantity: row.kind === 'credit' ? -1 : 1, unit: 'C62', unitPrice: Math.abs(l.amount), tax: { kind, rate: row.vatRate } })),
    payment: row.kind === 'credit' ? { means: 'none' } : row.payment === 'debit' ? { means: 'debit', iban: client.iban, bic: client.bic, holder: client.name, mandate: fees.mandateRef, creditorId: feeSettings(db).creditorId } : { means: 'transfer', iban: own.iban, bic: own.bic, holder: own.name },
    note: `Gebühren nach der Steuerberatervergütungsverordnung (StBVV). ${row.intro ?? ''}`.trim(),
  }
}
