import { allocate, type Cents, percentOf, round, splitGross, sum } from '../money.ts'
import type { Invoice, InvoiceLine, Tax, TaxKind } from './types.ts'

export interface LineTotals {
  /** Never negative prices: a negative price moves its sign here. */
  quantity: number
  /** Net price per unit in cents, with up to four decimals. */
  unitPrice: number
  /** Net discount of the line. */
  discount: Cents
  net: Cents
  /** What the line shows on an invoice with gross prices. */
  shown: Cents
}
export interface AdjustmentTotals {
  label: string
  charge: boolean
  /** Net, never negative. */
  amount: Cents
  shown: Cents
  tax: Tax
}
export interface TaxTotals {
  kind: TaxKind
  rate: number
  basis: Cents
  amount: Cents
  reason: string
  reasonCode: string
}
export interface Totals {
  lines: LineTotals[]
  adjustments: AdjustmentTotals[]
  lineTotal: Cents
  allowanceTotal: Cents
  chargeTotal: Cents
  net: Cents
  taxes: TaxTotals[]
  tax: Cents
  gross: Cents
  prepaid: Cents
  due: Cents
}

type Category = Exclude<TaxKind, 'KU'>
/** EN 16931 knows no small business category, it counts as exempt. */
export const category = (kind: TaxKind): Category => (kind === 'KU' ? 'E' : kind)
export const rateOf = ({ kind, rate }: Tax): number => (kind === 'S' ? rate : 0)
export const taxGroup = (tax: Tax): string => `${tax.kind}${rateOf(tax)}`

const reasons: Record<TaxKind, [text: string, code: string]> = {
  S: ['', ''],
  Z: ['', ''],
  KU: ['Kein Ausweis von Umsatzsteuer, da Kleinunternehmer gemäß § 19 UStG', ''],
  E: ['Umsatzsteuerfreie Leistung', ''],
  AE: ['Steuerschuldnerschaft des Leistungsempfängers', 'VATEX-EU-AE'],
  K: ['Steuerfreie innergemeinschaftliche Lieferung', 'VATEX-EU-IC'],
  G: ['Steuerfreie Ausfuhrlieferung', 'VATEX-EU-G'],
  O: ['Nicht steuerbare Leistung', 'VATEX-EU-O'],
}
const order: Category[] = ['S', 'Z', 'E', 'AE', 'K', 'G', 'O']

/** Line total in the prices of the invoice (net or gross). */
export const lineAmount = (l: Pick<InvoiceLine, 'quantity' | 'unitPrice' | 'discountPercent'>): Cents => round(l.quantity * l.unitPrice * (1 - (l.discountPercent ?? 0) / 100))

export function compute(invoice: Pick<Invoice, 'lines' | 'adjustments' | 'grossPrices' | 'prepaid' | 'exemptionReason' | 'exemptionCode'>): Totals {
  const gross = Boolean(invoice.grossPrices)
  const parts = [
    ...invoice.lines.map((l) => ({ tax: l.tax, shown: lineAmount(l), net: 0 })),
    ...(invoice.adjustments ?? []).map((a) => ({ tax: a.tax, shown: a.charge ? a.amount : -a.amount, net: 0 })),
  ]
  const groups = new Map<string, { tax: Tax; parts: typeof parts }>()
  for (const part of parts) {
    const key = taxGroup(part.tax)
    const group = groups.get(key) ?? { tax: { kind: part.tax.kind, rate: rateOf(part.tax) }, parts: [] }
    group.parts.push(part)
    groups.set(key, group)
  }
  const taxes = [...groups.values()]
    .sort((a, b) => order.indexOf(category(a.tax.kind)) - order.indexOf(category(b.tax.kind)) || b.tax.rate - a.tax.rate)
    .map(({ tax, parts: list }): TaxTotals => {
      const shown = sum(list.map((p) => p.shown))
      const split = splitGross(shown, tax.rate)
      const basis = gross ? split.net : shown
      if (gross && tax.rate) {
        const nets = shown === 0 ? list.map((p) => splitGross(p.shown, tax.rate).net) : allocate(basis, list.map((p) => p.shown))
        nets[0]! += basis - sum(nets)
        list.forEach((p, i) => (p.net = nets[i]!))
      } else for (const p of list) p.net = p.shown
      const [text, code] = reasons[tax.kind]
      return { kind: tax.kind, rate: tax.rate, basis, amount: gross ? split.tax : percentOf(basis, tax.rate), reason: text && (tax.kind === 'E' && invoice.exemptionReason?.trim() ? invoice.exemptionReason.trim() : text), reasonCode: tax.kind === 'E' ? (invoice.exemptionCode ?? code) : code }
    })

  const lines = invoice.lines.map((l, i): LineTotals => {
    const { net, shown } = parts[i]!
    const flip = l.unitPrice < 0 ? -1 : 1
    const quantity = l.quantity * flip
    const share = 1 - (l.discountPercent ?? 0) / 100
    const unitPrice = gross && rateOf(l.tax) ? round(quantity * share === 0 ? (Math.abs(l.unitPrice) * 100) / (100 + l.tax.rate) : Math.abs(net / (quantity * share)), 4) : Math.abs(l.unitPrice)
    return { quantity, unitPrice, discount: l.discountPercent ? round(quantity * unitPrice) - net : 0, net, shown }
  })
  const adjustments = (invoice.adjustments ?? []).map((a, i): AdjustmentTotals => {
    const { net, shown } = parts[lines.length + i]!
    return { label: a.label, charge: net > 0, amount: Math.abs(net), shown, tax: a.tax }
  })
  const lineTotal = sum(lines.map((l) => l.net))
  const chargeTotal = sum(adjustments.filter((a) => a.charge).map((a) => a.amount))
  const allowanceTotal = sum(adjustments.filter((a) => !a.charge).map((a) => a.amount))
  const net = lineTotal + chargeTotal - allowanceTotal
  const tax = sum(taxes.map((t) => t.amount))
  const prepaid = invoice.prepaid ?? 0
  return { lines, adjustments, lineTotal, allowanceTotal, chargeTotal, net, taxes, tax, gross: net + tax, prepaid, due: net + tax - prepaid }
}

/** Discount or surcharge on everything, split over the tax rates in proportion. */
export function spread(label: string, amount: Cents, charge: boolean, lines: InvoiceLine[]): { label: string; charge: boolean; amount: Cents; tax: Tax }[] {
  const groups = new Map<string, { tax: Tax; total: Cents }>()
  for (const l of lines) {
    const group = groups.get(taxGroup(l.tax)) ?? { tax: { kind: l.tax.kind, rate: rateOf(l.tax) }, total: 0 }
    group.total += lineAmount(l)
    groups.set(taxGroup(l.tax), group)
  }
  const list = [...groups.values()]
  return allocate(amount, list.map((g) => Math.abs(g.total))).map((part, i) => ({ label, charge, amount: part, tax: list[i]!.tax })).filter((a) => a.amount !== 0)
}
