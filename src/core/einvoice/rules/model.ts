import { type Decimal, decimal, isZero, show } from './decimal.ts'
import type { XmlElement } from './xml.ts'

/**
 * One invoice, whichever syntax it came in. Fields are lists of elements, because the rules ask "is it there", "is it
 * filled" and "how often", and because a finding needs the place in the file.
 */
export interface Invoice {
  syntax: 'ubl' | 'cii'
  root: XmlElement
  /** Every element of the file, in document order. */
  elements: XmlElement[]
  /** The same by name without prefix. */
  named: (name: string) => XmlElement[]
  /** BT-24 */
  specification: XmlElement[]
  /** BT-23 */
  process: XmlElement[]
  number: XmlElement[]
  issueDate: XmlElement[]
  typeCode: XmlElement[]
  currency: XmlElement[]
  taxCurrency: XmlElement[]
  buyerReference: XmlElement[]
  /** BT-20 */
  terms: XmlElement[]
  seller: Party
  /** The element of the seller; in UBL the one around the party, which may be empty. */
  sellerGroup: XmlElement | undefined
  buyer: Party
  payees: Payee[]
  representatives: Party[]
  /** BT-72 */
  deliveryDate: XmlElement[]
  deliveryAddresses: Address[]
  periods: Period[]
  payments: Payment[]
  /** Supporting documents (BG-24) with their reference. */
  documents: { node: XmlElement; id: XmlElement[] }[]
  /** Invoices this one refers to (BG-3). */
  preceding: { node: XmlElement; id: XmlElement[] }[]
  /** Allowances and charges on document level (BG-20, BG-21). */
  charges: Charge[]
  /** The same on every level, prices included. */
  everyCharge: Charge[]
  /** VAT breakdown (BG-23). */
  breakdown: Breakdown[]
  /** The same with those UBL allows below a line. */
  everyBreakdown: Breakdown[]
  /** Tax categories of the lines, sub lines included. */
  lineTaxes: Tax[]
  totals: Totals[]
  /** BT-110 and BT-111. */
  taxTotals: XmlElement[]
  lines: Line[]
  /** Lines below a line, UBL only. */
  subLines: Line[]
  /** Item attributes (BG-32) on any level. */
  attributes: { node: XmlElement; name: XmlElement[]; value: XmlElement[] }[]
  /** VAT identifiers of all parties. */
  vatIds: { node: XmlElement; id: XmlElement[] }[]
}

