import { addMonths } from '../dates.ts'
import { allocate, type Cents, percentOf, round, sum } from '../money.ts'
import { bwaRows, withSums } from './bwa.ts'
import { type Loan, loanSchedule } from './loan.ts'

/**
 * percent: last year plus or minus. year: a total for the year. months: twelve figures. share: percent of turnover.
 * drivers: quantity × price. lists: only what staff, investments, loans or the tax rate bring.
 */
export type RowMethod = 'percent' | 'year' | 'months' | 'share' | 'drivers' | 'lists'
export interface RowPlan {
  method: RowMethod
  percent?: number
  year?: Cents
  /** season: like last year. even: the same every month. */
  spread?: 'season' | 'even'
  months?: Cents[]
  share?: number
}
export interface Driver {
  name: string
  unit: string
  quantity: number
  price: Cents
}
export interface StaffLine {
  name: string
  count: number
  /** Gross pay per month and head. */
  pay: Cents
  from: string | null
  to: string | null
  /** Extra monthly salaries per year, paid in November. */
  extra: number
  raise: number
  raiseFrom: string | null
}
export interface Investment {
  name: string
  amount: Cents
  month: string
  years: number
}
export interface PlanLoan extends Loan {
  /** Month of the payout. A loan that exists already starts with its debt at the beginning of the plan. */
  start: string
  existing: boolean
}
export interface PlanParams {
  customerDays: number
  supplierDays: number
  /** Effective VAT rate per BWA row, from last year's bookings. */
  vat: Record<string, number>
  vatPeriod: 'month' | 'quarter' | 'year' | 'none'
  vatMethod: 'soll' | 'ist' | 'none'
  vatExtension: boolean
  investmentVat: number
  /** Employer's share on top of gross pay, in percent. */
  socialRate: number
  /** Taxes on the result, in percent, and what is prepaid each quarter. */
  taxRate: number
  taxPrepayment: Cents
  withdrawals: Cents
  contribution: Cents
  contributionMonth: string | null
  creditLine: Cents
  overdraftRate: number
  growthRevenue: number
  growthCosts: number
}
export type ScenarioName = 'base' | 'better' | 'worse'
export interface Scenario {
  revenue: number
  material: number
  costs: number
  customerDays: number
}
export interface Opening {
  fixed: Cents
  stock: Cents
  receivables: Cents
  otherAssets: Cents
  cash: Cents
  equity: Cents
  provisions: Cents
  loans: Cents
  payables: Cents
  vat: Cents
  otherLiabilities: Cents
}
export interface PlanData {
  /** Last year per BWA row, aligned with the first twelve months of the plan. */
  base: Record<string, Cents[]>
  opening: Opening
  years: number
  rows: Record<string, RowPlan>
  drivers: Driver[]
  staff: StaffLine[]
  investments: Investment[]
  loans: PlanLoan[]
  params: PlanParams
  scenarios: Record<Exclude<ScenarioName, 'base'>, Scenario>
}

export const cashRows = [
  ['customers', 'Zahlungen von Kunden'],
  ['otherIn', 'Übrige Einzahlungen'],
  ['suppliers', 'Lieferanten'],
  ['personnel', 'Löhne und Sozialabgaben'],
  ['otherOut', 'Übrige Kosten'],
  ['interest', 'Zinsen'],
  ['vat', 'Umsatzsteuer an das Finanzamt'],
  ['taxes', 'Ertragsteuern'],
  ['investments', 'Investitionen'],
  ['loanIn', 'Neue Kredite'],
  ['repayment', 'Tilgung'],
  ['owner', 'Einlagen und Entnahmen'],
] as const
export type CashKey = (typeof cashRows)[number][0]
export const assetRows = [
  ['fixed', 'Anlagevermögen'],
  ['stock', 'Vorräte'],
  ['receivables', 'Forderungen an Kunden'],
  ['otherAssets', 'Übrige Forderungen'],
  ['cash', 'Bank und Kasse'],
] as const
export const liabilityRows = [
  ['equity', 'Eigenkapital'],
  ['provisions', 'Rückstellungen'],
  ['loans', 'Bankdarlehen'],
  ['overdraft', 'Kontokorrent'],
  ['payables', 'Schulden bei Lieferanten'],
  ['vat', 'Umsatzsteuer'],
  ['otherLiabilities', 'Übrige Verbindlichkeiten'],
] as const
export type BalanceKey = (typeof assetRows)[number][0] | (typeof liabilityRows)[number][0]

