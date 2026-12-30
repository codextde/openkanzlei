import { statementWords } from '../../../core/closing/entity.ts'
import { addMonths, diffDays, endOfMonth, today } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import { type AccountMonths, type Bwa, buildBwa } from '../../../core/reports/bwa.ts'
import type { BwaScheme } from '../../../core/reports/scheme.ts'
import { buildCashflow, type CashRow, isMoney, type Movement } from '../../../core/reports/cashflow.ts'
import { buildRatios, type Ratio } from '../../../core/reports/ratios.ts'
import { type AccountBalance, buildStatement, type Method, type Size, type Statement } from '../../../core/reports/statements.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { clientSetting, type FiscalYear } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { balances, monthly } from '../ledger/service.ts'
import { accountOf, balancesAt, checkDay, clientOf, legalGroup, monthsOf, type Opening, previousYear, type ReportBook, yearBefore } from './data.ts'

export { type EurReport, eur } from './cashBasis.ts'
export type { Statement, StatementNode } from '../../../core/reports/statements.ts'
export { flatten, position } from '../../../core/reports/statements.ts'
export { type Bwa, type BwaRow, bwaRow } from '../../../core/reports/bwa.ts'

/** How the cost of sales format spreads expenses: by cost centre first, then by BWA row. */
export interface FunctionRules {
  rows: Record<string, string>
  cost1: Record<string, string>
}
export const defaultFunctionRules: FunctionRules = {
  rows: { bestand: 'ukv.2', eigenleistungen: 'ukv.2', material: 'ukv.2', personal: 'ukv.2', abschreibung: 'ukv.2', reparatur: 'ukv.2', werbung_reise: 'ukv.4', warenabgabe: 'ukv.4', raum: 'ukv.5', versicherung: 'ukv.5', besondere: 'ukv.5', kfz: 'ukv.4', sonstige: 'ukv.5' },
  cost1: {},
}
export const functionRules = (client: Client): FunctionRules => clientSetting(client, 'ukv', defaultFunctionRules)

export interface HgbStatement extends Statement {
  from: string
  to: string
  /** Balance sheet date and P&L period of the comparison; null in the first year. */
  previousTo: string | null
  previousProfitTo: string | null
  method: Method
  size: Size
  book: ReportBook
  legal: ReturnType<typeof legalGroup>
  /** carried: nobody booked the opening balances yet, the closing balances of last year are used. */
  opening: Opening
}
export interface StatementQuery {
  /** Report date inside the year; the last day when missing. */
  to?: string
  book?: ReportBook
  method?: Method
  size?: Size
  /** § 276 HGB: rows 1 to 5 as Rohergebnis. */
  grossResult?: boolean
}

function withFunctions(db: Db, client: Client, chart: Chart, fy: FiscalYear, to: string, book: ReportBook, list: AccountBalance[]): AccountBalance[] {
  const rules = functionRules(client)
  const parts = db.all<{ account: string; cost1: string | null; amount: number }>(
    `SELECT account, cost1, SUM(debit - credit) AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND date <= ? AND book IN ('all', ?) GROUP BY account, cost1`,
    [client.id, fy.id, to, book],
  )
  const functions = new Map<string, Record<string, number>>()
  for (const { account: nr, cost1, amount } of parts) {
    const account = accountOf(chart, nr)
    if (!account.hgb?.startsWith('guv.')) continue
    const target = account.hgbUkv ?? rules.cost1[cost1 ?? ''] ?? rules.rows[account.bwa ?? ''] ?? 'ukv.7'
    const row = functions.get(nr) ?? {}
    row[target] = (row[target] ?? 0) + amount
    functions.set(nr, row)
  }
  return list.map((b) => ({ ...b, functions: functions.get(b.account.nr) }))
}

