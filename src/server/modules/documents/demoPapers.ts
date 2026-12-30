import type { Content } from 'pdfmake/interfaces'
import { buildCii } from '../../../core/einvoice/cii.ts'
import { embedZugferd } from '../../../core/einvoice/pdfa.ts'
import { formatDate } from '../../../core/dates.ts'
import { type Cents, formatCents, splitGross } from '../../../core/money.ts'
import type { Client } from '../../module.ts'
import { ink, renderPdf } from '../../pdf.ts'
import type { Partner } from '../ledger/service.ts'
import type { Reading } from './read/types.ts'

export type Issuer = Pick<Partner, 'name' | 'street' | 'zip' | 'city' | 'country' | 'vatId' | 'iban'> & { id?: number }
export interface Paper {
  from: Issuer
  to: Client
  number: string
  date: string
  dueDate: string | null
  /** Gross, or net when the recipient owes the tax. */
  amount: Cents
  rate: 19 | 7 | 0
  category: 'S' | 'AE' | 'K'
  items: { name: string; share: number }[]
  skonto?: { days: number; percent: number }
  paid?: 'debit'
  /** Written in English. */
  english?: boolean
  zugferd?: boolean
  /** Printed in dollars; amounts in euro when missing. */
  currency?: 'USD'
}

const words = {
  de: { title: 'Rechnung', number: 'Rechnungsnummer', date: 'Rechnungsdatum', service: 'Leistungsdatum', item: 'Bezeichnung', price: 'Betrag', net: 'Nettobetrag', tax: 'zzgl. 19 % USt', gross: 'Rechnungsbetrag', due: 'Zahlbar bis', debit: 'Der Betrag wird von Ihrem Konto abgebucht.' },
  en: { title: 'Invoice', number: 'Invoice number', date: 'Invoice date', service: 'Service date', item: 'Description', price: 'Amount', net: 'Subtotal', tax: 'VAT 0 %', gross: 'Total amount', due: 'Due date', debit: 'Your card has been charged.' },
}
const note = { S: null, AE: 'Reverse charge: VAT to be accounted for by the recipient. Steuerschuldnerschaft des Leistungsempfängers.', K: 'Steuerfreie innergemeinschaftliche Lieferung.' }

const partsOf = (p: Paper) => {
  const { net, tax } = p.category === 'S' ? splitGross(p.amount, p.rate) : { net: p.amount, tax: 0 }
  let left = net
  const items = p.items.map((item, i) => {
    const amount = i === p.items.length - 1 ? left : Math.round(net * item.share)
    left -= amount
    return { name: item.name, amount }
  })
  return { net, tax, items }
}

