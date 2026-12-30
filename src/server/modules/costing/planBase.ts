import { bwaRow, bwaRows, rowSign } from '../../../core/costing/bwa.ts'
import type { Opening, PlanData, PlanParams, RowPlan } from '../../../core/costing/plan.ts'
import { addDays, addMonths, monthsBetween, year } from '../../../core/dates.ts'
import { round, sum } from '../../../core/money.ts'
import { corporateTaxRate } from '../../../core/tax/kst.ts'
import { type VatCode, vatRules } from '../../../core/vat/codes.ts'
import type { Db } from '../../db.ts'
import { type Client, corporations } from '../../module.ts'
import { type FiscalYear, fiscalYearAt } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { balances, monthly } from '../ledger/service.ts'
import { positionOf, yearBalances } from './positions.ts'

/** BWA rows of a year per month from the books, accounts rows only, signs as in the BWA. */
export function actualRows(db: Db, client: Client, fy: FiscalYear, filter: { cost1?: string; cost2?: string } = {}): Record<string, number[]> {
  const chart = getChart(db, client)
  const months = monthsBetween(fy.start, fy.end) + 1
  const rows: Record<string, number[]> = {}
  for (const { account, month, amount } of monthly(db, client.id, fy, filter)) {
    const row = bwaRow(chart.get(account)?.bwa ?? '')
    if (!row) continue
    const values = (rows[row.id] ??= Array(months).fill(0) as number[])
    values[monthsBetween(fy.start, `${month}-01`)]! -= amount * rowSign(row)
  }
  return rows
}

export const yearBefore = (db: Db, clientId: number, fy: FiscalYear): FiscalYear | null => fiscalYearAt(db, clientId, addDays(fy.start, -1))

const isVat = (name: string, kind: string) => kind === 'tax_in' || kind === 'tax_out' || /^(Umsatzsteuer|Nachsteuer|Verbindlichkeiten aus Umsatzsteuer)/.test(name)

/** Balance sheet at the start of a year in the lines of the plan. */
export function planOpening(db: Db, client: Client, fy: FiscalYear): Opening {
  const chart = getChart(db, client)
  const { accounts, carried } = yearBalances(db, client, fy, 'opening')
  const o: Opening = { fixed: 0, stock: 0, receivables: 0, otherAssets: 0, cash: 0, equity: -carried, provisions: 0, loans: 0, payables: 0, vat: 0, otherLiabilities: 0 }
  for (const [nr, balance] of accounts) {
    const account = chart.get(nr)
    const id = account && positionOf(account, balance, client)
    if (!account || !id || id.startsWith('guv')) continue
    if (account.bank || account.cash) o.cash += balance
    else if (isVat(account.name, account.kind)) o.vat -= balance
    else if (id.startsWith('aktiva.A')) o.fixed += balance
    else if (id.startsWith('aktiva.B.I.')) o.stock += balance
    else if (id === 'aktiva.B.II.1') o.receivables += balance
    else if (id === 'aktiva.B.IV') o.cash += balance
    else if (id.startsWith('aktiva')) o.otherAssets += balance
    else if (id.startsWith('passiva.A')) o.equity -= balance
    else if (id.startsWith('passiva.B')) o.provisions -= balance
    else if (id === 'passiva.C.2') o.loans -= balance
    else if (id === 'passiva.C.4') o.payables -= balance
    else o.otherLiabilities -= balance
  }
  return o
}

/** Average VAT per BWA row: 19 % on most sales and none on exports gives, say, 17.4. */
function vatRates(db: Db, client: Client, fy: FiscalYear): Record<string, number> {
  const chart = getChart(db, client)
  const net: Record<string, number> = {}
  const tax: Record<string, number> = {}
  for (const p of db.all<{ account: string; vatCode: VatCode | null; amount: number }>("SELECT account, CASE vatRole WHEN 'base' THEN vatCode END AS vatCode, SUM(debit - credit) AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase = 'run' AND book IN ('all','hgb') GROUP BY 1, 2", [client.id, fy.id])) {
    const row = chart.get(p.account)?.bwa
    if (!row) continue
    const rule = p.vatCode ? vatRules[p.vatCode] : null
    net[row] = (net[row] ?? 0) + p.amount
    tax[row] = (tax[row] ?? 0) + (rule?.direction === 'out' || rule?.direction === 'in' ? p.amount * rule.rate : 0)
  }
  return Object.fromEntries(Object.keys(net).flatMap((row) => (net[row] ? [[row, Math.min(19, Math.max(0, round(tax[row]! / net[row]!, 1)))]] : [])))
}

