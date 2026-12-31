import { pad, year } from '../dates.ts'
import { percentOf, sum } from '../money.ts'
import type { VatCode } from '../vat/codes.ts'
import { compute, lineAmount, spread, type Totals } from './compute.ts'
import { euCountries } from './ids.ts'
import type { InvoiceLine, Tax } from './types.ts'

/** Documents of the sales chain; purchase is an order to a supplier. */
export const salesKinds = {
  quote: { title: 'Angebot', en: 'Quotation', circle: 'quote' },
  order: { title: 'Auftragsbestätigung', en: 'Order confirmation', circle: 'order' },
  delivery: { title: 'Lieferschein', en: 'Delivery note', circle: 'delivery' },
  invoice: { title: 'Rechnung', en: 'Invoice', circle: 'invoice' },
  advance: { title: 'Abschlagsrechnung', en: 'Down payment invoice', circle: 'invoice' },
  final: { title: 'Schlussrechnung', en: 'Final invoice', circle: 'invoice' },
  credit: { title: 'Rechnungskorrektur', en: 'Credit note', circle: 'credit' },
  cancel: { title: 'Stornorechnung', en: 'Cancellation invoice', circle: 'credit' },
  purchase: { title: 'Bestellung', en: 'Purchase order', circle: 'purchase' },
} as const
export type SalesKind = keyof typeof salesKinds
export type Circle = (typeof salesKinds)[SalesKind]['circle']
export const billKinds: SalesKind[] = ['invoice', 'advance', 'final', 'credit', 'cancel']
export const isBill = (kind: SalesKind): boolean => billKinds.includes(kind)

export const circles: Record<Circle, { label: string; pattern: string }> = {
  invoice: { label: 'Rechnungen', pattern: 'RE-{JJJJ}-{NNNN}' },
  credit: { label: 'Korrekturen und Stornos', pattern: 'RK-{JJJJ}-{NNNN}' },
  quote: { label: 'Angebote', pattern: 'AN-{JJJJ}-{NNNN}' },
  order: { label: 'Aufträge', pattern: 'AB-{JJJJ}-{NNNN}' },
  delivery: { label: 'Lieferscheine', pattern: 'LS-{JJJJ}-{NNNN}' },
  purchase: { label: 'Bestellungen', pattern: 'BE-{JJJJ}-{NNNN}' },
}
export const isPattern = (pattern: string): boolean => /^[^{}]*(\{(JJJJ|JJ|MM|N+)\}[^{}]*)+$/.test(pattern) && (pattern.match(/\{N+\}/g)?.length ?? 0) === 1
/** The counter starts again every year when the year is part of the number. */
export const counterYear = (pattern: string, date: string): number => (/\{JJ(JJ)?\}/.test(pattern) ? year(date) : 0)
export const formatNumber = (pattern: string, counter: number, date: string): string =>
  pattern.replace('{JJJJ}', date.slice(0, 4)).replace('{JJ}', date.slice(2, 4)).replace('{MM}', date.slice(5, 7)).replace(/\{(N+)\}/, (_, n: string) => pad(counter, n.length))

