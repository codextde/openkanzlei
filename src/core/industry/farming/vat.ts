import { type Cents, percentOf, round, splitGross, sum } from '../../money.ts'
import { farmRate } from './data.ts'

/** forest: Nr. 1, drinks: Nr. 2 (drinks, alcohol, sawmill), other: Nr. 3 of § 24 Abs. 1 Satz 1 UStG. */
export type FlatGroup = 'forest' | 'drinks' | 'other'
export const flatGroups: Record<FlatGroup, string> = { other: 'Landwirtschaftliche Erzeugnisse und Dienste', forest: 'Holz und Forsterzeugnisse', drinks: 'Getränke, Alkohol, Sägewerk' }
const rateKey = { forest: 'flatForest', drinks: 'flatDrinks', other: 'flatOther' } as const

export const flatRate = (group: FlatGroup, date: string): number => farmRate(rateKey[group], date)
/** What is left of 19 % after the flat input tax. */
export const drinksRest = (date: string): number => round(flatRate('drinks', date) - flatRate('other', date), 2)

export interface FlatPrice {
  rate: number
  tax: Cents
  gross: Cents
}
export function flatPrice(net: Cents, group: FlatGroup, date: string): FlatPrice {
  const rate = flatRate(group, date)
  const tax = percentOf(net, rate)
  return { rate, tax, gross: net + tax }
}

/** Kz 76 and 80 of the advance return: only the drinks group leaves something to pay. */
export function declareDrinks(sales: { date: string; gross: Cents }[]): { base: Cents; tax: Cents } {
  const byRest = new Map<number, Cents>()
  for (const s of sales) byRest.set(drinksRest(s.date), (byRest.get(drinksRest(s.date)) ?? 0) + s.gross)
  const parts = [...byRest].map(([rest, gross]) => {
    const { net } = splitGross(gross, flatRate('drinks', sales[0]!.date))
    return { net, tax: percentOf(net, rest) }
  })
  return { base: sum(parts.map((p) => p.net)), tax: sum(parts.map((p) => p.tax)) }
}

export interface FlatSale {
  group: FlatGroup
  /** Rate the same goods have under normal taxation. */
  regularRate: number
  date: string
  gross: Cents
}
export interface FlatComparison {
  gross: Cents
  /** Tax on drinks that goes to the tax office although flat rates apply. */
  declared: Cents
  flat: Cents
  /** Turnover without tax if normal taxation applied, before the input tax. */
  regularNet: Cents
  inputTax: Cents
  regular: Cents
  /** Positive: flat rates are better. */
  advantage: Cents
}

/**
 * What stays with the farm before costs. Buyers who deduct tax pay the same net price either way,
 * consumers the same price including tax. `consumers`: their share of the turnover in percent.
 */
export function compareFlat({ sales, consumers, inputTax }: { sales: FlatSale[]; consumers: number; inputTax: Cents }): FlatComparison {
  const gross = sum(sales.map((s) => s.gross))
  const declared = declareDrinks(sales.filter((s) => s.group === 'drinks')).tax
  const regularNet = sum(sales.map((s) => {
    const toConsumers = percentOf(s.gross, consumers)
    return splitGross(toConsumers, s.regularRate).net + splitGross(s.gross - toConsumers, flatRate(s.group, s.date)).net
  }))
  const flat = gross - declared
  const regular = regularNet + inputTax
  return { gross, declared, flat, regularNet, inputTax, regular, advantage: flat - regular }
}

/** § 14 Abs. 4 with § 24 Abs. 1 Satz 5 UStG: the invoice names the flat rate. */
export const flatInvoiceText = (group: FlatGroup, date: string): string => `Umsatzsteuer nach Durchschnittssatz (§ 24 UStG): ${flatRate(group, date).toLocaleString('de-DE')} %`
