import raw from '../../../data/steuer/est.json'
import { type Cents, sum } from '../../money.ts'
import { mulDiv } from '../est.ts'

const { baseInterest, advanceFactorPercent, fundExemption, protectedFundAllowance } = raw.annexes
const positive = (n: number) => Math.max(0, n)

export type FundKind = 'equity' | 'mixed' | 'property' | 'foreignProperty' | 'other'
export const fundExemptPercent = (kind: FundKind): number => fundExemption.value[kind]
export const protectedAllowance: Cents = protectedFundAllowance.value

/** What is left to tax after the partial exemption (§ 20 InvStG); losses shrink in the same way (§ 21 InvStG). */
export const afterExemption = (amount: Cents, kind: FundKind): Cents => amount - mulDiv(amount, fundExemptPercent(kind), 100)

export interface FundYear {
  /** Price at the beginning and at the end of the calendar year, for all units held at the end of it. */
  first: Cents
  last: Cents
  distributions: Cents
  /** Month of purchase, 1 to 12, when bought during that year. */
  bought?: number
}

/** Basiszins of a calendar year in basis points (§ 18 Abs. 4 InvStG); null when none is published. */
export const baseInterestOf = (year: number): number | null => (baseInterest.value as Record<string, number>)[String(year)] ?? null

/** Vorabpauschale for `year`, received on the first working day of the following year (§ 18 InvStG). */
export function advanceAmount(fund: FundYear, year: number): Cents {
  const rate = positive(baseInterestOf(year) ?? 0)
  const base = mulDiv(positive(fund.first), rate * advanceFactorPercent.value, 1_000_000)
  const growth = fund.last - fund.first + fund.distributions
  const amount = positive(Math.min(base, growth) - fund.distributions)
  return mulDiv(amount, 13 - (fund.bought ?? 1), 12)
}

export interface FundIncome {
  kind: FundKind
  distributions: Cents
  advance: Cents
}
export interface FundSale {
  kind: FundKind
  price: Cents
  /** For units bought before 2018 their value on 31 December 2017 (§ 56 Abs. 2 Satz 2 InvStG). */
  cost: Cents
  costs: Cents
  /** All Vorabpauschalen taxed while holding, before the partial exemption (§ 19 Abs. 1 Satz 3, 4 InvStG). */
  advances: Cents
  /** Bought before 2018: what was really paid. */
  oldCost?: Cents
  /** Gain of the fictitious sale on 31 December 2017; taxed now, without partial exemption (§ 56 Abs. 3 InvStG). */
  oldGain?: Cents
  /** Bought before 2009 as private assets (§ 56 Abs. 6 InvStG). */
  protected?: boolean
}

export function fundSale(sale: FundSale): { gain: Cents; taxable: Cents; old: Cents } {
  const gain = sale.price - sale.cost - sale.costs - sale.advances
  if (sale.protected) return { gain, taxable: afterExemption(gain, sale.kind), old: 0 }
  const rise = sale.oldCost === undefined ? 0 : sale.cost - sale.oldCost
  const old = sale.oldGain ?? rise
  // BFH 25.11.2025, VIII R 15/22: a loss that only gives back the taxed rise up to 2017 is not cut by the partial exemption.
  const full = Math.min(positive(-gain), positive(rise), positive(old))
  return { gain, taxable: afterExemption(gain + full, sale.kind) - full, old }
}

export interface Funds {
  items: FundIncome[]
  sales: FundSale[]
  /** Protected gains in the bank's certificate, after the partial exemption; they are part of the certified income. */
  certified?: Cents
  /** Allowance of § 56 Abs. 6 InvStG used up in earlier years. */
  allowanceUsed?: Cents
}

export interface FundResult {
  current: Cents
  sales: Cents
  old: Cents
  /** Used this year; can turn the income into a loss (BMF 21.05.2019 Rz. 56.102). */
  allowance: Cents
  allowanceLeft: Cents
  total: Cents
}

export function fundIncome(funds: Funds): FundResult {
  const current = sum(funds.items.map((f) => afterExemption(f.distributions + f.advance, f.kind)))
  const results = funds.sales.map((s) => ({ ...fundSale(s), protected: Boolean(s.protected) }))
  const sales = sum(results.map((r) => r.taxable))
  const old = sum(results.map((r) => r.old))
  const gains = sum(results.filter((r) => r.protected).map((r) => positive(r.taxable))) + positive(funds.certified ?? 0)
  const open = positive(protectedAllowance - (funds.allowanceUsed ?? 0))
  const allowance = Math.min(gains, open)
  return { current, sales, old, allowance, allowanceLeft: open - allowance, total: current + sales + old - allowance }
}
