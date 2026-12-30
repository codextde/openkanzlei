import data from '../../data/beratung/bewertung.json'
import { type Cents, percentOf, round, sum } from '../money.ts'

export const valuationSources = data

/** § 202 BewG: what is added to and taken from the profit. sign 1 adds, -1 subtracts. */
export const adjustmentKinds = {
  special: { label: 'Sonderabschreibungen, Investitionsabzugsbeträge, Teilwertabschreibungen', law: '§ 202 Abs. 1 Nr. 1a BewG', sign: 1 },
  goodwill: { label: 'Abschreibung auf den Firmenwert', law: '§ 202 Abs. 1 Nr. 1b BewG', sign: 1 },
  oneOffCosts: { label: 'Einmalige Verluste und außerordentliche Aufwendungen', law: '§ 202 Abs. 1 Nr. 1c BewG', sign: 1 },
  taxes: { label: 'Ertragsteuern (Körperschaft- und Gewerbesteuer, Soli)', law: '§ 202 Abs. 1 Nr. 1e BewG', sign: 1 },
  outsideCosts: { label: 'Aufwand zu nicht betriebsnotwendigem Vermögen', law: '§ 202 Abs. 1 Nr. 1f BewG', sign: 1 },
  reserves: { label: 'Auflösung steuerfreier Rücklagen, Zuschreibungen', law: '§ 202 Abs. 1 Nr. 2a BewG', sign: -1 },
  oneOffIncome: { label: 'Einmalige Gewinne und außerordentliche Erträge', law: '§ 202 Abs. 1 Nr. 2b BewG', sign: -1 },
  ownerPay: { label: 'Angemessener Unternehmerlohn', law: '§ 202 Abs. 1 Nr. 2d BewG', sign: -1 },
  taxRefunds: { label: 'Erstattete Ertragsteuern', law: '§ 202 Abs. 1 Nr. 2e BewG', sign: -1 },
  outsideIncome: { label: 'Erträge aus nicht betriebsnotwendigem Vermögen und Beteiligungen', law: '§ 202 Abs. 1 Nr. 2f BewG', sign: -1 },
  other: { label: 'Übrige Korrekturen (Minus möglich)', law: '§ 202 Abs. 1 Nr. 3 BewG', sign: 1 },
} as const
export type AdjustmentKind = keyof typeof adjustmentKinds
export const adjustmentKeys = Object.keys(adjustmentKinds) as AdjustmentKind[]

export interface ResultYear {
  name: string
  profit: Cents
  adjustments: Partial<Record<AdjustmentKind, Cents>>
}
export interface SimplifiedInput {
  years: ResultYear[]
  /** § 200 Abs. 2 to 4 BewG */
  outside: Cents
  holdings: Cents
  young: Cents
  /** § 11 Abs. 2 Satz 3 BewG: the asset value is the floor. */
  assetValue: Cents
}
export interface SimplifiedResult {
  years: { name: string; profit: Cents; adjusted: Cents; tax: Cents; result: Cents }[]
  average: Cents
  factor: number
  earnings: Cents
  value: Cents
  /** The asset value is higher and counts. */
  floor: boolean
}

/** Simplified earnings method, §§ 199 to 203 BewG. */
export function simplifiedValue(i: SimplifiedInput): SimplifiedResult {
  const years = i.years.map((y) => {
    const adjusted = y.profit + sum(adjustmentKeys.map((k) => adjustmentKinds[k].sign * (y.adjustments[k] ?? 0)))
    const tax = adjusted > 0 ? percentOf(adjusted, data.simplified.taxPercent) : 0
    return { name: y.name, profit: y.profit, adjusted, tax, result: adjusted - tax }
  })
  const average = years.length ? round(sum(years.map((y) => y.result)) / years.length) : 0
  const earnings = Math.max(0, round(average * data.simplified.factor))
  const total = earnings + i.outside + i.holdings + i.young
  return { years, average, factor: data.simplified.factor, earnings, value: Math.max(total, i.assetValue), floor: i.assetValue > total }
}