export interface PlanResult {
  months: string[]
  rows: Record<string, Cents[]>
  cash: Record<CashKey, Cents[]>
  /** Bank and cash at the end of each month, negative when overdrawn. */
  liquidity: Cents[]
  /** Position before the first month, then the end of each month. */
  balance: Record<BalanceKey, Cents[]>
  loans: { name: string; interest: Cents[]; repayment: Cents[]; rest: Cents[] }[]
  assets: { name: string; amount: Cents; month: string; depreciation: Cents[] }[]
  staff: { name: string; cost: Cents[] }[]
}

const noChange: Scenario = { revenue: 0, material: 0, costs: 0, customerDays: 0 }
const incomeRows = ['sonst_erloese', 'zinsertrag', 'neutr_ertrag', 'unbesetzt']
/** Rows that move no money. */
const silentRows = ['abschreibung', 'bestand', 'eigenleistungen', 'verr_kalk']
/** Rows that neither grow nor follow a scenario by themselves. */
const steadyRows = ['abschreibung', 'zinsaufwand', 'neutr_aufwand', 'steuern_ee']
const changed = (value: Cents, percent: number) => round(value * (1 + percent / 100))

export function planMonths(start: string, firstYear: number, years: number): string[] {
  return Array.from({ length: firstYear + (years - 1) * 12 }, (_, i) => addMonths(`${start.slice(0, 7)}-01`, i).slice(0, 7))
}

function staffCost(line: StaffLine, months: string[], socialRate: number): Cents[] {
  return months.map((m) => {
    if ((line.from && m < line.from) || (line.to && m > line.to)) return 0
    const pay = line.raiseFrom && m >= line.raiseFrom ? changed(line.pay, line.raise) : line.pay
    const gross = round(pay * line.count * (1 + (m.endsWith('-11') ? line.extra : 0)))
    return gross + percentOf(gross, socialRate)
  })
}

/** § 7 Abs. 1 EStG: equal parts, from the month of purchase. */
function depreciation(item: Investment, months: string[]): Cents[] {
  const first = months.indexOf(item.month)
  const parts = allocate(item.amount, Array(Math.max(1, Math.round(item.years * 12))).fill(1) as number[])
  return months.map((_, i) => (first < 0 || i < first ? 0 : (parts[i - first] ?? 0)))
}

/** Spreads payments that arrive after `days` over the months behind. */
function delayed(amounts: Cents[], days: number): Cents[] {
  const lag = Math.max(0, days) / 30
  const whole = Math.floor(lag)
  const paid = amounts.map(() => 0)
  amounts.forEach((amount, m) => {
    const early = round(amount * (1 - (lag - whole)))
    if (m + whole < paid.length) paid[m + whole]! += early
    if (m + whole + 1 < paid.length) paid[m + whole + 1]! += amount - early
  })
  return paid
}
/** Items open at the start are paid within the usual term. */
const openAtStart = (amount: Cents, days: number, length: number): Cents[] => {
  const spread = allocate(amount, Array(Math.max(1, Math.ceil(days / 30))).fill(1) as number[])
  return Array.from({ length }, (_, i) => spread[i] ?? 0)
}
const added = (a: Cents[], b: Cents[]) => a.map((x, i) => x + b[i]!)

/** Months until the VAT of month m is paid: the 10th of the next month, one later with Dauerfristverlängerung (§ 18 UStG, § 46 UStDV). */
function vatLag(month: string, p: PlanParams): number {
  const n = Number(month.slice(5))
  const extra = p.vatExtension ? 1 : 0
  if (p.vatPeriod === 'month') return 1 + extra
  if (p.vatPeriod === 'quarter') return ((3 - (n % 3)) % 3) + 1 + extra
  return 12 - n + 7
}

