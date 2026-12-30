import type { Cents } from '../../../../core/money.ts'
import type { DocumentKind } from '../../files/service.ts'

/** Reading failed for a reason the user should know. */
export class ReadError extends Error {}

/** A piece of text on a page, in points from the top left corner. */
export interface TextItem {
  text: string
  x: number
  y: number
  w: number
  h: number
  /** 1 for text of a PDF, the confidence of the recognition for a scan. */
  sure: number
}
export interface PageText {
  width: number
  height: number
  items: TextItem[]
}
export interface Extract {
  pages: PageText[]
  count: number
  attachments: { name: string; bytes: Uint8Array }[]
  /** Names the file gives its pages, when somebody read all of it. */
  labels?: string[]
  /** At least one page was read from its picture. */
  ocr: boolean
}

/** Where a value stands, as shares of the page: [left, top, width, height]. */
export interface Place {
  page: number
  box: [number, number, number, number]
}
export type FieldSource = 'xml' | 'text' | 'ocr' | 'ai' | 'person' | 'client' | 'master' | 'sum'
export interface Field<T = string> {
  value: T
  /** 0 to 1. Below `sureEnough` the field is marked for checking. */
  sure: number
  from: FieldSource
  place?: Place
  /** Only with `from: 'client'`: what was read instead, null when nothing was. */
  before?: T | null
}
export const sureEnough = 0.8

export interface TaxLine {
  /** Category of EN 16931: S, Z, E, AE, K, G, O. */
  category: string
  rate: number
  net: Cents
  tax: Cents
}
export interface ReadLine {
  text: string
  net: Cents
  category: string
  rate: number
}

export interface Reading {
  source: 'xml' | 'text' | 'ocr' | 'ai' | 'none'
  kind: DocumentKind
  /** The kind is a guess, a person has to say. issuer: who wrote the invoice. credit: whether a "Gutschrift" corrects an invoice or settles a service. */
  unclear?: 'issuer' | 'credit'
  /** Credit note: money comes back. */
  credit: boolean
  /** Customer or supplier of the books it belongs to. */
  partnerId: number | null
  fields: {
    partner?: Field
    street?: Field
    zip?: Field
    city?: Field
    country?: Field
    vatId?: Field
    taxNumber?: Field
    iban?: Field
    bic?: Field
    buyer?: Field
    buyerVatId?: Field
    number?: Field
    date?: Field
    serviceDate?: Field
    serviceEnd?: Field
    dueDate?: Field
    net?: Field<Cents>
    tax?: Field<Cents>
    gross?: Field<Cents>
    currency?: Field
    orderNumber?: Field
    customerNumber?: Field
    email?: Field
  }
  taxes: TaxLine[]
  lines: ReadLine[]
  skonto: { days: number; percent: number } | null
  /** Paid already: by card, cash or direct debit. */
  paid: 'cash' | 'card' | 'debit' | null
  messages: { level: 'error' | 'warning'; text: string; law?: string }[]
  pages: number
  /** Set for e-invoices. */
  profile?: string
}
export type FieldName = keyof Reading['fields']