/** Balance sheet and P&L of a year, or of the year so far, with last year beside them. */
export function hgbStatement(db: Db, clientId: number, fy: FiscalYear, q: StatementQuery = {}): HgbStatement {
  const client = clientOf(db, clientId)
  if (fy.clientId !== clientId) throw new AppError('Dieses Wirtschaftsjahr gibt es nicht.')
  const chart = getChart(db, client)
  const { book = 'hgb', method = 'gkv', size = 'gross' } = q
  const to = checkDay(fy, q.to ?? fy.end)
  const before = previousYear(db, fy)
  const at = (year: FiscalYear, day: string) => {
    const { list, state } = balancesAt(db, client, year, day, book)
    return { list: method === 'ukv' ? withFunctions(db, client, chart, year, day, book, list) : list, state }
  }
  const interim = to < fy.end
  const previousProfitTo = before && (interim ? [yearBefore(to), before.end].sort()[0]! : before.end)
  const current = at(fy, to)
  const previous = before ? at(before, before.end).list : []
  const previousResult = before && interim && previousProfitTo! >= before.start ? at(before, previousProfitTo!).list : previous
  const collective = { customer: chart.std(chart.collectiveAccount('customer')), supplier: chart.std(chart.collectiveAccount('supplier')) }
  const statement = buildStatement(current.list, previous, { legal: legalGroup(client), size, method, grossResult: q.grossResult, interim, collective, ...statementWords(client.legalForm) }, previousResult)
  return { ...statement, from: fy.start, to, previousTo: before?.end ?? null, previousProfitTo, method, size, book, legal: legalGroup(client), opening: current.state }
}

export interface BwaQuery {
  /** "2026-03"; the last full month with bookings when missing. */
  month?: string
  /** Fill `amount` and `previous` of the rows with the year so far instead of the month. */
  cumulative?: boolean
  /** Leave the year-end entries out. */
  withoutClosing?: boolean
  cost1?: string
  cost2?: string
  book?: ReportBook
  /** Rows of the BWA; the standard ones when missing. All calculations on top of a BWA use the standard rows. */
  scheme?: BwaScheme
}

/** The month to show without a choice: the last full month with bookings, or the running one when there is nothing before it. */
export function lastMonth(db: Db, fy: FiscalYear): string {
  const first = fy.start.slice(0, 7)
  const booked = db.value<string>("SELECT MAX(substr(date, 1, 7)) FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase <> 'open'", [fy.clientId, fy.id]) ?? first
  const full = addMonths(`${today().slice(0, 7)}-01`, -1).slice(0, 7)
  return booked > full && full >= first ? full : booked
}

export function accountMonths(db: Db, client: Client, fy: FiscalYear, q: Omit<BwaQuery, 'month' | 'cumulative' | 'scheme'> = {}): AccountMonths[] {
  const chart = getChart(db, client)
  const months = monthsOf(fy)
  const before = previousYear(db, fy)
  const result = new Map<string, AccountMonths>()
  const add = (year: FiscalYear, field: 'months' | 'previousMonths', shift: (month: string) => string) => {
    for (const { account: nr, month, amount } of monthly(db, client.id, year, q)) {
      let row = result.get(nr)
      if (!row) result.set(nr, (row = { account: accountOf(chart, nr), months: months.map(() => 0), previousMonths: months.map(() => 0) }))
      const index = months.indexOf(shift(month))
      if (index >= 0) row[field][index]! += amount
    }
  }
  add(fy, 'months', (m) => m)
  if (before) add(before, 'previousMonths', (m) => `${Number(m.slice(0, 4)) + 1}${m.slice(4)}`)
  return [...result.values()]
}

/** Short-term profit and loss (betriebswirtschaftliche Auswertung). */
export function bwa(db: Db, clientId: number, fy: FiscalYear, q: BwaQuery = {}): Bwa {
  const client = clientOf(db, clientId)
  const { month = lastMonth(db, fy), cumulative, scheme, ...rest } = q
  const months = monthsOf(fy)
  if (!months.includes(month)) throw new AppError(`Der Monat liegt nicht im Wirtschaftsjahr ${fy.name}.`, 'month')
  return buildBwa(accountMonths(db, client, fy, rest), months, month, { cumulative, scheme, chart: client.chart, length: client.accountLength })
}

