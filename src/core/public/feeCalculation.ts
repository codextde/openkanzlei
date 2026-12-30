import { type Cents, round, sum } from '../money.ts'

export interface FeeInput {
  /** Years the calculation covers, at most three (§ 6 Abs. 4 KAG NRW). */
  years: number
  /** Running costs per year, without depreciation and interest. */
  costs: { label: string; amount: Cents }[]
  /** Income that lowers the costs, per year. */
  income: { label: string; amount: Cents }[]
  depreciation: Cents
  /** Average book value of the assets, and the part paid by grants and contributions. */
  capital: Cents
  foreignCapital: Cents
  /** Percent per year. */
  interestRate: number
  /** Share of the public in percent, e.g. for street cleaning; the municipality pays it. */
  publicShare: number
  /** Result of the former period: positive lowers the fee, negative raises it. Whole amount. */
  carried: Cents
  tariffs: { key: string; label: string; unit: string; /** Units per year. */ quantity: number; /** Weight of one unit. */ weight: number; /** Fixed fee per unit; takes its yield off first. */ fixed: Cents | null }[]
}
export interface FeeResult {
  interest: Cents
  gross: Cents
  publicPart: Cents
  /** Costs per year that the fees have to bring in. */
  needed: Cents
  tariffs: { key: string; label: string; unit: string; quantity: number; /** Whole cents per unit. */ rate: number; yield: Cents }[]
  yield: Cents
  coverage: number
}

/** Fee by equivalent units: costs less other income, divided by weighted quantities. */
export function calculateFee(i: FeeInput): FeeResult {
  const interest = round((Math.max(0, i.capital - i.foreignCapital) * i.interestRate) / 100)
  const gross = sum(i.costs.map((c) => c.amount)) + i.depreciation + interest - sum(i.income.map((c) => c.amount))
  const publicPart = round((gross * i.publicShare) / 100)
  const needed = gross - publicPart - round(i.carried / i.years)
  const fixed = sum(i.tariffs.map((t) => (t.fixed === null ? 0 : round(t.fixed * t.quantity))))
  const units = sum(i.tariffs.map((t) => (t.fixed === null ? t.quantity * t.weight : 0)))
  // Never above the costs: the rate is cut, not rounded (§ 6 Abs. 1 Satz 3 KAG NRW).
  const perUnit = units > 0 ? Math.max(0, needed - fixed) / units : 0
  const tariffs = i.tariffs.map((t) => {
    const rate = t.fixed ?? Math.floor(perUnit * t.weight + 1e-9)
    return { key: t.key, label: t.label, unit: t.unit, quantity: t.quantity, rate, yield: round(rate * t.quantity) }
  })
  const total = sum(tariffs.map((t) => t.yield))
  return { interest, gross, publicPart, needed, tariffs, yield: total, coverage: needed > 0 ? round((total * 100) / needed, 1) : 0 }
}