export interface PlanYear {
  name: string
  /** Operating result before interest and taxes, after a fair pay for the owner. */
  ebit: Cents
  depreciation: Cents
  investment: Cents
  /** Increase of stock and receivables less payables. */
  workingCapital: Cents
  interest: Cents
}
export interface DiscountInput {
  years: PlanYear[]
  /** Percent. */
  taxRate: number
  baseRate: number
  marketRisk: number
  /** Beta of the unlevered company. */
  beta: number
  /** Debt to equity at market values, percent. */
  gearing: number
  /** Extra for size, dependence on the owner, missing saleability; percentage points. */
  extra: number
  /** Growth after the plan, percent. */
  growth: number
  debtRate: number
  debt: Cents
  cash: Cents
  outside: Cents
}
export interface DiscountRates {
  leveredBeta: number
  equity: number
  debtAfterTax: number
  equityShare: number
  wacc: number
}
/** Cost of capital: CAPM with the beta adapted to the debt (Hamada), WACC after tax. */
export function discountRates(i: Pick<DiscountInput, 'taxRate' | 'baseRate' | 'marketRisk' | 'beta' | 'gearing' | 'extra' | 'debtRate'>): DiscountRates {
  const leveredBeta = i.beta * (1 + (1 - i.taxRate / 100) * (i.gearing / 100))
  const equity = i.baseRate + leveredBeta * i.marketRisk + i.extra
  const debtAfterTax = i.debtRate * (1 - i.taxRate / 100)
  const equityShare = 1 / (1 + i.gearing / 100)
  return { leveredBeta: round(leveredBeta, 3), equity: round(equity, 3), debtAfterTax: round(debtAfterTax, 3), equityShare: round(equityShare * 100, 2), wacc: round(equity * equityShare + debtAfterTax * (1 - equityShare), 3) }
}

export interface DiscountedYear {
  name: string
  flow: Cents
  factor: number
  present: Cents
}
export interface DiscountResult {
  rate: number
  years: DiscountedYear[]
  terminalFlow: Cents
  terminal: Cents
  /** Share of the value that comes from the time after the plan, percent. */
  terminalShare: number
  /** Value of the operations; for the entity method before debt. */
  operations: Cents
  value: Cents
}

function discount(flows: { name: string; flow: Cents }[], last: Cents, rate: number, growth: number): Omit<DiscountResult, 'value'> {
  const years = flows.map(({ name, flow }, n) => {
    const factor = (1 + rate / 100) ** -(n + 1)
    return { name, flow, factor: round(factor, 4), present: round(flow * factor) }
  })
  const terminalFlow = round(last * (1 + growth / 100))
  const spread = (rate - growth) / 100
  const terminal = spread > 0 && flows.length ? round((terminalFlow / spread) * (1 + rate / 100) ** -flows.length) : 0
  const operations = sum(years.map((y) => y.present)) + terminal
  return { rate, years, terminalFlow, terminal, terminalShare: operations > 0 ? round((terminal / operations) * 100, 1) : 0, operations }
}
const afterTax = (amount: Cents, rate: number) => amount - (amount > 0 ? percentOf(amount, rate) : 0)

/** Ertragswert: what the owners can take out, discounted with the cost of equity. After the plan, investment equals depreciation. */
export function earningsValue(i: DiscountInput, rates = discountRates(i)): DiscountResult {
  const flow = (y: PlanYear) => afterTax(y.ebit - y.interest, i.taxRate) + y.depreciation - y.investment - y.workingCapital
  const last = i.years.at(-1)
  const r = discount(i.years.map((y) => ({ name: y.name, flow: flow(y) })), last ? afterTax(last.ebit - last.interest, i.taxRate) : 0, rates.equity, i.growth)
  return { ...r, value: Math.max(0, r.operations) + i.outside }
}
/** Discounted cash flow, entity method with WACC; the debt is taken off at the end. */
export function entityValue(i: DiscountInput, rates = discountRates(i)): DiscountResult {
  const flow = (y: PlanYear) => afterTax(y.ebit, i.taxRate) + y.depreciation - y.investment - y.workingCapital
  const last = i.years.at(-1)
  const r = discount(i.years.map((y) => ({ name: y.name, flow: flow(y) })), last ? afterTax(last.ebit, i.taxRate) : 0, rates.wacc, i.growth)
  return { ...r, value: r.operations - i.debt + i.cash + i.outside }
}

