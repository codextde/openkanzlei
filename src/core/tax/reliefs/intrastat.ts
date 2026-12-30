import data from '../../../data/steuer/meldungen.json'
import { euCountries } from '../../einvoice/ids.ts'
import { addDays, endOfMonth, type IsoDate } from '../../dates.ts'
import { stateFormats } from '../../elster/taxnumber.ts'
import type { Cents } from '../../money.ts'
import { el, xml } from '../../xml.ts'
import { nextWorkday, type Place } from '../deadlines.ts'
import { wholeEuro } from './xmlRules.ts'

const rules = data.intrastat
export const natures: Record<string, string> = rules.natures
export const transports: Record<string, string> = rules.transports
/** Statistical value: needed when the year before was above this (guide 1.3.5). */
export const statisticalFrom: Record<Flow, number> = rules.statisticalValue
export const regionOf = (state: string): string => (rules.regions as Record<string, string>)[state] ?? ''
export const regions: Record<string, string> = Object.fromEntries(Object.entries(rules.regions).map(([state, code]) => [code, state]))

/** A: arrival, D: dispatch. */
export type Flow = 'A' | 'D'
export interface IntrastatLine {
  flow: Flow
  /** Eight digits of the goods list. */
  code: string
  description: string
  /** Member state the goods come from or go to. */
  state: string
  origin: string
  /** State of Germany: destination of an arrival, origin of a dispatch; 25 and 99 for goods that go or come from abroad. */
  region: string
  /** Net mass in kg, or the quantity when the goods list asks for a special unit. */
  mass: number | null
  units: number | null
  nature: string
  transport: string
  invoiced: Cents | null
  statistical: Cents | null
  /** Buyer of a dispatch. */
  vatId: string
}
export interface IntrastatSetup {
  /** State of the tax office. */
  state: string
  taxNumber: string
  /** Three digits, given by the statistics office. */
  branch: string
  phone: string
  email: string
  /** Statistical value needed for this direction. */
  statistical: Record<Flow, boolean>
  /** Number of the firm when it reports for the client. */
  agentId: string
  /** Defaults for new lines. */
  transport: string
  nature: string
  region: string
  origin: string
}
export const emptySetup = (state: string): IntrastatSetup => ({ state, taxNumber: '', branch: '000', phone: '', email: '', statistical: { A: false, D: false }, agentId: '', transport: '3', nature: '11', region: regionOf(state), origin: 'DE' })

/** ELSTER writes the number with 13 digits, the statistics office wants it as the state writes it. */
function stateNumber(digits: string, state: string): string {
  const format = stateFormats.find((s) => s.land === state)
  if (digits.length !== 13 || !format) return digits
  const office = [...digits.slice(format.elsterPrefix.length, 4)]
  const rest = [...digits.slice(5)]
  return [...format.format.replace(/[^0FBUP]/g, '')].map((letter) => (letter === '0' ? '0' : letter === 'F' ? office.shift() : rest.shift())).join('')
}
/** State of the tax office, tax number with eleven digits (a zero is added to ten), branch. */
export const reporterId = (s: Pick<IntrastatSetup, 'state' | 'taxNumber' | 'branch'>): string => {
  const digits = stateNumber(s.taxNumber.replace(/\D/g, ''), s.state)
  return `${regionOf(s.state)}${digits.length === 10 ? `${digits}0` : digits}${s.branch.replace(/\D/g, '').padStart(3, '0')}`
}
export const setupProblems = (s: IntrastatSetup): string[] => [
  ...(/^\d{16}$/.test(reporterId(s)) ? [] : ['Steuernummer der Umsatzsteuer mit zehn oder elf Ziffern']), ...(!s.agentId || /^\d{16}$/.test(s.agentId) ? [] : ['Kennnummer der Kanzlei mit 16 Ziffern']),
]
const sales = ['11', '12', '31', '32']
/** Kinds of business with an invoice amount, record description of .CORE version 6. */
const invoiced = ['11', '12', '31', '32', '33', '51', '52', '71', '81', '91', '99']
const member = (code: string) => code === 'XI' || (euCountries.includes(code) && code !== 'DE')

