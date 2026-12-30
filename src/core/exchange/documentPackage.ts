import { el, xml, type XmlNode } from '../xml.ts'
import { documentNumber } from './datevBookings.ts'
import { withoutUmlauts } from './text.ts'

/** ZIP for the XML-Schnittstelle online: document.xml, one XML per booking proposal, the files themselves. Structure: docs/research/formats.md, section 3. */

export interface ProposalLine {
  /** Gross, positive. */
  amount: number
  account: string
  key: string | null
  rate: number
  text: string | null
  cost1: string | null
  cost2: string | null
}
export interface Proposal {
  side: 'payable' | 'receivable'
  date: string
  number: string | null
  dueDate: string | null
  deliveryDate: string | null
  partnerAccount: string
  partnerName: string
  partnerCity: string | null
  iban: string | null
  bic: string | null
  vatId: string | null
  lines: ProposalLine[]
}
export interface PackageDocument {
  guid: string
  fileName: string
  title: string | null
  /** Month the document belongs to, "2026-03". */
  month: string
  folder: string
  proposal: Proposal | null
}
export const packageLimits = { documents: 4999, bytes: 100 * 1024 * 1024, file: 20 * 1024 * 1024 }

const point = (cents: number) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`
const short = (text: string | null | undefined, max: number) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, max) || null
const node = (tag: string, value: string | null) => value !== null && value !== '' && el(tag, null, value)
const text30 = (p: Proposal, l: ProposalLine) => short(l.text, 30) ?? short(p.partnerName, 30)!

export function safeFileName(name: string, id: number): string {
  const dot = name.lastIndexOf('.')
  const base = withoutUmlauts(dot > 0 ? name.slice(0, dot) : name).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)
  return `${id}_${base || 'Beleg'}${dot > 0 ? name.slice(dot).toLowerCase().replace(/[^a-z0-9.]/g, '') : ''}`
}

export const proposalFile = (d: PackageDocument): string => `${d.fileName.replace(/\.[^.]+$/, '')}_Buchung.xml`

export function documentXml(documents: PackageDocument[], at: string, names: { client: number; consultant: number; clientName: string }): string {
  const property = (value: string, key: number) => el('property', { value, key })
  const extension = (type: string, attrs: Record<string, string>, ...children: XmlNode[]) => el('extension', { 'xsi:type': type, ...attrs }, ...children)
  return xml(
    el('archive', { xmlns: 'http://xml.datev.de/bedi/tps/document/v06.0', 'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance', 'xsi:schemaLocation': 'http://xml.datev.de/bedi/tps/document/v06.0 Document_v060.xsd', version: '6.0', generatingSystem: 'OpenKanzlei' },
      el('header', null, el('date', null, at.slice(0, 19)), node('description', short(`Belege ${names.clientName}`, 40)), node('consultantNumber', String(names.consultant)), node('clientNumber', String(names.client))),
      el('content', null, ...documents.map((d) =>
        el('document', { guid: d.guid }, node('description', short(d.title, 40)),
          d.proposal && extension(d.proposal.side === 'payable' ? 'accountsPayableLedger' : 'accountsReceivableLedger', { datafile: proposalFile(d) }, property(d.month, 1), property(short(d.folder, 40)!, 3)),
          extension('File', { name: d.fileName })))),
    ),
  )
}

export function proposalXml(p: Proposal, from: string): string {
  const number = documentNumber(p.number) || '0'
  const payable = p.side === 'payable'
  const vatId = p.vatId?.replace(/[^0-9A-Za-z]/g, '').slice(0, 15) || null
  // Order of the elements is fixed; empty ones are not allowed.
  const line = (l: ProposalLine) =>
    el(payable ? 'accountsPayableLedger' : 'accountsReceivableLedger', null,
      el('date', null, p.date), el('amount', null, point(l.amount)), el('accountNo', null, String(Number(l.account))), node('buCode', l.key), node('costCategoryId', short(l.cost1, 36)), node('costCategoryId2', short(l.cost2, 36)),
      el('tax', null, l.rate.toFixed(2)), el('information', null, short(l.text, 120) ?? short(p.partnerName, 120)!), el('currencyCode', null, 'EUR'), el('invoiceId', null, number), el('bookingText', null, text30(p, l)),
      node('vatId', vatId), node('iban', p.iban && /^[A-Z]{2}\d\d[A-Za-z0-9]{11,30}$/.test(p.iban) ? p.iban : null), node('swiftCode', p.bic && /^[A-Z]{6}[A-Z0-9]{2,5}$/.test(p.bic) ? p.bic : null),
      node('dueDate', p.dueDate), el('bpAccountNo', null, p.partnerAccount), node('deliveryDate', p.deliveryDate && p.deliveryDate <= p.date ? p.deliveryDate : null),
      node(payable ? 'supplierName' : 'customerName', short(p.partnerName, 50)), node(payable ? 'supplierCity' : 'customerCity', short(p.partnerCity, 30)))
  const total = p.lines.reduce((n, l) => n + l.amount, 0)
  return xml(
    el('LedgerImport', {
      xmlns: 'http://xml.datev.de/bedi/tps/ledger/v060', 'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance', 'xsi:schemaLocation': 'http://xml.datev.de/bedi/tps/ledger/v060 Belegverwaltung_online_ledger_import_v060.xsd', version: '6.0',
      generator_info: short(from, 40), generating_system: 'OpenKanzlei', xml_data: 'Kopie nur zur Verbuchung berechtigt nicht zum Vorsteuerabzug',
    }, el('consolidate', { consolidatedAmount: point(total), consolidatedDate: p.date, consolidatedInvoiceId: number, consolidatedCurrencyCode: 'EUR' }, ...p.lines.map(line))),
  )
}
