import type { Cents } from '../money.ts'
import { el, type XmlValue, xml } from '../xml.ts'

export interface Address {
  street: string | null
  zip: string | null
  city: string | null
  country: string | null
}
export interface SepaParty {
  name: string
  iban: string
  bic?: string | null
  address?: Address | null
}
export interface SepaPayment extends SepaParty {
  endToEndId: string
  amount: Cents
  text: string
  /** Direct debits only. */
  mandate?: { ref: string; date: string }
}
export interface SepaGroup {
  id: string
  /** Execution day of transfers, due day of direct debits. */
  date: string
  /** One sum on the statement instead of single bookings. */
  collective: boolean
  /** SALA for wages: the bank hides the single amounts. */
  category?: 'SALA' | null
  scheme?: 'CORE' | 'B2B'
  sequence?: 'FRST' | 'RCUR' | 'OOFF' | 'FNAL'
  payments: SepaPayment[]
}
export interface SepaFile {
  messageId: string
  /** ISO time with zone. */
  createdAt: string
  owner: SepaParty
  creditorId?: string | null
  groups: SepaGroup[]
}

const decimal = (cents: Cents) => `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, '0')}`

/** Characters German banks must accept (Anlage 3 DFÜ-Abkommen, chapter 2.1); others are written plainly. */
export function sepaText(text: string, max: number): string {
  return text
    .replace(/[–—‐‑]/g, '-').replace(/[„“”"‚‘’`´]/g, "'").replace(/€/g, 'EUR').replace(/[;_|]/g, ',')
    .replace(/[^\u0000-\u007eÄÖÜäöüß]/g, (c) => c.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))
    .replace(/[^A-Za-z0-9 ':?,\-(+.)/ÄÖÜäöüß&*$%]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim()
}

/** Ids allow the basic set only, no slash at either end and no double one. */
export const sepaId = (text: string): string =>
  sepaText(text, 200)
    .replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[&*$%]/g, '.').replace(/\/{2,}/g, '/')
    .slice(0, 35)
    .replace(/^[/\s]+|[/\s]+$/g, '') || 'NOTPROVIDED'

/** "Industriestraße 8 a" -> street and number. */
export function splitStreet(street: string): { street: string; number: string | null } {
  const match = street.trim().match(/^(.*\D)\s+(\d+\s*[a-z]?(?:\s*[-/]\s*\d+\s*[a-z]?)?)$/i)
  return match ? { street: match[1]!.trim(), number: match[2]!.replace(/\s+/g, '') } : { street: street.trim(), number: null }
}

/** Structured address; town and country are the least a bank accepts. */
function address(a: Address | null | undefined): XmlValue {
  if (!a?.city || !a.country) return null
  const { street, number } = splitStreet(a.street ?? '')
  return el('PstlAdr', null, street && el('StrtNm', null, sepaText(street, 70)), number && el('BldgNb', null, number.slice(0, 16)), a.zip && el('PstCd', null, sepaText(a.zip, 16)), el('TwnNm', null, sepaText(a.city, 35)), el('Ctry', null, a.country))
}
const account = (tag: string, iban: string) => el(tag, null, el('Id', null, el('IBAN', null, iban)))
const agent = (tag: string, bic: string | null | undefined) => el(tag, null, el('FinInstnId', null, bic ? el('BICFI', null, bic) : el('Othr', null, el('Id', null, 'NOTPROVIDED'))))
const name = (text: string) => el('Nm', null, sepaText(text, 70))
const total = (list: SepaPayment[]) => list.reduce((n, p) => n + p.amount, 0)
const counts = (list: SepaPayment[]) => [el('NbOfTxs', null, list.length), el('CtrlSum', null, decimal(total(list)))]

function header(file: SepaFile): XmlValue {
  const all = file.groups.flatMap((g) => g.payments)
  return el('GrpHdr', null, el('MsgId', null, sepaId(file.messageId)), el('CreDtTm', null, file.createdAt), ...counts(all), el('InitgPty', null, name(file.owner.name)))
}
const text = (p: SepaPayment) => p.text.trim() !== '' && el('RmtInf', null, el('Ustrd', null, sepaText(p.text, 140)))

/** Credit transfers, pain.001.001.09 in the profile of the Deutsche Kreditwirtschaft (GBIC_5). */
export function creditTransfers(file: SepaFile): string {
  const groups = file.groups.map((g) =>
    el(
      'PmtInf', null,
      el('PmtInfId', null, sepaId(g.id)), el('PmtMtd', null, 'TRF'), el('BtchBookg', null, String(g.collective)), ...counts(g.payments),
      el('PmtTpInf', null, el('SvcLvl', null, el('Cd', null, 'SEPA')), g.category && el('CtgyPurp', null, el('Cd', null, g.category))),
      el('ReqdExctnDt', null, el('Dt', null, g.date)),
      el('Dbtr', null, name(file.owner.name)), account('DbtrAcct', file.owner.iban), agent('DbtrAgt', file.owner.bic), el('ChrgBr', null, 'SLEV'),
      ...g.payments.map((p) =>
        el('CdtTrfTxInf', null, el('PmtId', null, el('EndToEndId', null, sepaId(p.endToEndId))), el('Amt', null, el('InstdAmt', { Ccy: 'EUR' }, decimal(p.amount))), p.bic && agent('CdtrAgt', p.bic), el('Cdtr', null, name(p.name), address(p.address)), account('CdtrAcct', p.iban), text(p)),
      ),
    ),
  )
  return xml(el('Document', { xmlns: 'urn:iso:std:iso:20022:tech:xsd:pain.001.001.09' }, el('CstmrCdtTrfInitn', null, header(file), ...groups)))
}

/** Direct debits, pain.008.001.08 (GBIC_5). CORE and B2B never share a file. */
export function directDebits(file: SepaFile): string {
  const groups = file.groups.map((g) =>
    el(
      'PmtInf', null,
      el('PmtInfId', null, sepaId(g.id)), el('PmtMtd', null, 'DD'), el('BtchBookg', null, String(g.collective)), ...counts(g.payments),
      el('PmtTpInf', null, el('SvcLvl', null, el('Cd', null, 'SEPA')), el('LclInstrm', null, el('Cd', null, g.scheme ?? 'CORE')), el('SeqTp', null, g.sequence ?? 'RCUR')),
      el('ReqdColltnDt', null, g.date),
      el('Cdtr', null, name(file.owner.name)), account('CdtrAcct', file.owner.iban), agent('CdtrAgt', file.owner.bic), el('ChrgBr', null, 'SLEV'),
      el('CdtrSchmeId', null, el('Id', null, el('PrvtId', null, el('Othr', null, el('Id', null, file.creditorId), el('SchmeNm', null, el('Prtry', null, 'SEPA')))))),
      ...g.payments.map((p) =>
        el('DrctDbtTxInf', null, el('PmtId', null, el('EndToEndId', null, sepaId(p.endToEndId))), el('InstdAmt', { Ccy: 'EUR' }, decimal(p.amount)),
          el('DrctDbtTx', null, el('MndtRltdInf', null, el('MndtId', null, sepaId(p.mandate!.ref)), el('DtOfSgntr', null, p.mandate!.date))),
          agent('DbtrAgt', p.bic), el('Dbtr', null, name(p.name), address(p.address)), account('DbtrAcct', p.iban), text(p)),
      ),
    ),
  )
  return xml(el('Document', { xmlns: 'urn:iso:std:iso:20022:tech:xsd:pain.008.001.08' }, el('CstmrDrctDbtInitn', null, header(file), ...groups)))
}

/** GiroCode: text of the QR code after EPC069-12, version 002. */
export function giroCode(p: { name: string; iban: string; bic?: string | null; amount: Cents; text: string }): string {
  return ['BCD', '002', '1', 'SCT', p.bic ?? '', sepaText(p.name, 70), p.iban, `EUR${decimal(p.amount)}`, '', '', sepaText(p.text, 140)].join('\n')
}
