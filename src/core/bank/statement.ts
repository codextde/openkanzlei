import type { Cents } from '../money.ts'

/** One payment inside a collective booking. */
export interface Part {
  amount: Cents
  name: string | null
  iban: string | null
  text: string
  endToEndId: string | null
}

export interface StatementLine {
  /** Day of the booking. */
  date: string
  valueDate: string
  /** Positive: money came in. */
  amount: Cents
  name: string | null
  iban: string | null
  bic: string | null
  text: string
  /** What the bank calls it, e.g. "SEPA-Überweisung". */
  type: string | null
  /** Geschäftsvorfallcode, three digits. */
  code: string | null
  endToEndId: string | null
  mandateRef: string | null
  creditorId: string | null
  /** Reference of the bank, unique per booking where it exists. */
  bankRef: string | null
  /** Message or block id of our own file, when the bank books it as one sum. */
  batchId: string | null
  /** Charge inside the amount: returned debits, PayPal, card processors. */
  fee: Cents
  returned: boolean
  /** Why a payment came back, as the bank codes it: "AM04". */
  reason: string | null
  /** What was sent, when that was in another currency than the account; positive. */
  fxCurrency: string | null
  fxAmount: Cents | null
  parts: Part[]
}

export interface Statement {
  format: 'camt.052' | 'camt.053' | 'camt.054' | 'mt940' | 'csv' | 'pdf'
  iban: string | null
  bic: string | null
  /** Account as the file writes it, when it has no IBAN. */
  account: string | null
  currency: string
  number: string | null
  from: string | null
  to: string | null
  opening: Cents | null
  closing: Cents | null
  lines: StatementLine[]
  /** Announced bookings the bank has not made yet; they are left out. */
  pending: number
  /** Rows of a table in other currencies than the account, by currency; they are left out too. */
  other?: Record<string, number>
  /** Rows of a table with a day or an amount, but not both. */
  unread?: string[]
}

export class StatementError extends Error {}

export const emptyLine = { name: null, iban: null, bic: null, text: '', type: null, code: null, endToEndId: null, mandateRef: null, creditorId: null, bankRef: null, batchId: null, fee: 0, returned: false, reason: null, fxCurrency: null, fxAmount: null, parts: [] }

export const lineSum = (lines: Pick<StatementLine, 'amount'>[]): Cents => lines.reduce((sum, l) => sum + l.amount, 0)

/** Letters and digits only, umlauts written out: for comparing texts from different sources. */
export const plain = (text: string | null | undefined): string =>
  (text ?? '')
    .toUpperCase()
    .replace(/Ä/g, 'AE').replace(/Ö/g, 'OE').replace(/Ü/g, 'UE').replace(/ß|ẞ/g, 'SS')
    .normalize('NFD')
    .replace(/[^A-Z0-9]/g, '')

/** Equal for the same booking in two files, even in two formats. */
export const lineKey = (line: Pick<StatementLine, 'date' | 'amount' | 'text' | 'iban'>): string => [line.date, line.amount, plain(line.iban), plain(line.text).slice(0, 120)].join('|')

const missing = new Set(['NOTPROVIDED', 'NONREF', ''])
export const reference = (text: string | null | undefined): string | null => (missing.has((text ?? '').trim().toUpperCase()) ? null : text!.trim())