/** Fixed assets: what of the movement was depreciation and what was sold. */
function assetMovements(db: Db, chart: Chart, fy: FiscalYear, to: string, book: ReportBook): Map<string, { written: number; disposed: number }> {
  const rows = db.all<{ entryId: number; account: string; debit: number; credit: number }>(
    "SELECT entryId, account, debit, credit FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase <> 'open' AND date <= ? AND book IN ('all', ?) ORDER BY entryId", [fy.clientId, fy.id, to, book])
  const result = new Map<string, { written: number; disposed: number }>()
  const isAsset = (nr: string) => accountOf(chart, nr).hgb?.startsWith('aktiva.A') ?? false
  for (let i = 0; i < rows.length; ) {
    const start = i
    while (rows[i]?.entryId === rows[start]!.entryId) i++
    const entry = rows.slice(start, i)
    const assets = entry.filter((r) => isAsset(r.account))
    if (!assets.length || assets.length === entry.length) continue
    const written = entry.some((r) => /^guv\.(7a|12)$/.test(accountOf(chart, r.account).hgb ?? '') || /Zuschreibung/.test(accountOf(chart, r.account).name))
    for (const r of assets) {
      const line = result.get(r.account) ?? { written: 0, disposed: 0 }
      if (written) line.written += r.debit - r.credit
      else line.disposed -= r.credit
      result.set(r.account, line)
    }
  }
  return result
}

export interface Cashflow {
  to: string
  previousTo: string | null
  rows: (CashRow & { previous: number })[]
  /** Movements by balance sheet position: where money went and where it came from (Bewegungsbilanz). */
  uses: { label: string; amount: number }[]
  sources: { label: string; amount: number }[]
  opening: Opening
}

/** Cash flow statement after DRS 21 (indirect) and the movement balance. */
export function cashflow(db: Db, clientId: number, fy: FiscalYear, q: { to?: string; book?: ReportBook } = {}): Cashflow {
  const client = clientOf(db, clientId)
  const chart = getChart(db, client)
  const book = q.book ?? 'hgb'
  const to = checkDay(fy, q.to ?? fy.end)
  const compute = (year: FiscalYear, day: string) => {
    const { opening, state } = balancesAt(db, client, year, day, book)
    const assets = assetMovements(db, chart, year, day, book)
    const movements: Movement[] = [...balances(db, clientId, year, { to: day, book }).values()].map((b) => ({ account: accountOf(chart, b.account), debit: b.debit, credit: b.credit, ...assets.get(b.account) }))
    const fund = sum([...opening].filter(([nr]) => isMoney(accountOf(chart, nr))).map(([, amount]) => amount))
    return { ...buildCashflow(movements, fund), movements, state }
  }
  const now = compute(fy, to)
  const before = previousYear(db, fy)
  const previousTo = before && [yearBefore(to), before.end].sort()[0]!
  const last = before && previousTo! >= before.start ? compute(before, previousTo!) : null
  const ids = [...new Set([...now.rows, ...(last?.rows ?? [])].map((r) => r.id))]
  const order = (id: string) => cashOrder.indexOf(id)
  const rows = ids.sort((a, b) => order(a) - order(b)).map((id) => {
    const row = now.rows.find((r) => r.id === id)
    const old = last?.rows.find((r) => r.id === id)
    return { ...(row ?? { ...old!, amount: 0, accounts: [] }), previous: old?.amount ?? 0 }
  })
  const flows = new Map<string, number>()
  for (const m of now.movements) {
    const home = m.account.hgbLegal?.[legalGroup(client)] ?? m.account.hgb
    const id = home?.startsWith('guv.') ? 'Ergebnis' : home ? movementGroup(home) : 'Konten ohne Bilanzposition'
    flows.set(id, (flows.get(id) ?? 0) + m.debit - m.credit)
  }
  const sorted = [...flows].map(([label, amount]) => ({ label, amount })).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
  return {
    to, previousTo, rows, opening: now.state,
    uses: sorted.filter((f) => f.amount > 0),
    sources: sorted.filter((f) => f.amount < 0).map((f) => ({ ...f, amount: -f.amount })),
  }
}
const cashOrder = ['result', 'depreciation', 'provisions', 'assets', 'liabilities', 'disposalGain', 'interest', 'participation', 'taxExpense', 'taxPaid', 'operating', 'disposals', 'investIntangible', 'investTangible', 'investFinancial', 'grants', 'interestReceived', 'dividendsReceived', 'investing', 'equityIn', 'equityOut', 'loansTaken', 'loansRepaid', 'interestPaid', 'financing', 'unassigned', 'change', 'opening', 'closing']
const groups: [prefix: string, label: string][] = [
  ['aktiva.A', 'Anlagevermögen'], ['aktiva.B.I.', 'Vorräte'], ['aktiva.B.II', 'Forderungen und sonstige Vermögensgegenstände'], ['aktiva.B.IV', 'Kasse und Bank'], ['aktiva', 'Übrige Aktiva'],
  ['passiva.A', 'Eigenkapital, Einlagen und Entnahmen'], ['passiva.B', 'Rückstellungen'], ['passiva.C.2', 'Bankkredite'], ['passiva.C.4', 'Verbindlichkeiten aus L+L'], ['passiva.C', 'Übrige Verbindlichkeiten'],
]
const movementGroup = (home: string) => groups.find(([prefix]) => home.startsWith(prefix))?.[1] ?? 'Übrige Passiva'

