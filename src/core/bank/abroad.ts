import { isIban } from '../checks.ts'
import { cleanIban, isSepaIban } from '../einvoice/ids.ts'
import type { Cents } from '../money.ts'
import { el, type XmlValue, xml } from '../xml.ts'
import { type Address, sepaId, sepaText } from './sepa.ts'

/** Who pays the banks: everybody their own, only we, only the receiver. */
export type Charges = 'SHA' | 'OUR' | 'BEN'
/** What a payment outside of SEPA or in another currency names besides name, account and BIC. */
export interface Abroad {
  charges: Charges
  street: string
  zip: string
  city: string
  country: string
  /** Bank of the receiver when it has no BIC. */
  bank: { name: string; city: string; country: string } | null
}
export interface AbroadPayment {
  endToEndId: string
  amount: Cents
  currency: string
  name: string
  /** IBAN, or the number of the account where there is none. */
  account: string
  bic: string | null
  bank: Abroad['bank']
  address: Address
  charges: Charges
  text: string
}
export interface AbroadFile {
  messageId: string
  createdAt: string
  owner: { name: string; iban: string; bic: string | null; currency: string }
  groups: { id: string; date: string; collective: boolean; payments: AbroadPayment[] }[]
}

/** Currencies without cents (ISO 4217). */
const whole = new Set('BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF'.split(' '))
export const hasCents = (currency: string) => !whole.has(currency)

/** A payment that SEPA cannot carry: another currency, a country outside or an account without an IBAN. */
export const isAbroad = (currency: string, account: string): boolean => currency !== 'EUR' || !isIban(cleanIban(account)) || !isSepaIban(account)
/** IBAN or number without blanks and signs between. */
export const cleanAccount = (text: string) => text.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
const isBic = (bic: string) => /^[A-Z]{6}[A-Z2-9][A-NP-Z0-9]([A-Z0-9]{3})?$/.test(bic)
/** Countries that write their accounts as IBAN: there a number with a typing mistake is no other number. */
const looksLikeIban = (account: string) => /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(account)

/** What a bank would refuse; every sentence says what to enter. */
export function abroadProblems(p: { currency: string; amount: Cents; iban: string; bic: string | null; abroad: Abroad }): string[] {
  const { abroad, iban } = p
  const place = (x: { city: string; country: string } | null) => Boolean(x?.city.trim() && /^[A-Z]{2}$/.test(x.country))
  return [
    !iban ? 'Die Kontonummer oder IBAN fehlt.' : looksLikeIban(iban) && !isIban(iban) ? 'Die IBAN stimmt nicht. Bitte die Ziffern vergleichen.' : iban.length > 34 ? 'Die Kontonummer hat mehr als 34 Zeichen.' : '',
    p.bic ? (isBic(p.bic) ? '' : 'Der BIC hat 8 oder 11 Zeichen. Bitte vergleichen.') : abroad.bank?.name.trim() && place(abroad.bank) ? '' : 'Der BIC fehlt. Ohne BIC braucht die Bank Name, Ort und Land der Bank des Empfängers.',
    place(abroad) ? '' : 'Beim Empfänger fehlen Ort und Land.',
    hasCents(p.currency) || p.amount % 100 === 0 ? '' : `Beträge in ${p.currency} haben keine Nachkommastellen.`,
  ].filter(Boolean)
}

/** § 67 Abs. 2 Nr. 1 AWV: payments up to this sum need no report. */
export const reportFrom: Cents = 5_000_000
export const reportText = 'Zahlung über 50.000 € mit dem Ausland: Bitte der Bundesbank melden, wenn sie nicht Waren betrifft (§ 67 AWV), bis zum siebten Werktag des Folgemonats.'

/** Anlage 3 chapter 3.1: no umlauts, and signs a bank may refuse are written plainly. */
const plain = (text: string, max: number) =>
  sepaText(text.replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[*$%]/g, '.'), max)
const decimal = (cents: Cents, currency = 'EUR') => (hasCents(currency) ? `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, '0')}` : String(cents / 100))
const code = { SHA: 'SHAR', OUR: 'DEBT', BEN: 'CRED' } as const

const postal = (a: Address): XmlValue => el('PstlAdr', null, a.street?.trim() && el('StrtNm', null, plain(a.street, 70)), a.zip?.trim() && el('PstCd', null, plain(a.zip, 16)), el('TwnNm', null, plain(a.city ?? '', 35)), el('Ctry', null, a.country))
const name = (text: string, max = 70) => el('Nm', null, plain(text, max))
const counts = (list: AbroadPayment[]) => [el('NbOfTxs', null, list.length), el('CtrlSum', null, decimal(list.reduce((n, p) => n + p.amount, 0)))]

const transaction = (p: AbroadPayment): XmlValue =>
  el(
    'CdtTrfTxInf', null,
    el('PmtId', null, el('EndToEndId', null, sepaId(p.endToEndId))), el('PmtTpInf', null, el('SvcLvl', null, el('Cd', null, 'NURG'))),
    el('Amt', null, el('InstdAmt', { Ccy: p.currency }, decimal(p.amount, p.currency))), el('ChrgBr', null, code[p.charges]),
    el('CdtrAgt', null, el('FinInstnId', null, ...(p.bic ? [el('BICFI', null, p.bic)] : [name(p.bank?.name ?? ''), postal({ street: null, zip: null, city: p.bank?.city ?? '', country: p.bank?.country ?? '' })]))),
    el('Cdtr', null, name(p.name), postal(p.address)),
    el('CdtrAcct', null, el('Id', null, isIban(p.account) ? el('IBAN', null, p.account) : el('Othr', null, el('Id', null, p.account)))),
    p.text.trim() !== '' && el('RmtInf', null, el('Ustrd', null, plain(p.text, 140))),
  )

/** Payments abroad, pain.001.001.09 in the profile AXZ of the Deutsche Kreditwirtschaft (GBIC_5). */
export function abroadTransfers(file: AbroadFile): string {
  const { owner } = file
  const groups = file.groups.map((g) =>
    el(
      'PmtInf', null,
      el('PmtInfId', null, sepaId(g.id)), el('PmtMtd', null, 'TRF'), el('BtchBookg', null, String(g.collective)), ...counts(g.payments), el('ReqdExctnDt', null, el('Dt', null, g.date)),
      el('Dbtr', null, name(owner.name)), el('DbtrAcct', null, el('Id', null, el('IBAN', null, owner.iban)), el('Ccy', null, owner.currency)),
      el('DbtrAgt', null, el('FinInstnId', null, owner.bic ? el('BICFI', null, owner.bic) : el('Othr', null, el('Id', null, 'NOTPROVIDED')))),
      ...g.payments.map(transaction),
    ),
  )
  const head = el('GrpHdr', null, el('MsgId', null, sepaId(file.messageId)), el('CreDtTm', null, file.createdAt), ...counts(file.groups.flatMap((g) => g.payments)), el('InitgPty', null, name(owner.name)))
  return xml(el('Document', { xmlns: 'urn:iso:std:iso:20022:tech:xsd:pain.001.001.09' }, el('CstmrCdtTrfInitn', null, head, ...groups)))
}