export function lineProblems(l: IntrastatLine, s: Pick<IntrastatSetup, 'statistical'>): string[] {
  const out: string[] = []
  if (!/^\d{8}$/.test(l.code)) out.push('Warennummer mit 8 Ziffern')
  if (!member(l.state)) out.push(l.flow === 'A' ? 'Versendungsmitgliedstaat, ein EU-Staat' : 'Bestimmungsmitgliedstaat, ein EU-Staat')
  if (!/^[A-Z]{2}$/.test(l.origin)) out.push('Ursprungsland')
  if (l.mass === null && l.units === null) out.push('Eigenmasse in kg oder Menge in der besonderen Maßeinheit')
  if (!natures[l.nature]) out.push('Art des Geschäfts')
  else if (l.flow === 'A' && l.nature === '71') out.push('Art des Geschäfts 71 gibt es nur bei der Versendung')
  if (!transports[l.transport]) out.push('Verkehrszweig')
  if (l.flow === 'D' && !/^(?:[A-Z]{2})[A-Za-z0-9*+]{2,12}$/.test(l.vatId)) out.push('USt-IdNr. des Empfängers')
  if (l.flow === 'A' ? !regions[l.region] && l.region !== '25' : l.origin === 'DE' ? !regions[l.region] : l.region !== '99') out.push(l.flow === 'A' ? 'Bestimmungsregion' : l.origin === 'DE' ? 'Ursprungsregion' : 'Ursprungsregion 99, weil die Ware aus dem Ausland stammt')
  if (invoiced.includes(l.nature) && l.invoiced === null) out.push('Rechnungsbetrag')
  if (l.statistical === null && (s.statistical[l.flow] || !sales.includes(l.nature))) out.push('Statistischer Wert')
  return out
}

/** Tenth working day after the month, guide 1.6. */
export function intrastatDue(month: string, place: Place): IsoDate {
  let day = endOfMonth(`${month}-01`)
  for (let n = 0; n < 10; n++) day = nextWorkday(addDays(day, 1), place)
  return day
}