function planRows(d: PlanData, months: string[], first: number, s: Scenario) {
  const growth = (i: number, percent: number) => (i < first ? 1 : (1 + percent / 100) ** Math.ceil((i - first + 1) / 12))
  /** Later years repeat the first one with the yearly growth. */
  const extend = (values: Cents[], percent: number) => months.map((_, i) => (i < first ? values[i]! : round(values[(i - first) % first]! * growth(i, percent))))
  const season = (id: string) => {
    const weights = (d.base[id] ?? []).slice(0, first).map((v) => Math.max(0, v))
    return sum(weights) > 0 ? weights : (Array(first).fill(1) as number[])
  }
  const firstYear = (id: string, plan: RowPlan, turnover: Cents[]): Cents[] => {
    const base = Array.from({ length: first }, (_, i) => d.base[id]?.[i] ?? 0)
    if (plan.method === 'percent') return base.map((v) => changed(v, plan.percent ?? 0))
    if (plan.method === 'year') return allocate(plan.year ?? 0, plan.spread === 'even' ? (Array(first).fill(1) as number[]) : season(id))
    if (plan.method === 'months') return Array.from({ length: first }, (_, i) => plan.months?.[i] ?? 0)
    if (plan.method === 'share') return turnover.slice(0, first).map((v) => percentOf(v, plan.share ?? 0))
    if (plan.method === 'drivers') return allocate(sum(d.drivers.map((x) => round(x.quantity * x.price))), season(id))
    return Array(first).fill(0) as number[]
  }
  const rows: Record<string, Cents[]> = {}
  const plain = (id: string) => d.rows[id] ?? { method: 'percent', percent: 0 }
  rows.umsatz = extend(firstYear('umsatz', plain('umsatz'), []), d.params.growthRevenue).map((v) => changed(v, s.revenue))
  for (const row of bwaRows) {
    if (row.type !== 'accounts' || row.id === 'umsatz') continue
    const plan = plain(row.id)
    if (plan.method === 'share') {
      rows[row.id] = rows.umsatz.map((v) => changed(percentOf(v, plan.share ?? 0), row.id === 'material' ? s.material : 0))
      continue
    }
    const income = row.side === 'credit'
    const fixed = income || steadyRows.includes(row.id)
    const values = extend(firstYear(row.id, plan, rows.umsatz), row.id === 'material' ? d.params.growthRevenue : fixed ? 0 : d.params.growthCosts)
    // Material follows the turnover, the price change comes on top.
    rows[row.id] = values.map((v) => (row.id === 'material' ? changed(changed(v, s.revenue), s.material) : fixed ? v : changed(v, s.costs)))
  }
  const staff = d.staff.map((line) => ({ name: line.name, cost: staffCost(line, months, d.params.socialRate).map((v, i) => round(changed(v, s.costs) * growth(i, d.params.growthCosts))) }))
  const assets = d.investments.map((item) => ({ name: item.name, amount: item.amount, month: item.month, depreciation: depreciation(item, months) }))
  for (const line of staff) rows.personal = added(rows.personal!, line.cost)
  for (const item of assets) rows.abschreibung = added(rows.abschreibung!, item.depreciation)
  return { rows, staff, assets }
}

