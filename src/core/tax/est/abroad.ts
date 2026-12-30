import raw from '../../../data/steuer/est.json'
import { type Cents, sum } from '../../money.ts'
import { mulDiv } from '../est.ts'

const { swissTaxPerMille, swissFranc } = raw.annexes
const positive = (n: number) => Math.max(0, n)
/** Half days count too. */
const hundredths = (days: number) => Math.round(days * 100)

export interface WageSplit {
  /** All wages of the job, taxed or not. */
  total: Cents
  /** Belongs to work in Germany alone. */
  domestic: Cents
  /** Days worked in the year, without holidays, sick leave and days off. */
  days: number
  /** direct: belongs to work in this state alone. */
  states: { direct: Cents; days: number }[]
}

/** Tax-free wages under a treaty or the Auslandstätigkeitserlass, split by days worked (BMF 12.12.2023, BStBl I S. 2179; form N-AUS lines 38 to 52). */
export function exemptWages(wages: WageSplit): { shared: Cents; exempt: Cents[]; taxable: Cents } {
  const shared = wages.total - wages.domestic - sum(wages.states.map((s) => s.direct))
  const exempt = wages.states.map((s) => s.direct + (wages.days > 0 ? mulDiv(shared, hundredths(Math.min(s.days, wages.days)), hundredths(wages.days)) : 0))
  return { shared, exempt, taxable: wages.total - sum(exempt) }
}

export interface ExemptWages {
  amount: Cents
  /** Severance pay and pay for several years, after its costs. */
  extraordinary?: Cents
  costs?: Cents
}

/** § 32b Abs. 2 Satz 1 Nr. 2 EStG: one fifth of extraordinary pay; costs and lump sum only as far as § 19 has not used them. */
export function progressionWages(wages: ExemptWages, domestic: { costs: Cents; usedLumpSum: Cents }, lumpSum: Cents): { income: Cents; lumpSum: Cents } {
  const own = wages.costs ?? 0
  const income = wages.amount + Math.trunc((wages.extraordinary ?? 0) / 5)
  const left = Math.min(positive(lumpSum - domestic.usedLumpSum), positive(income))
  const beyond = positive(own + domestic.costs - lumpSum) - positive(domestic.costs - lumpSum)
  return { income: income - left - beyond, lumpSum: left }
}

export interface ForeignIncome {
  state: string
  /** Already part of the income elsewhere in the return. */
  income: Cents
  tax: Cents
}

/** § 34c Abs. 1 EStG, § 68a EStDV: state by state at most the average German tax on that income. */
export function foreignTaxCredit(items: ForeignIncome[], tax: Cents, taxable: Cents): (ForeignIncome & { limit: Cents; credit: Cents })[] {
  const states = new Map<string, ForeignIncome>()
  for (const item of items) {
    const key = item.state.trim().toLowerCase()
    const known = states.get(key)
    states.set(key, known ? { ...known, income: known.income + item.income, tax: known.tax + item.tax } : { ...item })
  }
  return [...states.values()].map((s) => {
    const limit = taxable > 0 ? mulDiv(positive(s.income), positive(tax), taxable, 'up') : 0
    return { ...s, limit, credit: Math.min(positive(s.tax), limit) }
  })
}

export type BorderCountry = 'CH' | 'AT' | 'FR'
export interface BorderWork {
  country: BorderCountry
  gross: Cents
  /** Tax-free parts within the gross wages. */
  taxFree: Cents
  /** Taxable benefits not within the gross wages. */
  additions: Cents
  withheld: Cents
}

/** Taxable wages of a cross-border commuter and the Swiss tax that counts like wage tax: at most 4.5 % of the gross wages (Art. 15a Abs. 1, 3 DBA Schweiz). */
export function borderWages(work: BorderWork): { wages: Cents; credit: Cents } {
  const limit = work.country === 'CH' ? mulDiv(positive(work.gross), swissTaxPerMille.value, 1000) : 0
  return { wages: work.gross - work.taxFree + work.additions, credit: Math.min(positive(work.withheld), limit) }
}

/** Euro cents for 100 Swiss francs on the average of the year; undefined until it is published. */
export const francRate = (year: number): Cents | undefined => (swissFranc.value as Record<string, Cents>)[String(year)]
export const fromFrancs = (amount: Cents, rate: Cents): Cents => mulDiv(amount, rate, 10_000)