/** Movements with the same marks go into one line (guide 3.2). */
export function groupLines<T extends IntrastatLine>(lines: T[]): T[] {
  const out = new Map<string, T>()
  const add = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0))
  for (const l of lines) {
    const key = [l.flow, l.code, l.state, l.origin, l.region, l.nature, l.transport, l.vatId, l.units === null].join('|')
    const old = out.get(key)
    out.set(key, old ? { ...old, mass: add(old.mass, l.mass), units: add(old.units, l.units), invoiced: add(old.invoiced, l.invoiced), statistical: add(old.statistical, l.statistical) } : l)
  }
  return [...out.values()]
}
const ordered = (lines: IntrastatLine[]) => lines.toSorted((a, b) => a.flow.localeCompare(b.flow))
const whole = (n: number | null) => (n === null ? '' : String(Math.round(n)))
const euros = (n: Cents | null) => (n === null ? '' : String(wholeEuro(n)))
const clean = (text: string) => text.replace(/[;"\r\n]+/g, ' ').trim()

export interface Sender {
  name: string
  street: string
  zip: string
  city: string
}
/** INSTAT/XML after schema 6.2, interface description of October 2025. */
export function instatXml(i: { setup: IntrastatSetup; sender: Sender; agent?: Sender; month: string; lines: IntrastatLine[]; now: string }): { name: string; xml: string } {
  const [date, time] = i.now.split('T') as [string, string]
  const id = `INTRA-${i.month.replace('-', '')}-${date.replaceAll('-', '')}-${time.slice(0, 5).replace(':', '')}`
  const stamp = () => el('DateTime', null, el('date', null, date), el('time', null, time.slice(0, 8)))
  const me = reporterId(i.setup)
  const address = (s: Sender, contact: boolean) => el('Address', null, el('streetName', null, s.street), el('postalCode', null, s.zip), el('cityName', null, s.city), contact && i.setup.phone && el('phoneNumber', null, i.setup.phone), contact && i.setup.email && el('e-mail', null, i.setup.email))
  const party = (type: string, role: string, number: string, s: Sender, contact = false) => el('Party', { partyType: type, partyRole: role }, el('partyId', null, number), el('partyName', null, s.name), address(s, contact))
  let item = 0
  const flows = [...new Set(ordered(i.lines).map((l) => l.flow))]
  const root = el('INSTAT', null, el('Envelope', null,
    el('envelopeId', null, id), stamp(), party('CC', 'receiver', '00', { name: 'Statistisches Bundesamt', street: 'Gustav-Stresemann-Ring 11', zip: '65189', city: 'Wiesbaden' }),
    ...(i.agent && i.setup.agentId ? [party('TDP', 'sender', i.setup.agentId, i.agent, true), party('PSI', 'PSI', me, i.sender)] : [party('PSI', 'sender', me, i.sender, true)]),
    el('testIndicator', null, 'false'), el('softwareUsed', null, 'OpenKanzlei'),
    ...flows.map((flow, n) => el('Declaration', null, el('declarationId', null, String(n + 1)), stamp(), el('referencePeriod', null, i.month), el('PSIId', null, me), el('Function', null, el('functionCode', null, 'O'), el('previousDeclarationId')), el('declarationTypeCode'), el('flowCode', null, flow), el('currencyCode', null, 'EUR'),
      ...i.lines.filter((l) => l.flow === flow).map((l) => el('Item', null, el('itemNumber', null, String(++item)), el('CN8', null, el('CN8Code', null, l.code), el('SUCode')), el('goodsDescription', null, clean(l.description)), el('MSConsDestCode', null, l.state), el('countryOfOriginCode', null, l.origin),
        l.units === null ? el('netMass', null, whole(l.mass)) : el('quantityInSU', null, whole(l.units)), l.invoiced !== null && el('invoicedAmount', null, euros(l.invoiced)), l.statistical !== null && el('statisticalValue', null, euros(l.statistical)), l.flow === 'D' && el('partnerId', null, l.vatId),
        el('NatureOfTransaction', null, el('natureOfTransactionACode', null, l.nature[0]!), el('natureOfTransactionBCode', null, l.nature[1]!)), el('modeOfTransportCode', null, l.transport), el('regionCode', null, l.region)))))))
  return { name: `${id}.xml`, xml: xml(root) }
}

/** Import file for the form of IDEV: standard filter with 16 columns, without a head line. */
export const idevCsv = (month: string, lines: IntrastatLine[]): string => ordered(lines).map((l) => [
  l.flow === 'A' ? 'E' : 'V', month.slice(5), l.nature, l.transport, l.flow === 'A' ? l.state : '', l.flow === 'D' ? l.state : '', l.flow === 'A' ? l.region : '', l.flow === 'D' ? l.region : '', l.origin, l.code, clean(l.description).slice(0, 80),
  l.units === null ? whole(l.mass) : '', whole(l.units), euros(l.invoiced), euros(l.statistical), l.flow === 'D' ? l.vatId : '',
].join(';')).map((row) => `${row}\r\n`).join('')

const coreHead = 'BerichtseinheitID;DrittmelderID;Bezugsjahr;Satzart;Bezugsmonat;Verkehrsrichtung;Belegnummer;Geschaeftsart;Verkehrszweig;Warenbezeichnung;Warennummer;Versendungsmitgliedstaat;Ursprungsland;Bestimmungsregion;Bestimmungsmitgliedstaat;Ursprungsregion;Eigenmasse;Rechnungsbetrag;StatistischerWert;MengeInBesondererME;UStIdNrEmpfaenger'
/** CSV of eSTATISTIK.core, record description version 6, with a head line for the assignment of the columns there. */
export function coreCsv(setup: IntrastatSetup, month: string, lines: IntrastatLine[]): string {
  const base = [reporterId(setup), setup.agentId, month.slice(0, 4)]
  const rows = ordered(lines).map((l, n) => [
    ...base, 'W', month.slice(5), l.flow === 'A' ? 'E' : 'V', n + 1, l.nature, l.transport, clean(l.description).slice(0, 105), l.code, l.flow === 'A' ? l.state : '', l.origin, l.flow === 'A' ? l.region : '', l.flow === 'D' ? l.state : '', l.flow === 'D' ? l.region : '',
    l.units === null ? whole(l.mass) : '', euros(l.invoiced), euros(l.statistical), whole(l.units), l.flow === 'D' ? l.vatId : '',
  ].join(';'))
  return [coreHead, ...rows].map((row) => `${row}\r\n`).join('')
}