interface TaxCaseInfo {
  label: string
  /** When to choose it. */
  hint: string
  /** Statement on the invoice, § 14 Abs. 4 Nr. 8 and § 14a UStG. */
  text?: string
  en?: string
  kind: Tax['kind']
  /** null: the tax follows from the margin and is not on the invoice. */
  code: VatCode | null
  skr03: string
  skr04: string
}
export const taxCases = {
  domestic: { label: 'Inland', hint: 'Der Normalfall: 19 % oder 7 %.', kind: 'S', code: 'UST19', skr03: '8400', skr04: '4400' },
  small: { label: 'Kleinunternehmer (§ 19 UStG)', hint: 'Sie weisen keine Umsatzsteuer aus.', text: 'Kein Ausweis von Umsatzsteuer, da Kleinunternehmer gemäß § 19 UStG.', en: 'No VAT is charged: small business under section 19 of the German VAT Act.', kind: 'KU', code: 'KU', skr03: '8195', skr04: '4185' },
  exempt: { label: 'Steuerfrei (§ 4 UStG)', hint: 'Zum Beispiel Heilbehandlung, Vermietung, Unterricht.', text: 'Umsatzsteuerfreie Leistung nach § 4 UStG.', en: 'Exempt from VAT under section 4 of the German VAT Act.', kind: 'E', code: 'SF', skr03: '8100', skr04: '4100' },
  reverse: { label: 'Kunde schuldet die Steuer (§ 13b UStG)', hint: 'Bauleistungen an Bauunternehmen, Gebäudereinigung, Schrott, Metalle.', text: 'Steuerschuldnerschaft des Leistungsempfängers.', en: 'Reverse charge: the recipient is liable for VAT.', kind: 'AE', code: 'RC13BAUS', skr03: '8337', skr04: '4337' },
  eu: { label: 'Lieferung an ein Unternehmen in der EU', hint: 'Waren gehen in ein anderes EU-Land, der Kunde hat eine USt-IdNr.', text: 'Steuerfreie innergemeinschaftliche Lieferung.', en: 'VAT-exempt intra-Community supply.', kind: 'K', code: 'EUL', skr03: '8125', skr04: '4125' },
  euService: { label: 'Dienstleistung an ein Unternehmen in der EU', hint: 'Zum Beispiel Beratung oder Software, der Kunde hat eine USt-IdNr.', text: 'Steuerschuldnerschaft des Leistungsempfängers.', en: 'Reverse charge: the recipient is liable for VAT.', kind: 'AE', code: 'EUS', skr03: '8336', skr04: '4336' },
  oss: { label: 'Verkauf an Privatkunden in der EU (OSS)', hint: 'Mit dem Steuersatz des Landes, gemeldet über den One-Stop-Shop. Bis 10.000 € im Jahr gilt deutsche Umsatzsteuer, ab 2027 nur noch ohne Anmeldung zum One-Stop-Shop (§ 3f UStG).', kind: 'S', code: 'OSS', skr03: '8320', skr04: '4320' },
  ioss: { label: 'Import an Privatkunden in der EU (IOSS)', hint: 'Die Ware kommt direkt von außerhalb der EU, bis 150 € je Sendung, und Sie sind für den Import-One-Stop-Shop registriert. Es gilt der Steuersatz des Landes.', kind: 'S', code: 'IOSS', skr03: '8320', skr04: '4320' },
  export: { label: 'Ausfuhr in ein Land außerhalb der EU', hint: 'Waren gehen zum Beispiel in die Schweiz. Heben Sie den Ausfuhrnachweis auf.', text: 'Steuerfreie Ausfuhrlieferung.', en: 'VAT-exempt export delivery.', kind: 'G', code: 'DRITT', skr03: '8120', skr04: '4120' },
  margin: { label: 'Differenzbesteuerung (§ 25a UStG)', hint: 'Gebrauchtes, Kunst und Antiquitäten, die Sie ohne Umsatzsteuer eingekauft haben. Versteuert wird nur der Unterschied zum Einkaufspreis.', kind: 'E', code: null, skr03: '8193', skr04: '4138' },
  travel: { label: 'Reiseleistung (§ 25 UStG)', hint: 'Reisen mit eingekauften Leistungen wie Hotel oder Flug. Versteuert wird nur Ihre Marge.', kind: 'E', code: null, skr03: '8193', skr04: '4138' },
  abroad: { label: 'Dienstleistung an Kunden außerhalb der EU', hint: 'In Deutschland nicht steuerbar (§ 3a Abs. 2 UStG).', text: 'Nicht im Inland steuerbare Leistung.', en: 'Not subject to German VAT.', kind: 'O', code: 'NSTB', skr03: '8338', skr04: '4338' },
} satisfies Record<string, TaxCaseInfo>
export type TaxCase = keyof typeof taxCases
export const taxCaseInfo: Record<TaxCase, TaxCaseInfo> = taxCases

/** Taxed with the rate of the customer's country. */
export const foreignRate = (taxCase: TaxCase): boolean => taxCase === 'oss' || taxCase === 'ioss'
/** Rates to choose from; null when lines carry no tax. */
export const ratesFor = (taxCase: TaxCase, ossRates: number[] = []): number[] | null => (taxCase === 'domestic' ? [19, 7, 0] : foreignRate(taxCase) ? ossRates : null)
export const taxOf = (taxCase: TaxCase, rate: number): Tax => {
  const { kind } = taxCaseInfo[taxCase]
  if (kind !== 'S') return { kind, rate: 0 }
  return rate === 0 && taxCase === 'domestic' ? { kind: 'Z', rate: 0 } : { kind: 'S', rate }
}
/** Tax code and standard revenue account of a line. */
export function revenueOf(taxCase: TaxCase, rate: number, chart: 'skr03' | 'skr04'): { code: VatCode | null; account: string } {
  if (taxCase === 'domestic' && rate === 7) return { code: 'UST7', account: chart === 'skr03' ? '8300' : '4300' }
  if (taxCase === 'domestic' && rate === 0) return { code: 'UST0PV', account: chart === 'skr03' ? '8290' : '4290' }
  const info = taxCaseInfo[taxCase]
  return { code: info.code, account: info[chart] }
}