/** Result, liquidity and balance sheet month by month; the three always agree. `firstYear` is the number of months in the first year. */
export function computePlan(d: PlanData, start: string, firstYear = 12, scenario: ScenarioName = 'base'): PlanResult {
  const p = d.params
  const s = scenario === 'base' ? noChange : d.scenarios[scenario]
  const months = planMonths(start, firstYear, d.years)
  const length = months.length
  const { rows, staff, assets } = planRows(d, months, firstYear, s)
  const rate = (id: string) => (p.vatMethod === 'none' ? 0 : (p.vat[id] ?? 0))
  const tax = (id: string) => rows[id]!.map((v) => percentOf(v, rate(id)))
  const zero = () => Array(length).fill(0) as Cents[]

  /** Month of the payout; -1 for loans that run already or start later. */
  const payout = (loan: PlanLoan) => (loan.existing ? -1 : months.indexOf(loan.start))
  const loans = d.loans.map((loan) => {
    const paid = payout(loan)
    const plan = loan.existing || paid >= 0 ? loanSchedule(loan) : []
    const part = months.map((_, i) => plan[i - paid - 1])
    return { name: loan.name, interest: part.map((x) => x?.interest ?? 0), repayment: part.map((x) => x?.repayment ?? 0), rest: part.map((x, i) => x?.rest ?? (i === paid ? loan.amount : 0)) }
  })
  for (const loan of loans) rows.zinsaufwand = added(rows.zinsaufwand!, loan.interest)

  const customerDays = Math.max(0, p.customerDays + s.customerDays)
  const salesVat = tax('umsatz')
  const invoiced = added(rows.umsatz!, salesVat)
  const collected = added(delayed(invoiced, customerDays), openAtStart(d.opening.receivables, p.customerDays, length))
  const materialVat = tax('material')
  const bought = added(rows.material!, materialVat)
  const paidSuppliers = added(delayed(bought, p.supplierDays), openAtStart(d.opening.payables, p.supplierDays, length))

  const cash = Object.fromEntries(cashRows.map(([key]) => [key, zero()])) as Record<CashKey, Cents[]>
  cash.customers = collected
  cash.suppliers = paidSuppliers.map((v) => -v)
  const costRows = bwaRows.filter((r) => r.type === 'accounts' && r.side === 'debit' && !silentRows.includes(r.id) && !['material', 'personal', 'zinsaufwand', 'steuern_ee'].includes(r.id)).map((r) => r.id)
  const inputVat = added(materialVat, d.investments.reduce((all, item) => {
    const m = months.indexOf(item.month)
    if (m >= 0) all[m]! += percentOf(item.amount, p.vatMethod === 'none' ? 0 : p.investmentVat)
    return all
  }, zero()))
  const outputDue = p.vatMethod === 'ist' ? delayed(salesVat, customerDays) : [...salesVat]
  const outputBooked = [...salesVat]
  for (const id of incomeRows) {
    const vat = tax(id)
    cash.otherIn = added(cash.otherIn, added(rows[id]!, vat))
    vat.forEach((v, i) => ((outputDue[i]! += v), (outputBooked[i]! += v)))
  }
  for (const id of costRows) {
    const vat = tax(id)
    cash.otherOut = cash.otherOut.map((v, i) => v - rows[id]![i]! - vat[i]!)
    vat.forEach((v, i) => (inputVat[i]! += v))
  }
  cash.personnel = rows.personal!.map((v) => -v)
  months.forEach((month, m) => {
    const target = m + vatLag(month, p)
    if (p.vatPeriod !== 'none' && target < length) cash.vat[target]! -= outputDue[m]! - inputVat[m]!
  })
  const openingVatPaid = Math.min(length - 1, p.vatExtension ? 1 : 0)
  if (p.vatPeriod !== 'none') cash.vat[openingVatPaid]! -= d.opening.vat
  for (const item of d.investments) {
    const m = months.indexOf(item.month)
    if (m >= 0) cash.investments[m]! -= item.amount + percentOf(item.amount, p.vatMethod === 'none' ? 0 : p.investmentVat)
  }
  d.loans.forEach((loan, i) => {
    const m = payout(loan)
    if (m >= 0) cash.loanIn[m]! += loan.amount
    cash.repayment = cash.repayment.map((v, k) => v - loans[i]!.repayment[k]!)
  })
  months.forEach((month, m) => {
    cash.owner[m] = (month === p.contributionMonth ? p.contribution : 0) - p.withdrawals
  })

  const balance = Object.fromEntries([...assetRows, ...liabilityRows].map(([key]) => [key, [] as Cents[]])) as Record<BalanceKey, Cents[]>
  const state = { ...d.opening }
  const note = () => {
    for (const key of ['fixed', 'stock', 'receivables', 'equity', 'loans', 'payables', 'otherLiabilities'] as const) balance[key].push(state[key])
    balance.cash.push(Math.max(0, state.cash))
    balance.overdraft.push(Math.max(0, -state.cash))
    balance.provisions.push(Math.max(0, state.provisions))
    balance.vat.push(Math.max(0, state.vat))
    balance.otherAssets.push(state.otherAssets + Math.max(0, -state.provisions) + Math.max(0, -state.vat))
  }
  note()
  const taxByRate = d.rows.steuern_ee?.method === 'lists'
  const liquidity: Cents[] = []
  let yearResult = 0
  let accrued = 0
  months.forEach((month, m) => {
    if (m === 0 || (m - firstYear) % 12 === 0) yearResult = accrued = 0
    rows.zinsaufwand![m]! += round((Math.max(0, -state.cash) * p.overdraftRate) / 1200)
    cash.interest[m] = -rows.zinsaufwand![m]!
    const single = Object.fromEntries(bwaRows.filter((r) => r.type === 'accounts').map((r) => [r.id, [rows[r.id]![m]!]]))
    const before = withSums(single, 1).ergebnis_vor_steuern![0]!
    yearResult += before
    if (taxByRate) {
      const wanted = percentOf(Math.max(0, yearResult), p.taxRate)
      rows.steuern_ee![m] = wanted - accrued
      accrued = wanted
      cash.taxes[m] = Number(month.slice(5)) % 3 === 0 ? -p.taxPrepayment : 0
      state.provisions += rows.steuern_ee![m]! + cash.taxes[m]!
    } else cash.taxes[m] = -rows.steuern_ee![m]!

    state.fixed += -rows.abschreibung![m]! + rows.eigenleistungen![m]! + sum(d.investments.filter((i) => i.month === month).map((i) => i.amount))
    state.stock += rows.bestand![m]!
    state.receivables += invoiced[m]! - collected[m]!
    state.payables += bought[m]! - paidSuppliers[m]!
    state.vat += outputBooked[m]! - inputVat[m]! + cash.vat[m]!
    state.loans += cash.loanIn[m]! + cash.repayment[m]!
    state.equity += before - rows.steuern_ee![m]! + cash.owner[m]!
    // Imputed credits have no counterpart in the plan; they would only shift the result.
    state.otherAssets += rows.verr_kalk![m]!
    state.cash += sum(cashRows.map(([key]) => cash[key][m]!))
    liquidity.push(state.cash)
    note()
  })
  return { months, rows: withSums(rows, length), cash, liquidity, balance, loans, assets, staff }
}

