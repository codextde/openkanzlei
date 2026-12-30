import { type Cents, splitGross } from '../money.ts'
import type { Split } from './lines.ts'

type PerChart = { skr03: string; skr04: string }
const both = (skr03: string, skr04: string): PerChart => ({ skr03, skr04 })

export interface CashAccounts {
  transit: string
  /** Cash too much and too little when counting. */
  surplus: string
  shortage: string
  /** Until somebody knows what it was. */
  unclear: string
  privateIn: string
  privateOut: string
  fees: string
}
export const cashAccounts: Record<'skr03' | 'skr04', CashAccounts> = {
  skr03: { transit: '1360', surplus: '2709', shortage: '2309', unclear: '1590', privateIn: '1890', privateOut: '1800', fees: '4970' },
  skr04: { transit: '1460', surplus: '4839', shortage: '6969', unclear: '1370', privateIn: '2180', privateOut: '2100', fees: '6855' },
}

const revenue: Record<string, PerChart> = { 19: both('8400', '4400'), 7: both('8300', '4300'), 0: both('8200', '4200'), exempt: both('8100', '4100'), zero: both('8290', '4290'), small: both('8195', '4185') }
const advance: Record<string, PerChart> = { 19: both('1718', '3272'), 7: both('1711', '3260'), 0: both('1710', '3250') }

/** Business cases of a till closing after annex C of the DSFinV-K. `ask`: a person should look at it. */
export const caseTypes = {
  Umsatz: { label: 'Umsatz', to: 'revenue' },
  Aufschlag: { label: 'Aufschlag', to: 'revenue' },
  Rabatt: { label: 'Rabatt', to: 'revenue' },
  Pfand: { label: 'Pfand', to: 'revenue' },
  PfandRueckzahlung: { label: 'Pfandrückzahlung', to: 'revenue' },
  TrinkgeldAG: { label: 'Trinkgeld für den Betrieb', to: 'revenue' },
  TrinkgeldAN: { label: 'Trinkgeld für das Personal', to: both('1590', '1370') },
  EinzweckgutscheinKauf: { label: 'Einzweckgutscheine verkauft', to: 'revenue' },
  EinzweckgutscheinEinloesung: { label: 'Einzweckgutscheine eingelöst', to: 'revenue' },
  MehrzweckgutscheinKauf: { label: 'Gutscheine verkauft', to: both('1796', '3786') },
  MehrzweckgutscheinEinloesung: { label: 'Gutscheine eingelöst', to: both('1796', '3786') },
  Anzahlungseinstellung: { label: 'Anzahlung erhalten', to: 'advance' },
  Anzahlungsaufloesung: { label: 'Anzahlung verrechnet', to: 'advance' },
  Forderungsentstehung: { label: 'Verkauf auf Rechnung', to: both('1410', '1210'), ask: true },
  Forderungsaufloesung: { label: 'Rechnung bezahlt', to: both('1410', '1210'), ask: true },
  // What staff pay on top of a benefit in kind; since version 3.0.
  ZuzahlungSachbezug: { label: 'Zuzahlung zum Sachbezug', to: 'revenue', ask: true },
  ZuschussEcht: { label: 'Zuschuss', to: both('2709', '4839'), ask: true },
  ZuschussUnecht: { label: 'Zuschuss zum Verkauf', to: 'revenue', ask: true },
  Geldtransit: { label: 'Geldtransit', to: both('1360', '1460') },
  Privateinlage: { label: 'Privateinlage', to: both('1890', '2180') },
  Privatentnahme: { label: 'Privatentnahme', to: both('1800', '2100') },
  Lohnzahlung: { label: 'Lohn bar ausgezahlt', to: both('1755', '3790') },
  Einzahlung: { label: 'Einzahlung', to: both('1590', '1370'), ask: true },
  Auszahlung: { label: 'Auszahlung', to: both('1590', '1370'), ask: true },
  DifferenzSollIst: { label: 'Kassendifferenz', to: 'difference' },
  /** Repeats the money that is already there: never booked. */
  Anfangsbestand: { label: 'Anfangsbestand', to: 'nothing' },
} as const satisfies Record<string, { label: string; to: PerChart | 'revenue' | 'advance' | 'difference' | 'nothing'; ask?: boolean }>
export type CaseType = keyof typeof caseTypes
export const isCaseType = (text: string): text is CaseType => Object.hasOwn(caseTypes, text)