/** Value over discount rate (rows) and growth (columns). */
export function sensitivity(i: DiscountInput, method: 'earnings' | 'entity'): { rates: number[]; growths: number[]; values: Cents[][] } {
  const base = discountRates(i)
  const centre = method === 'earnings' ? base.equity : base.wacc
  const rates = [-2, -1, 0, 1, 2].map((d) => round(centre + d, 3))
  const growths = [-0.5, 0, 0.5].map((d) => round(i.growth + d, 2))
  return {
    rates, growths,
    values: rates.map((rate) => growths.map((growth) => (method === 'earnings' ? earningsValue({ ...i, growth }, { ...base, equity: rate }) : entityValue({ ...i, growth }, { ...base, wacc: rate })).value)),
  }
}

export interface Multiple {
  label: string
  basis: Cents
  low: number
  high: number
  /** The multiple gives the value before debt. */
  entity: boolean
  source: string
}
export const multipleValue = (m: Multiple, netDebt: Cents): { low: Cents; high: Cents } => ({ low: round(m.basis * m.low) - (m.entity ? netDebt : 0), high: round(m.basis * m.high) - (m.entity ? netDebt : 0) })

export interface AssetLine {
  label: string
  side: 'asset' | 'debt'
  book: Cents
  /** Fair value; null: the book value. */
  market: Cents | null
}
/** Substanzwert: fair values of the assets less the debts, § 11 Abs. 2 Satz 3 BewG. */
export const assetValue = (lines: AssetLine[]): { assets: Cents; debts: Cents; hidden: Cents; value: Cents } => {
  const fair = (l: AssetLine) => l.market ?? l.book
  const assets = sum(lines.filter((l) => l.side === 'asset').map(fair))
  const debts = sum(lines.filter((l) => l.side === 'debt').map(fair))
  const hidden = sum(lines.map((l) => (l.side === 'asset' ? 1 : -1) * (fair(l) - l.book)))
  return { assets, debts, hidden, value: assets - debts }
}

export interface ValuationInput {
  /** Valuation date. */
  date: string
  /** Part of the company that is valued, percent. */
  share: number
  simplified: Omit<SimplifiedInput, 'assetValue'>
  discount: DiscountInput
  multiples: Multiple[]
  assets: AssetLine[]
}
export interface ValuationSummary {
  asset: ReturnType<typeof assetValue>
  simplified: SimplifiedResult
  rates: DiscountRates
  earnings: DiscountResult
  entity: DiscountResult
  multiples: (Multiple & { lowValue: Cents; highValue: Cents })[]
  /** One bar per method. */
  bars: { key: string; label: string; low: Cents; mid: Cents; high: Cents }[]
}
export function valueCompany(i: ValuationInput): ValuationSummary {
  const asset = assetValue(i.assets)
  const simplified = simplifiedValue({ ...i.simplified, assetValue: asset.value })
  const rates = discountRates(i.discount)
  const earnings = earningsValue(i.discount, rates)
  const entity = entityValue(i.discount, rates)
  const multiples = i.multiples.map((m) => {
    const { low, high } = multipleValue(m, i.discount.debt - i.discount.cash)
    return { ...m, lowValue: low, highValue: high }
  })
  const range = (method: 'earnings' | 'entity', mid: Cents) => {
    const s = sensitivity(i.discount, method)
    return { low: s.values[3]![1]!, mid, high: s.values[1]![1]! }
  }
  const bars = [
    { key: 'asset', label: 'Substanzwert', low: asset.value, mid: asset.value, high: asset.value },
    ...(i.simplified.years.length ? [{ key: 'simplified', label: 'Vereinfachtes Ertragswertverfahren', low: simplified.value, mid: simplified.value, high: simplified.value }] : []),
    ...(i.discount.years.length ? [{ key: 'earnings', label: 'Ertragswert', ...range('earnings', earnings.value) }, { key: 'entity', label: 'Discounted Cashflow', ...range('entity', entity.value) }] : []),
    ...multiples.map((m, n) => ({ key: `multiple${n}`, label: `Multiplikator ${m.label}`, low: m.lowValue, mid: round((m.lowValue + m.highValue) / 2), high: m.highValue })),
  ]
  return { asset, simplified, rates, earnings, entity, multiples, bars }
}
