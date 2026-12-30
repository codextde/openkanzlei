import rules from '../../data/beratung/erbst.json'
import { type Cents, percentOf, round } from '../money.ts'

const R = rules.business

export interface BusinessInput {
  /** regular: 85 %. full: 100 % on request. none: no relief wanted or possible. */
  option: 'regular' | 'full' | 'none'
  /** Corporation only: direct holding of the giver in percent, more than 25 is needed. */
  sharePercent?: number | null
  /** All amounts belong to the part that is transferred. */
  adminAssets: Cents
  /** Part of it held for less than two years. */
  youngAdmin: Cents
  /** Money, receivables. */
  cash: Cents
  /** Paid in less drawn within two years. */
  youngCash: Cents
  /** Debts of the business. */
  debts: Cents
  /** § 13a Abs. 9: reduction for family companies in percent. */
  familyPercent: number
  /** The deduction of 150,000 euro was used within ten years. */
  deductionUsed: boolean
  employees: number
  /** Average yearly payroll of the last five years. */
  payroll: Cents
  /** Trial calculation: business sold or given up after this many full years; null: kept. */
  soldAfter: number | null
}
export const emptyBusiness: BusinessInput = { option: 'regular', sharePercent: null, adminAssets: 0, youngAdmin: 0, cash: 0, youngCash: 0, debts: 0, familyPercent: 0, deductionUsed: false, employees: 0, payroll: 0, soldAfter: null }

export interface Favoured {
  /** Administrative assets against the value, percent. */
  adminRatio: number
  /** § 13b Abs. 2 ErbStG */
  value: Cents
  /** Why nothing is favoured. */
  note: string | null
}

const positive = (n: number) => Math.max(0, n)

/** § 13b ErbStG for one business, simplified: no holdings below it, debts at their value, no pension trust. What is exempt of it follows from all businesses of a person, see relieve(). */
export function favouredPart(value: Cents, b: BusinessInput): Favoured {
  if (value <= 0 || b.option === 'none') return { adminRatio: 0, value: 0, note: null }
  if (b.sharePercent !== null && b.sharePercent !== undefined && b.sharePercent <= R.minShare) return { adminRatio: 0, value: 0, note: `Anteile an Kapitalgesellschaften sind erst ab mehr als ${R.minShare} % begünstigt, sonst nur mit einer Poolvereinbarung (§ 13b Abs. 1 Nr. 3 ErbStG).` }

  // Money: less young money and debts, 15 % of the value are free (§ 13b Abs. 4 Nr. 5).
  const oldCash = positive(b.cash - b.youngCash)
  const cashAfterDebts = positive(oldCash - b.debts)
  const excessCash = positive(cashAfterDebts - percentOf(value, R.cashFree))
  const debtsLeft = positive(b.debts - oldCash)
  const oldAdmin = positive(b.adminAssets - b.youngAdmin) + excessCash
  const young = b.youngAdmin + b.youngCash

  // 90 % test, with debts set off against money first (BFH 13.09.2023 II R 49/21).
  const harmful = b.adminAssets + b.youngCash + cashAfterDebts
  if (harmful >= (value * R.harmfulFrom) / 100) return { adminRatio: (harmful / value) * 100, value: 0, note: `Das Verwaltungsvermögen erreicht ${R.harmfulFrom} % des Werts: Nichts ist begünstigt (§ 13b Abs. 2 Satz 2 ErbStG).` }

  // Net administrative assets and the harmless 10 % (§ 13b Abs. 6 to 8).
  const share = debtsLeft && oldAdmin ? round((debtsLeft * oldAdmin) / (value + debtsLeft)) : 0
  const net = positive(oldAdmin - share) + young
  const harmless = Math.min(positive(net - young), percentOf(positive(value - net), R.harmless))
  return { adminRatio: ((b.adminAssets + b.youngCash + excessCash) / value) * 100, value: positive(value - net + harmless), note: null }
}

/** Relief in percent for all favoured property of ten years: above 26 million one point less for each full 750,000 euro (§ 13c ErbStG). */
export function reliefPercent(favoured: Cents, full: boolean): number {
  const percent = full ? R.full : R.regular
  if (favoured <= R.limit * 100) return percent
  return full && favoured >= R.fullEnd * 100 ? 0 : positive(percent - Math.floor((favoured - R.limit * 100) / (R.reductionStep * 100)))
}
/** § 13a Abs. 2 ErbStG on what is left of all businesses after the relief. */
export const slidingDeduction = (left: Cents): Cents => Math.min(left, positive(R.deduction * 100 - positive(left - R.deduction * 100) / 2))
/** § 13a Abs. 3 ErbStG: years, percent and amount the payroll has to reach. */
export function payrollRule(b: BusinessInput): { years: number; percent: number; minimum: Cents } {
  const rule = b.option === 'full' ? R.payroll.full : R.payroll.regular
  const percent = rule.sums.find(([to]) => to === null || b.employees <= to!)![1]!
  return { years: rule.years, percent, minimum: percentOf(b.payroll, percent) }
}