export interface RatioReport {
  month: string
  months: string[]
  ratios: (Ratio & { previous: number | null; trend: (number | null)[] })[]
}

/** Key figures of every month from the start of the year to `last`; with `onlyLast` just of that month, which is much faster. */
function courseOf(db: Db, client: Client, year: FiscalYear, last: string, onlyLast = false): { bwa: Bwa; course: Ratio[][] } {
  const chart = getChart(db, client)
  const withBalance = client.profitMethod === 'bilanz'
  const collective = { customer: chart.std(chart.collectiveAccount('customer')), supplier: chart.std(chart.collectiveAccount('supplier')) }
  const months = monthsOf(year)
  const plain = accountMonths(db, client, year)
  const view = buildBwa(plain, months, last)
  const running = new Map(withBalance ? balancesAt(db, client, year, year.start).opening : [])
  const turnover = db.all<{ month: string; kind: 'customer' | 'supplier'; amount: number }>(
    `SELECT substr(p.date, 1, 7) AS month, a.kind, SUM(CASE a.kind WHEN 'customer' THEN p.debit ELSE p.credit END) AS amount FROM postings p JOIN partners a ON a.clientId = p.clientId AND a.account = p.account
     WHERE p.clientId = ? AND p.fiscalYearId = ? AND p.phase <> 'open' GROUP BY month, a.kind`, [client.id, year.id])
  let billed = 0
  let received = 0
  const course = months.slice(0, months.indexOf(last) + 1).flatMap((m, index) => {
    for (const a of plain) running.set(a.account.nr, (running.get(a.account.nr) ?? 0) + a.months[index]!)
    billed += sum(turnover.filter((t) => t.month === m && t.kind === 'customer').map((t) => t.amount))
    received += sum(turnover.filter((t) => t.month === m && t.kind === 'supplier').map((t) => t.amount))
    if (onlyLast && m !== last) return []
    const list = [...running].map(([nr, amount]) => ({ account: accountOf(chart, nr), amount }))
    const balance = withBalance ? buildStatement(list, [], { legal: legalGroup(client), collective }) : null
    return [buildRatios({ balance, bwa: view, index, days: diffDays(year.start, endOfMonth(`${m}-01`)) + 1, billed, received })]
  })
  return { bwa: view, course }
}

/** Key figures and BWA at the end of one month. */
export function ratiosAt(db: Db, clientId: number, fy: FiscalYear, month: string): { bwa: Bwa; ratios: Ratio[] } {
  const { bwa: view, course } = courseOf(db, clientOf(db, clientId), fy, month, true)
  return { bwa: view, ratios: course[0]! }
}

/** Key figures at the end of a month, with the same month last year and the course of the year. */
export function ratios(db: Db, clientId: number, fy: FiscalYear, q: { month?: string } = {}): RatioReport {
  const client = clientOf(db, clientId)
  const month = q.month ?? lastMonth(db, fy)
  const now = courseOf(db, client, fy, month).course
  const before = previousYear(db, fy)
  const lastYear = `${Number(month.slice(0, 4)) - 1}${month.slice(4)}`
  const old = before && monthsOf(before).includes(lastYear) && db.value('SELECT 1 FROM postings WHERE clientId = ? AND fiscalYearId = ? LIMIT 1', [clientId, before.id]) ? courseOf(db, client, before, lastYear, true).course[0]! : []
  return {
    month,
    months: monthsOf(fy).slice(0, now.length),
    ratios: now.at(-1)!.map((r) => ({ ...r, previous: old.find((o) => o.id === r.id)?.value ?? null, trend: now.map((list) => list.find((x) => x.id === r.id)!.value) })),
  }
}
