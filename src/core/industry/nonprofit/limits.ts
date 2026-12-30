import type { Cents } from '../../money.ts'
import { mulDiv } from '../../tax/est.ts'

export interface TaxRates {
  corporateAllowance: Cents
  corporateTax: number
  tradeAllowance: Cents
  tradeRate: number
  /** Hebesatz of the municipality; null: not known. */
  municipal: number | null
}
export interface BusinessTax {
  /** Income over the limit of § 64 Abs. 3 AO. */
  taxed: boolean
  taxable: Cents
  corporateTax: Cents
  surcharge: Cents
  tradeBase: Cents
  tradeTax: Cents | null
}
const hundreds = (cents: Cents) => Math.floor(cents / 10_000) * 10_000
const euros = (cents: Cents) => Math.floor(cents / 100) * 100

/** Estimate for all taxable businesses of a body together, § 64 Abs. 2 and 3 AO. */
export function businessTax(i: { income: Cents; profit: Cents; limit: Cents }, r: TaxRates): BusinessTax {
  const taxed = i.income > i.limit
  const base = taxed ? Math.max(0, i.profit) : 0
  const taxable = euros(Math.max(0, base - r.corporateAllowance))
  const corporateTax = euros(mulDiv(taxable, r.corporateTax * 10, 1000, 'down'))
  const tradeBase = Math.max(0, hundreds(base) - r.tradeAllowance)
  const measure = euros(mulDiv(tradeBase, r.tradeRate * 10, 1000, 'down'))
  return { taxed, taxable, corporateTax, surcharge: mulDiv(corporateTax, 55, 1000, 'down'), tradeBase, tradeTax: r.municipal === null ? null : mulDiv(measure, r.municipal, 100, 'down') }
}

/** § 64 Abs. 6 AO: a share of the income from advertising instead of its real profit; its costs do not count then. */
export const profitWithFlatAds = (i: { profit: Cents; adsIncome: Cents; adsCosts: Cents }, percent: number): Cents => i.profit - i.adsIncome + i.adsCosts + mulDiv(i.adsIncome, percent, 100)

export type SportsState = 'below' | 'above' | 'optedOut'
/** § 67a AO: sports events of a club are a Zweckbetrieb up to the limit; opting out binds for five years. */
export const sportsState = (income: Cents, limit: Cents, optedOut: boolean): SportsState => (optedOut ? 'optedOut' : income > limit ? 'above' : 'below')
export const optOutUntil = (since: number): number => since + 4

export type LimitTone = 'good' | 'warn' | 'bad'
export const limitTone = (value: Cents, limit: Cents): LimitTone => (value > limit ? 'bad' : value > limit * 0.8 ? 'warn' : 'good')

/** § 23a UStG: flat input tax for bodies without the duty to keep books. */
export const flatInputTax = (turnover: Cents, percent: number): Cents => mulDiv(turnover, percent, 100)
