import type { Cents } from '../money.ts'

/**
 * Tax category of EN 16931 (BT-151). S: with tax. Z: zero rate (§ 12 Abs. 3). KU: small business (§ 19). E: exempt (§ 4).
 * AE: the recipient owes the tax (§ 13b). K: supply within the EU. G: export. O: not subject to German VAT.
 */
export type TaxKind = 'S' | 'Z' | 'KU' | 'E' | 'AE' | 'K' | 'G' | 'O'

export interface Tax {
  kind: TaxKind
  /** Percent, e.g. 19. Counts only for kind S. */
  rate: number
}

type Text = string | null | undefined

export interface Party {
  name: string
  contact?: Text
  street?: Text
  /** Second address line. */
  extra?: Text
  zip?: Text
  city?: Text
  /** ISO code, DE when missing. */
  country?: Text
  vatId?: Text
  taxNumber?: Text
  /** "HRB 700123". */
  registerId?: Text
  phone?: Text
  email?: Text
}

export interface InvoiceLine {
  name: string
  details?: Text
  articleNumber?: Text
  /** Negative for returns inside a normal invoice. */
  quantity: number
  /** UN/ECE Recommendation 20 code: H87 piece, HUR hour. See units.ts. */
  unit: string
  /** Cents per unit before discount; fractions of a cent are allowed. Net, or gross when the invoice says `grossPrices`. */
  unitPrice: number
  discountPercent?: number | null
  tax: Tax
}

/** Discount or surcharge on the whole invoice, for one tax rate. */
export interface Adjustment {
  label: string
  charge: boolean
  amount: Cents
  tax: Tax
}

export type PaymentMeans = 'transfer' | 'debit' | 'card' | 'online' | 'cash' | 'none'

export interface Payment {
  means: PaymentMeans
  /** Our account, or for a direct debit the account of the customer. */
  iban?: Text
  bic?: Text
  holder?: Text
  mandate?: Text
  creditorId?: Text
}

/** invoice 380, advance 386 (down payment), credit 381 (positive amounts), correction 384 (negative amounts). */
export type InvoiceType = 'invoice' | 'advance' | 'credit' | 'correction'

export interface Invoice {
  type: InvoiceType
  number: string
  issueDate: string
  currency?: Text
  /** Lines and adjustments are gross amounts; the net is worked out per rate. */
  grossPrices?: boolean
  /** Either the day or the period of the supply (§ 14 Abs. 4 Nr. 6 UStG). */
  deliveryDate?: Text
  periodStart?: Text
  periodEnd?: Text
  dueDate?: Text
  terms?: Text
  skonto?: { days: number; percent: number }[]
  /** Leitweg-ID or the buyer's own reference (BT-10). */
  buyerReference?: Text
  orderNumber?: Text
  contractNumber?: Text
  customerNumber?: Text
  /** Invoices this one corrects or settles (BT-25). */
  preceding?: { number: string; date?: Text }[]
  seller: Party
  buyer: Party
  lines: InvoiceLine[]
  adjustments?: Adjustment[]
  /** Gross amount already received. */
  prepaid?: Cents
  payment: Payment
  /** Why nothing is taxed; a standard text per category when missing. */
  exemptionReason?: Text
  /** Its code from the VATEX list, where one fits. */
  exemptionCode?: Text
  note?: Text
  /** Tax in euros when the invoice is in another currency (BT-111). */
  taxInEuro?: Cents | null
  /** Files inside the XML (BG-24), e.g. a time sheet; `data` in base64. */
  attachments?: { id: string; name: string; file: string; mime: string; data: string }[]
}

/** zugferd: profile EN 16931. xrechnung: XRechnung 3.0. */
export type Format = 'zugferd' | 'xrechnung'
