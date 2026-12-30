import { checkInvoice } from '../../../../core/einvoice/legal.ts'
import { type EInvoice, looksLikeEInvoice, parseEInvoice } from '../../../../core/einvoice/parse.ts'
import { formatEuro } from '../../../../core/money.ts'
import { sameTax } from './direction.ts'
import { type Context, partnerOf } from './heuristics.ts'
import { ibansOf, mentions } from './parties.ts'
import type { Extract, Field, Reading, TaxLine } from './types.ts'

/** The structured part of a ZUGFeRD PDF, or the file itself when it is XML. */
export function xmlIn(attachments: Extract['attachments']): string | null {
  const named = attachments.filter((a) => /\.xml$/i.test(a.name)).sort((a, b) => Number(/factur-x|zugferd|xrechnung/i.test(b.name)) - Number(/factur-x|zugferd|xrechnung/i.test(a.name)))
  for (const a of named) {
    const xml = xmlText(a.bytes)
    if (looksLikeEInvoice(xml)) return xml
  }
  return null
}

export function xmlText(bytes: Uint8Array): string {
  const encoding = /encoding=["']([\w-]+)["']/i.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 120)))?.[1] ?? 'utf-8'
  try {
    return new TextDecoder(encoding).decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes)
  }
}

/** Every field of the XML is certain; what the law wants and is missing becomes a message. */
export function readEInvoice(xml: string, context: Context, pages: number): { reading: Reading; invoice: EInvoice } {
  const invoice = parseEInvoice(xml)
  const field = <T extends string | number>(value: T): Field<T> | undefined => (value === '' ? undefined : { value: (typeof value === 'string' ? value.slice(0, 300) : value) as T, sure: 1, from: 'xml' })
  const { self } = context
  const vatId = self.vatId?.replace(/\s/g, '')
  const debit = ['49', '59'].includes(invoice.payment.code)
  /** A number proves who it is, a name only makes it likely. */
  const me = (p: EInvoice['seller']) => ((vatId && p.vatId === vatId) || sameTax(p.taxNumber, self.taxNumber) ? 2 : mentions(p.name, self.name) && mentions(self.name, p.name) ? 1 : 0)
  const lead = me(invoice.seller) - me(invoice.buyer)
  const paidToMe = ibansOf(self).includes(invoice.payment.iban) && !debit
  const outgoing = lead === 0 ? paidToMe : lead > 0
  const comparable = Boolean((vatId && invoice.seller.vatId) || (self.taxNumber && invoice.seller.taxNumber))
  const other = outgoing ? invoice.buyer : invoice.seller
  const known = partnerOf(context.partners, outgoing ? 'customer' : 'supplier', { vatId: other.vatId, iban: outgoing || debit ? '' : invoice.payment.iban, taxNumber: other.taxNumber, name: other.name, email: other.email })
  const { totals } = invoice
  const taxes = invoice.taxes.map((t): TaxLine => ({ category: t.category, rate: t.rate, net: t.base, tax: t.tax }))
  const reading: Reading = {
    source: 'xml', kind: outgoing ? 'invoice_out' : 'invoice_in', unclear: lead === 0 && !paidToMe && !comparable ? 'issuer' : undefined, credit: invoice.credit || totals.gross < 0, partnerId: known?.id ?? null,
    fields: {
      partner: field(other.name), street: field(other.street), zip: field(other.zip), city: field(other.city), country: field(other.country), vatId: field(other.vatId), taxNumber: field(other.taxNumber), email: field(other.email),
      iban: outgoing || debit ? undefined : field(invoice.payment.iban), bic: outgoing || debit ? undefined : field(invoice.payment.bic), buyer: outgoing ? undefined : field(invoice.buyer.name), buyerVatId: outgoing ? undefined : field(invoice.buyer.vatId),
      number: field(invoice.number), date: field(invoice.issueDate), serviceDate: field(invoice.deliveryDate || invoice.periodStart || invoice.periodEnd), serviceEnd: field(invoice.deliveryDate ? '' : invoice.periodEnd), dueDate: field(invoice.dueDate),
      net: field(Math.abs(totals.net)), tax: field(Math.abs(totals.tax)), gross: field(Math.abs(totals.gross)), currency: field(invoice.currency), orderNumber: field(invoice.orderNumber),
    },
    taxes: (taxes.length > 0 ? taxes : [{ category: 'S', rate: totals.net ? Math.round((totals.tax / totals.net) * 100) : 0, net: totals.net, tax: totals.tax }]).map((t) => ({ ...t, net: Math.abs(t.net), tax: Math.abs(t.tax) })),
    lines: invoice.lines.slice(0, 500).map((l) => ({ text: l.name.slice(0, 300), net: l.net, category: l.category, rate: l.rate })),
    skonto: [...invoice.skonto].sort((a, b) => b.percent - a.percent)[0] ?? null, paid: debit ? 'debit' : invoice.payment.code === '10' ? 'cash' : ['48', '54', '55', '68'].includes(invoice.payment.code) ? 'card' : null,
    messages: checkInvoice(invoice), pages, profile: invoice.profile,
  }
  if (totals.prepaid) reading.messages.push({ level: 'warning', text: `Es sind ${formatEuro(totals.prepaid)} Anzahlung abgezogen. Bitte prüfen, welcher Teil schon gebucht ist.`, law: '§ 14 Abs. 5 UStG' })
  if (!outgoing && context.self.name && !partnerOf([{ id: 0, kind: 'supplier', ...context.self, email: null }], 'supplier', { vatId: invoice.buyer.vatId, name: invoice.buyer.name, iban: '', taxNumber: '', email: '' })) reading.messages.push({ level: 'warning', text: `Empfänger ist „${invoice.buyer.name}“, nicht ${context.self.name}.`, law: '§ 14 Abs. 4 Nr. 1 UStG' })
  return { reading, invoice }
}

/** The picture and the data of a hybrid invoice must say the same; for the tax office the data counts. */
export function compareWithPicture(reading: Reading, picture: Reading): void {
  const differs = (name: 'number' | 'iban', label: string) => {
    const a = reading.fields[name]
    const b = picture.fields[name]
    if (a && b && b.sure > 0.9 && a.value.replace(/\s/g, '').toLowerCase() !== b.value.replace(/\s/g, '').toLowerCase()) reading.messages.push({ level: 'warning', text: `${label} im PDF (${b.value}) und in den Rechnungsdaten (${a.value}) sind verschieden.` })
  }
  const a = reading.fields.gross
  const b = picture.fields.gross
  if (a && b && b.sure > 0.9 && a.value !== b.value) reading.messages.push({ level: 'error', text: `Das PDF zeigt ${formatEuro(b.value)}, die Rechnungsdaten sagen ${formatEuro(a.value)}. Maßgeblich sind die Daten.`, law: '§ 14 Abs. 1 UStG' })
  differs('number', 'Rechnungsnummer')
  differs('iban', 'IBAN')
  for (const [name, field] of Object.entries(picture.fields) as [keyof Reading['fields'], Field | undefined][]) {
    const mine = reading.fields[name]
    if (mine && field?.place && !mine.place) mine.place = field.place
  }
}