export interface Address {
  node: XmlElement
  city: XmlElement[]
  zip: XmlElement[]
  country: XmlElement[]
}
export interface Party {
  node: XmlElement | undefined
  name: XmlElement[]
  /** Name as BR-17 compares it: the trading name in UBL. */
  shortName: XmlElement[]
  ids: XmlElement[]
  legalIds: XmlElement[]
  /** VAT identifier (BT-31, BT-48, BT-63). */
  vat: XmlElement[]
  /** VAT identifier or tax number. */
  tax: XmlElement[]
  address: Address | undefined
  /** Electronic address (BT-34, BT-49). */
  endpoints: XmlElement[]
  contact: { node: XmlElement; name: XmlElement[]; phone: XmlElement[]; email: XmlElement[] } | undefined
}
export type Payee = Pick<Party, 'name' | 'ids' | 'legalIds'> & { node: XmlElement }
export interface Period {
  node: XmlElement
  line: boolean
  start: XmlElement[]
  end: XmlElement[]
  /** BT-8 inside the period, UBL only. */
  code: XmlElement[]
}
export interface Payment {
  node: XmlElement
  code: XmlElement[]
  accounts: { node: XmlElement; id: XmlElement[]; iban: XmlElement[] }[]
  /** Card: the element and the card number (BT-87). */
  cards: { node: XmlElement; number: XmlElement[] }[]
  /** Account of the payer (BT-91). */
  payerIban: XmlElement[]
}
export interface Tax {
  node: XmlElement
  code: string
  codes: XmlElement[]
  /** The tax scheme says VAT. */
  vat: boolean
  rate: XmlElement[]
}
export interface Charge {
  node: XmlElement
  level: 'document' | 'line' | 'price'
  /** true: surcharge, false: allowance, null: not said. */
  charge: boolean | null
  /** Written as the word true or false, not as 1 or 0. Some of the official CII rules know nothing else. */
  spelled: boolean
  amount: XmlElement[]
  base: XmlElement[]
  percent: XmlElement[]
  reason: XmlElement[]
  reasonCode: XmlElement[]
  taxes: Tax[]
}
export interface Breakdown {
  node: XmlElement
  base: XmlElement[]
  amount: XmlElement[]
  tax: Tax | undefined
  reason: XmlElement[]
  reasonCode: XmlElement[]
}
export interface Totals {
  node: XmlElement
  lines: XmlElement[]
  allowances: XmlElement[]
  charges: XmlElement[]
  net: XmlElement[]
  gross: XmlElement[]
  prepaid: XmlElement[]
  rounding: XmlElement[]
  payable: XmlElement[]
}
export interface Line {
  node: XmlElement
  id: XmlElement[]
  quantity: XmlElement[]
  net: XmlElement[]
  name: XmlElement[]
  price: XmlElement[]
  grossPrice: XmlElement[]
  /** Quantity the price is for (BT-149). */
  priceQuantity: XmlElement[]
  taxes: Tax[]
  charges: Charge[]
  standardId: XmlElement[]
  classCodes: XmlElement[]
  periods: Period[]
}

const spaces = /[ \t\n\r]+/g
/** Text without surrounding and doubled blanks, blanks as XML sees them. */
export const tidy = (text: string | undefined): string => (text ?? '').replace(spaces, ' ').replace(/^ | $/g, '')
export const textOf = (list: XmlElement[]): string => tidy(list[0]?.text)
export const filled = (list: XmlElement[]): boolean => textOf(list) !== ''
export const some = (list: unknown[]): boolean => list.length > 0
export const numberOf = (list: XmlElement[]): Decimal | null => decimal(list[0]?.text)
/** Some rules compare as floating point numbers, and to the official validator -0.00 is less than 0 (a plain -0 is not). */
export const minusZero = (list: XmlElement[]): boolean => isZero(numberOf(list)) && /-.*\./.test(list[0]!.text)
/** The amount for a message, alone and as part of a sentence. */
export const said = (list: XmlElement[]): string => (numberOf(list) ? `${minusZero(list) ? '-' : ''}${show(numberOf(list)!)}` : 'fehlt')
export const stated = (list: XmlElement[]): string => `${numberOf(list) ? 'ist ' : ''}${said(list)}`

/** How many characters stand behind the first point: the way the official rules count decimals. */
export const decimalsOf = (e: XmlElement | undefined): number => (e?.text.includes('.') ? e.text.length - e.text.indexOf('.') - 1 : 0)

/** Follows "a/b/c" from one element; every step takes all children of that name. */
export function find(from: XmlElement | undefined, path: string): XmlElement[] {
  let nodes = from ? [from] : []
  for (const step of path.split('/')) {
    const next: XmlElement[] = []
    for (const node of nodes) for (const child of node.children) if (child.name === step) next.push(child)
    if (next.length === 0) return next
    nodes = next
  }
  return nodes
}

/** xs:boolean: true, false, 1 and 0. */
export function truth(list: XmlElement[]): boolean | null {
  const text = textOf(list)
  return text === 'true' || text === '1' ? true : text === 'false' || text === '0' ? false : null
}
export const isVat = (list: XmlElement[]): boolean => list.some((e) => tidy(e.text).toUpperCase() === 'VAT')
export const under = (node: XmlElement, name: string): boolean => {
  for (let n = node.parent; n; n = n.parent) if (n.name === name) return true
  return false
}