export interface PlanFigures {
  /** Lowest liquidity and its month. */
  low: { month: string; amount: Cents }
  equityRatio: number | null
  /** Cash flow before debt service divided by interest and repayment; above 1 the debt can be served. */
  debtService: number | null
  breakEven: Cents | null
}
/** Figures banks ask for, for the months `from`…`to` (indexes, `to` exclusive). */
export function planFigures(r: PlanResult, from: number, to: number): PlanFigures {
  const total = (values: Cents[]) => sum(values.slice(from, to))
  const lowIndex = r.liquidity.slice(from, to).reduce((best, v, i, all) => (v < all[best]! ? i : best), 0) + from
  const assets = sum(assetRows.map(([key]) => r.balance[key][to]!))
  const service = total(r.rows.zinsaufwand!) - total(r.cash.repayment)
  const flow = total(r.rows.vorl_ergebnis!) + total(r.rows.abschreibung!) + total(r.rows.zinsaufwand!)
  const revenue = total(r.rows.umsatz!)
  const margin = revenue - total(r.rows.material!)
  return {
    low: { month: r.months[lowIndex]!, amount: r.liquidity[lowIndex]! },
    equityRatio: assets > 0 ? round((r.balance.equity[to]! * 100) / assets, 1) : null,
    debtService: service > 0 ? round(flow / service, 2) : null,
    breakEven: margin > 0 && revenue > 0 ? round((total(r.rows.gesamtkosten!) + total(r.rows.zinsaufwand!)) / (margin / revenue)) : null,
  }
}