export const paymentTypes = { Bar: 'Bar', ECKarte: 'EC-Karte', Kreditkarte: 'Kreditkarte', ElZahlungsdienstleister: 'Zahlungsdienst', Guthabenkarte: 'Guthabenkarte', Unbar: 'Unbar', Keine: 'Ohne Zahlung' } as const
export type PaymentType = keyof typeof paymentTypes
/** The official examples write „keine“ where the specification says „Keine“. */
export const paymentTypeOf = (text: string): PaymentType | undefined => (Object.keys(paymentTypes) as PaymentType[]).find((t) => t.toLowerCase() === text.toLowerCase())

export interface SalesCase {
  type: CaseType
  name: string | null
  /** VAT key of the DSFinV-K: 1 standard, 2 reduced, 5 not taxable, 6 exempt, 7 unknown, 8 zero rate for solar. */
  key: number | null
  rate: number
  gross: Cents
  net: Cents
  tax: Cents
}
export interface Payment {
  type: PaymentType
  name: string
  amount: Cents
}

/** A case typed in by hand; revenue with a rate gets the key of the DSFinV-K. */
export const salesCase = (type: CaseType, gross: Cents, rate = 0): SalesCase => ({ type, name: null, key: rate === 19 ? 1 : rate === 7 ? 2 : 5, rate, gross, ...splitGross(gross, rate) })

export function accountFor(c: Pick<SalesCase, 'type' | 'key' | 'rate' | 'gross'>, chart: 'skr03' | 'skr04', smallBusiness: boolean): string | null {
  const { to } = caseTypes[c.type]
  if (to === 'nothing') return null
  if (to === 'difference') return cashAccounts[chart][c.gross > 0 ? 'surplus' : 'shortage']
  if (typeof to === 'object') return to[chart]
  if (to === 'advance') return (advance[c.rate] ?? null)?.[chart] ?? null
  if (smallBusiness) return revenue.small![chart]
  if (c.key === 7) return null
  return (c.key === 6 ? revenue.exempt : c.key === 8 ? revenue.zero : revenue[c.rate])?.[chart] ?? null
}

/** Rate a person sees and the account chosen before for this case. */
export const caseKey = (c: Pick<SalesCase, 'type' | 'key' | 'rate'>): string => `${c.type}|${c.key ?? ''}|${c.rate}`
export const caseLabel = (c: Pick<SalesCase, 'type' | 'rate' | 'name'>): string => `${c.name || caseTypes[c.type].label}${c.rate ? ` ${c.rate.toLocaleString('de-DE')} %` : ''}`

const isCash = (p: Payment) => p.type === 'Bar'
export const cashOf = (payments: Payment[]): Cents => payments.filter(isCash).reduce((n, p) => n + p.amount, 0)

/** What a closing does to the cash book: every case with its full amount, then what was not paid in cash goes out again. */
export function reportSplits(cases: SalesCase[], payments: Payment[], accounts: { of: (c: SalesCase) => { account: string | null; taxKey: string | null }; cards: string }): Split[] {
  const sales = cases.filter((c) => c.gross !== 0 && caseTypes[c.type].to !== 'nothing').map((c) => ({ ...accounts.of(c), amount: c.gross, text: caseLabel(c) }))
  const cards = payments.filter((p) => !isCash(p) && p.amount !== 0).map((p) => ({ account: accounts.cards, taxKey: null, amount: -p.amount, text: `${p.name || paymentTypes[p.type]}, nicht bar` }))
  return [...sales, ...cards]
}

/** Cases that move money, compared with the payments. The opening stock is in both or in neither. */
export function reportDifference(cases: SalesCase[], payments: Payment[]): Cents {
  return payments.reduce((n, p) => n + p.amount, 0) - cases.reduce((n, c) => n + c.gross, 0)
}