/** The likely case from where the customer sits. A person may choose another one. `waived`: the threshold of 10,000 euros does not count (§ 3f UStG). */
export function suggestTaxCase(o: { smallBusiness: boolean; country: string; vatId?: string | null; service: boolean; waived?: boolean }): TaxCase {
  // Taxed in the country of the customer, where § 19 UStG exempts nothing.
  if (o.waived && !o.service && !o.vatId && o.country !== 'DE' && euCountries.includes(o.country)) return 'oss'
  if (o.smallBusiness) return 'small'
  if (o.country === 'DE') return 'domestic'
  if (euCountries.includes(o.country)) return o.vatId ? (o.service ? 'euService' : 'eu') : 'domestic'
  return o.service ? 'abroad' : 'export'
}

export interface SalesLine {
  /** text: a paragraph or heading between the items, without a price. */
  type: 'item' | 'text'
  articleId: number | null
  articleNumber: string | null
  name: string
  details: string | null
  quantity: number
  unit: string
  /** Cents, fractions allowed; gross when the document has gross prices. */
  unitPrice: number
  discountPercent: number | null
  /** Tax rate; ignored in cases without tax. */
  rate: number
  costCenter: string | null
  /** Line of the order this one fulfils, for the quantities still open. */
  rootLineId: number | null
  /** Piece of the register under § 25a UStG, trip under § 25 UStG. */
  marginItemId?: number | null
  marginTripId?: number | null
}
export interface SalesSums {
  lines: SalesLine[]
  taxCase: TaxCase
  grossPrices: boolean
  /** Discount on everything. */
  discountPercent: number | null
  prepaid?: number
  exemptionReason?: string | null
}

const toLine = (l: SalesLine, taxCase: TaxCase): InvoiceLine => ({
  name: l.name, details: l.details, articleNumber: l.articleNumber, quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice, discountPercent: l.discountPercent, tax: taxOf(taxCase, l.rate),
})
export const itemsOf = (doc: Pick<SalesSums, 'lines'>): SalesLine[] => doc.lines.filter((l) => l.type === 'item')

export function salesParts(doc: SalesSums) {
  const lines = itemsOf(doc).map((l) => toLine(l, doc.taxCase))
  const discount = doc.discountPercent ? percentOf(sum(lines.map(lineAmount)), doc.discountPercent) : 0
  return { lines, adjustments: discount ? spread(`Rabatt ${String(doc.discountPercent).replace('.', ',')} %`, Math.abs(discount), discount < 0, lines) : [], grossPrices: doc.grossPrices, prepaid: doc.prepaid ?? 0, exemptionReason: doc.exemptionReason }
}
export const salesTotals = (doc: SalesSums): Totals => compute(salesParts(doc))

export const emptyLine = (rate = 19): SalesLine => ({ type: 'item', articleId: null, articleNumber: null, name: '', details: null, quantity: 1, unit: 'H87', unitPrice: 0, discountPercent: null, rate, costCenter: null, rootLineId: null })

export interface PriceSource {
  price: number
  prices: { priceListId: number; minQuantity: number; price: number }[]
}
/** Price for a customer: own price list, otherwise its discount on the scale price for everybody. */
export function articlePrice(article: PriceSource, list: { id: number; discountPercent: number } | null, quantity: number): number {
  const scale = (id: number) => article.prices.filter((p) => p.priceListId === id && p.minQuantity <= Math.max(1, quantity)).sort((a, b) => b.minQuantity - a.minQuantity)[0]?.price
  const own = list ? scale(list.id) : undefined
  return own ?? Math.round((scale(0) ?? article.price) * (1 - (list?.discountPercent ?? 0) / 100) * 100) / 100
}