/** Letter of a supplier; each one looks a little different. */
export async function paperPdf(p: Paper, look: number): Promise<Uint8Array> {
  const t = words[p.english ? 'en' : 'de']
  const { net, tax, items } = partsOf(p)
  const money = (cents: Cents) => (p.currency ? `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}` : `${formatCents(cents)} €`)
  const colour = ['#23366f', '#7a3b1d', '#1f5a43', '#3a3a3a', '#6a2350'][look % 5]!
  const address = [p.from.street, `${p.from.country && p.from.country !== 'DE' ? '' : ''}${p.from.zip ?? ''} ${p.from.city ?? ''}`.trim()].filter(Boolean)
  const facts: [string, string][] = [[t.number, p.number], [t.date, formatDate(p.date)], [t.service, formatDate(p.date)]]
  const sums: [string, string][] = [[t.net, money(net)], ...(p.category === 'S' ? [[`zzgl. ${p.rate} % USt`, money(tax)] as [string, string]] : []), [t.gross, money(p.amount)]]
  const right = look % 2 === 0
  const content: Content = [
    { text: p.from.name, fontSize: 17, bold: true, color: colour, alignment: right ? 'right' : 'left' },
    { text: [p.from.name, ...address].join(' · '), fontSize: 6.5, color: ink.muted, margin: [0, 46, 0, 5] },
    { columns: [{ text: [p.to.name, p.to.contact ?? '', p.to.street ?? '', `${p.to.zip ?? ''} ${p.to.city ?? ''}`].filter(Boolean).join('\n'), fontSize: 10 }, { width: 200, table: { body: facts }, layout: 'noBorders' }] },
    { text: t.title, fontSize: 14, bold: true, margin: [0, 44, 0, 10] },
    { table: { headerRows: 1, widths: [24, '*', 80], body: [['Pos.', t.item, { text: t.price, alignment: 'right' }], ...items.map((item, i) => [String(i + 1), item.name, { text: money(item.amount), alignment: 'right' as const }])] }, layout: 'lightHorizontalLines' },
    { margin: [0, 12, 0, 0], table: { widths: ['*', 130, 80], body: sums.map(([label, value], i) => ['', { text: label, bold: i === sums.length - 1 }, { text: value, alignment: 'right' as const, bold: i === sums.length - 1 }]) }, layout: 'noBorders' },
    ...(note[p.category] ? [{ text: note[p.category]!, margin: [0, 14, 0, 0] } as Content] : []),
    { margin: [0, 18, 0, 0], text: p.paid ? t.debit : `${p.dueDate ? `${t.due} ${formatDate(p.dueDate)}.` : ''}${p.skonto ? ` Bei Zahlung innerhalb von ${p.skonto.days} Tagen ${p.skonto.percent} % Skonto.` : ''}` },
  ]
  const foot = [p.from.name, ...address, p.from.vatId && `USt-IdNr. ${p.from.vatId}`, !p.paid && p.from.iban && `IBAN ${p.from.iban.replace(/(.{4})/g, '$1 ').trim()}`].filter(Boolean).join(' · ')
  const pdf = await renderPdf({ content, footer: { text: foot, fontSize: 7, color: ink.muted, margin: [48, 10, 40, 0] } })
  if (!p.zugferd) return pdf
  const kind = p.category
  return embedZugferd(pdf, buildCii({
    type: 'invoice', number: p.number, issueDate: p.date, deliveryDate: p.date, dueDate: p.dueDate, skonto: p.skonto && [p.skonto], seller: { ...p.from }, buyer: { name: p.to.name, street: p.to.street, zip: p.to.zip, city: p.to.city, country: p.to.country, vatId: p.to.vatId },
    lines: items.map((item) => ({ name: item.name, quantity: 1, unit: 'H87', unitPrice: item.amount, tax: { kind, rate: p.rate } })), payment: { means: 'transfer', iban: p.from.iban, holder: p.from.name },
  }))
}

/** What the reader would have found, for papers whose content we know anyway. */
export function paperReading(p: Paper): { reading: Reading; text: string } {
  const { net, tax, items } = partsOf(p)
  const from = p.zugferd ? 'xml' : 'text'
  const sure = p.zugferd ? 1 : 0.95
  const field = <T extends string | number>(value: T | null | undefined) => (value ? { value, sure, from } as const : undefined)
  return {
    text: [p.from.name, p.from.street, `${p.from.zip ?? ''} ${p.from.city ?? ''}`, p.to.name, `Rechnung ${p.number}`, formatDate(p.date), ...items.map((i) => `${i.name} ${formatCents(i.amount)}`), `Rechnungsbetrag ${formatCents(p.amount)}`, note[p.category]].filter(Boolean).join('\n'),
    reading: {
      source: from, kind: 'invoice_in', credit: false, partnerId: p.from.id ?? null, skonto: p.skonto ?? null, paid: p.paid ?? null, messages: [], pages: 1, ...(p.zugferd && { profile: 'EN 16931' }),
      fields: {
        partner: field(p.from.name), street: field(p.from.street), zip: field(p.from.zip), city: field(p.from.city), country: field(p.from.country ?? 'DE'), vatId: field(p.from.vatId), iban: p.paid ? undefined : field(p.from.iban), buyer: field(p.to.name),
        number: field(p.number), date: field(p.date), serviceDate: field(p.date), dueDate: field(p.dueDate), net: field(net), tax: tax ? field(tax) : undefined, gross: field(p.amount), currency: field(p.currency ?? 'EUR'),
      },
      taxes: [{ category: p.category, rate: p.rate, net, tax }], lines: items.map((i) => ({ text: i.name, net: i.amount, category: p.category, rate: p.rate })),
    },
  }
}