/** A new plan: last year month by month, the terms of payment and tax rates the books show, no change yet. */
export function newPlan(db: Db, client: Client, fy: FiscalYear, years = 1): PlanData {
  const before = yearBefore(db, client.id, fy)
  const actual = before ? actualRows(db, client, before) : {}
  const months = monthsBetween(fy.start, fy.end) + 1
  // The same calendar month of last year, also when one of the years is short.
  const base = Object.fromEntries(
    Object.entries(actual).map(([id, values]) => [id, Array.from({ length: months }, (_, i) => values[monthsBetween(before!.start, addMonths(fy.start, i - 12))] ?? 0)]),
  )
  const vat = before ? vatRates(db, client, before) : {}
  const opening = planOpening(db, client, fy)
  /** Average of the month-end balances against a year of invoices. */
  const days = (kind: 'customer' | 'supplier', row: string) => {
    const yearly = sum(base[row] ?? []) * (1 + (vat[row] ?? 0) / 100)
    if (!before || yearly <= 0) return 14
    const length = monthsBetween(before.start, before.end) + 1
    const chart = getChart(db, client)
    const own = (nr: string) => chart.get(nr)?.kind === kind
    const start = sum([...yearBalances(db, client, before, 'opening').accounts].map(([nr, b]) => (own(nr) ? b : 0)))
    const moves = monthly(db, client.id, before).reduce((n, m) => n + (own(m.account) ? m.amount * (length - monthsBetween(before.start, `${m.month}-01`)) : 0), 0)
    return Math.min(90, Math.max(0, Math.round((Math.abs(start + moves / length) * 365) / yearly)))
  }
  const corporation = corporations.includes(client.legalForm)
  const privateMoney = before ? [...balances(db, client.id, before)].filter(([nr]) => getChart(db, client).get(nr)?.hgb === 'passiva.A.EK.3').reduce((n, [, b]) => n + b.debit - b.credit, 0) : 0
  const params: PlanParams = {
    customerDays: days('customer', 'umsatz'), supplierDays: days('supplier', 'material'), vat, vatPeriod: client.vatPeriod, vatMethod: client.vatMethod, vatExtension: Boolean(client.vatExtension),
    investmentVat: client.vatMethod === 'none' ? 0 : 19, socialRate: 22,
    // Corporation tax with solidarity surcharge and trade tax: § 23 KStG, § 4 SolzG, § 11 GewStG.
    taxRate: corporation ? round(corporateTaxRate(year(fy.start)) * 1.055 + 0.035 * (client.tradeTaxRate ?? 400), 1) : 0,
    taxPrepayment: 0, withdrawals: round(privateMoney / 12), contribution: 0, contributionMonth: null, creditLine: 0, overdraftRate: 9, growthRevenue: 2, growthCosts: 2,
  }
  const total = (id: string) => sum(base[id] ?? [])
  const rows: Record<string, RowPlan> = {}
  for (const row of bwaRows) if (row.type === 'accounts') rows[row.id] = { method: 'percent', percent: 0 }
  rows.abschreibung = { method: 'year', year: total('abschreibung'), spread: 'even' }
  rows.neutr_aufwand = { method: 'year', year: 0, spread: 'even' }
  rows.neutr_ertrag = { method: 'year', year: 0, spread: 'even' }
  rows.steuern_ee = corporation ? { method: 'lists' } : { method: 'percent', percent: 0 }
  return {
    base, opening, years, rows, drivers: [], staff: [], investments: [], loans: [], params,
    scenarios: { better: { revenue: 5, material: 0, costs: 0, customerDays: 0 }, worse: { revenue: -10, material: 3, costs: 2, customerDays: 10 } },
  }
}
