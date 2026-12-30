import type { Cents } from '../../money.ts'

export const platforms = { amazon: 'Amazon', ebay: 'eBay', paypal: 'PayPal', shopify: 'Shopify Payments' } as const
export type Platform = keyof typeof platforms

export const rowTypes = {
  sale: 'Verkäufe',
  refund: 'Erstattungen',
  fee: 'Verkaufsgebühren',
  payment: 'Zahlungsgebühren',
  shipping: 'Versand',
  ads: 'Werbung',
  reserve: 'Einbehalt',
  tax: 'Steuer, die der Marktplatz abführt',
  other: 'Sonstiges',
} as const
export type RowType = keyof typeof rowTypes

export interface SettlementRow {
  type: RowType
  date: string
  /** Positive: credited to the seller. */
  amount: Cents
  label: string
  order: string | null
  /** Id of the transaction on the platform, where it has one. */
  ref: string | null
  country: string | null
  /** VAT rate, when the file shows the tax. */
  rate: number | null
  /** The marketplace owes the tax on this sale (§ 3 Abs. 3a UStG). */
  marketTax: boolean
}
/** Money that left the account of the platform; negative: money that came in and is no sale. */
export interface Payout {
  date: string
  amount: Cents
  ref?: string | null
  /** collected: the platform took it from the bank account of the seller. exchange: moved from or to the balance in another currency. */
  kind?: 'collected' | 'exchange'
  /** For an exchange out of a foreign balance: what arrived in euros. */
  euro?: Cents
}
export const payoutNames = { payout: 'Auszahlung', collected: 'Einzug vom Bankkonto', exchange: 'Umrechnung' } as const
export interface Settlement {
  platform: Platform
  payoutId: string
  /** Day of the payout. */
  date: string
  from: string
  to: string
  currency: string
  /** What the platform says it paid, or the change of the balance. */
  total: Cents
  rows: SettlementRow[]
  payouts: Payout[]
}
export interface ReadResult {
  platform: Platform
  settlements: Settlement[]
  /** open: not paid out or not finished yet. memo: does not touch the balance. unreadable: no date or amount. */
  skipped: { reason: 'open' | 'memo' | 'unreadable'; count: number }[]
}
/** The message is meant for the person who chose the file. */
export class SettlementError extends Error {}

/** Amounts in two currencies must never be added up. */
export function oneCurrency(s: Pick<Settlement, 'payoutId' | 'currency'>, currency: string): void {
  if (currency && currency !== s.currency) throw new SettlementError(`Die Auszahlung ${s.payoutId} mischt ${s.currency} und ${currency}. So lässt sie sich nicht lesen. Bitte laden Sie die Datei für jede Währung einzeln herunter.`)
}
