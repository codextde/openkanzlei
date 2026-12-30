import { addDays, makeDate, today, year } from '../../../../core/dates.ts'
import { costAccounts, drinksTax, type FlatAccount, flatAccounts, flatStandard, regularAccounts } from '../../../../core/industry/farming/accounts.ts'
import { farmRate } from '../../../../core/industry/farming/data.ts'
import { compareFlat, declareDrinks, drinksRest, type FlatComparison, type FlatGroup, flatGroups, flatInvoiceText, flatRate, type FlatSale } from '../../../../core/industry/farming/vat.ts'
import { allocate, type Cents, formatEuro, percentOf, splitGross, sum } from '../../../../core/money.ts'
import { isPeriod, periodAt, periodLabel, periodRange } from '../../../../core/vat/periods.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { post } from '../../ledger/service.ts'
import { vatRhythmOf } from '../../vat/service.ts'
import { packAccount } from '../store.ts'
import { farmSettings } from './settings.ts'

const originOf = (period: string) => `farm:vat:${period}`
const quote = (list: string[]) => list.map((n) => `'${n.replace(/\D/g, '')}'`).join(',')
const running = "p.phase <> 'open' AND p.book IN ('all','hgb')"

export interface Sale {
  date: string
  account: string
  group: FlatGroup
  regularRate: 7 | 19
  amount: Cents
}
/** Sales per day and account, without what was moved to the tax account. */
function salesOf(db: Db, client: Client, accounts: Pick<FlatAccount, 'nr' | 'group' | 'regularRate'>[], from: string, to: string): Sale[] {
  const by = new Map(accounts.map((a) => [packAccount(client, a.nr), a]))
  return db
    .all<{ date: string; account: string; amount: Cents }>(
      `SELECT p.date, p.account, SUM(p.credit - p.debit) AS amount FROM postings p JOIN entries e ON e.id = p.entryId
       WHERE p.clientId = ? AND p.date BETWEEN ? AND ? AND ${running} AND p.account IN (${quote([...by.keys()])}) AND (e.origin IS NULL OR e.origin NOT LIKE 'farm:vat:%')
       GROUP BY p.date, p.account ORDER BY p.date`,
      [client.id, from, to],
    )
    .map((r) => ({ ...r, group: by.get(r.account)!.group, regularRate: by.get(r.account)!.regularRate }))
}
export const flatSales = (db: Db, client: Client, from: string, to: string): Sale[] => salesOf(db, client, [...flatAccounts, flatStandard], from, to)

const rhythmAt = (client: Client, date: string) => vatRhythmOf(client, year(date)) ?? 'year'
/** Tax on drinks already moved to its account. */
const bookedFor = (db: Db, client: Client, period: string): Cents =>
  db.value<number>('SELECT COALESCE(SUM(p.credit - p.debit), 0) FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND p.account = ? AND e.origin = ?', [client.id, packAccount(client, drinksTax.nr), originOf(period)]) ?? 0

export interface FarmPeriod {
  period: string
  label: string
  other: Cents
  forest: Cents
  drinks: Cents
  base: Cents
  tax: Cents
  booked: Cents
  open: Cents
  finished: boolean
}
function periodRow(db: Db, client: Client, period: string): FarmPeriod {
  const { from, to } = periodRange(period)
  const sales = flatSales(db, client, from, to)
  const of = (group: FlatGroup) => sum(sales.filter((s) => s.group === group).map((s) => s.amount))
  const { base, tax } = declareDrinks(sales.filter((s) => s.group === 'drinks').map((s) => ({ date: s.date, gross: s.amount })))
  const booked = bookedFor(db, client, period)
  return { period, label: periodLabel(period), other: of('other'), forest: of('forest'), drinks: of('drinks'), base, tax, booked, open: tax - booked, finished: to < today() }
}
/** Advance return periods that end in the fiscal year. */
export function periodRows(db: Db, client: Client, fy: FiscalYear): FarmPeriod[] {
  const keys: string[] = []
  for (let day = fy.start; day <= fy.end; day = addDays(periodRange(keys.at(-1)!).to, 1)) keys.push(periodAt(day, rhythmAt(client, day)))
  return keys.filter((k) => periodRange(k).to <= fy.end).map((k) => periodRow(db, client, k))
}

/** Moves the tax on drinks and sawmill products from the sales to the tax account; only what is missing. */
export function bookVat(db: Db, client: Client, period: string, userId: number | null): { ids: number[]; amount: Cents } {
  if (!isPeriod(period) || periodAt(periodRange(period).from, rhythmAt(client, periodRange(period).from)) !== period) throw new AppError('Dieser Zeitraum passt nicht zur Voranmeldung des Mandanten.', 'period')
  const row = periodRow(db, client, period)
  if (!row.finished) throw new AppError(`${row.label} läuft noch.`)
  if (row.open === 0) throw new AppError(`Für ${row.label} ist die Steuer schon gebucht.`)
  const { from, to } = periodRange(period)
  const byAccount = new Map<string, Cents>()
  for (const s of flatSales(db, client, from, to)) if (s.group === 'drinks') byAccount.set(s.account, (byAccount.get(s.account) ?? 0) + s.amount)
  const fallback = packAccount(client, flatAccounts.find((a) => a.group === 'drinks')!.nr)
  // Every account gives up the tax of its own sales; what was moved before counts.
  const moved = new Map(db.all<{ account: string; amount: Cents }>(`SELECT p.account, SUM(p.debit - p.credit) AS amount FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND e.origin = ? AND p.account <> ? GROUP BY p.account`, [client.id, originOf(period), packAccount(client, drinksTax.nr)]).map((r) => [r.account, r.amount]))
  const accounts = [...new Set([...byAccount.keys(), ...moved.keys()])]
  const weights = accounts.map((a) => Math.max(0, byAccount.get(a) ?? 0))
  const due = weights.some((w) => w > 0) ? allocate(row.tax, weights) : accounts.map((a) => (a === fallback ? row.tax : 0))
  const lines = accounts.map((account, i) => ({ account, amount: due[i]! - (moved.get(account) ?? 0) })).filter((l) => l.amount !== 0)
  const ids = post(
    db, client.id,
    lines.map((l) => ({ date: to, amount: Math.abs(l.amount), side: l.amount > 0 ? ('S' as const) : ('H' as const), account: l.account, contra: packAccount(client, drinksTax.nr), taxKey: '40', text: `Umsatzsteuer § 24 UStG ${row.label}`, origin: originOf(period) })),
    { userId, origin: 'vat' },
  )
  return { ids, amount: row.open }
}

/** Input tax contained in the costs of the farm, by the rate usual for each account. */
const containedInputTax = (db: Db, client: Client, fy: FiscalYear): Cents => {
  const rates = new Map(costAccounts.map((a) => [packAccount(client, a.nr), a.rate]))
  return sum(
    db
      .all<{ account: string; amount: Cents }>(`SELECT p.account, SUM(p.debit - p.credit) AS amount FROM postings p WHERE p.clientId = ? AND p.fiscalYearId = ? AND ${running} AND p.vatCode IS NULL AND p.account IN (${quote([...rates.keys()])}) GROUP BY p.account`, [client.id, fy.id])
      .map((r) => splitGross(r.amount, rates.get(r.account)!).tax),
  )
}
/** Input tax deducted on the cost accounts of the farm. */
export const deductedInputTax = (db: Db, client: Client, fy: FiscalYear): Cents =>
  db.value<number>(
    `SELECT COALESCE(SUM(t.debit - t.credit), 0) FROM postings t WHERE t.clientId = ? AND t.fiscalYearId = ? AND t.vatRole = 'in' AND t.entryId IN
     (SELECT p.entryId FROM postings p WHERE p.clientId = ? AND p.fiscalYearId = ? AND ${running} AND p.account IN (${quote(costAccounts.map((a) => packAccount(client, a.nr)))}))`,
    [client.id, fy.id, client.id, fy.id],
  ) ?? 0

const add = (a: FlatComparison, b: FlatComparison): FlatComparison => Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v + b[k as keyof FlatComparison]])) as unknown as FlatComparison

export interface Comparison extends FlatComparison {
  sales: boolean
  inputTaxFromBooks: Cents
}
export function comparison(db: Db, client: Client, fy: FiscalYear): Comparison {
  const settings = farmSettings(db, client.id)
  const flat = settings.vat === 'flat'
  const inputTaxFromBooks = flat ? containedInputTax(db, client, fy) : deductedInputTax(db, client, fy)
  const inputTax = settings.inputTax[fy.id] ?? inputTaxFromBooks
  const consumers = settings.consumers
  if (flat) {
    const sales = flatSales(db, client, fy.start, fy.end).map((s): FlatSale => ({ ...s, gross: s.amount }))
    return { ...compareFlat({ sales, consumers, inputTax }), sales: sales.length > 0, inputTaxFromBooks }
  }
  // Booked net: consumers would pay the same final price, businesses the same net price with the flat tax on top.
  const sales = salesOf(db, client, regularAccounts, fy.start, fy.end)
  const toConsumers = sales.map((s) => percentOf(s.amount, consumers))
  const toBusiness = sales.map((s, i) => s.amount - toConsumers[i]!)
  const toFlat = (nets: Cents[], rate: (s: Sale) => number) => sales.map((s, i): FlatSale => ({ ...s, gross: nets[i]! + percentOf(nets[i]!, rate(s)) }))
  return {
    ...add(compareFlat({ sales: toFlat(toConsumers, (s) => s.regularRate), consumers: 100, inputTax }), compareFlat({ sales: toFlat(toBusiness, (s) => flatRate(s.group, s.date)), consumers: 0, inputTax: 0 })),
    sales: sales.length > 0,
    inputTaxFromBooks,
  }
}

export interface TurnoverLimit {
  year: number
  turnover: Cents
  limit: Cents
  over: boolean
}
/** Turnover of the last calendar year decides, all businesses of the entrepreneur together (§ 24 Abs. 1 Satz 1, § 19 Abs. 2 UStG). */
export function turnoverLimit(db: Db, client: Client, taxYear: number): TurnoverLimit {
  const before = taxYear - 1
  const [from, to] = [makeDate(before, 1, 1), makeDate(before, 12, 31)]
  const chart = getChart(db, client)
  const revenue = chart.all().filter((a) => a.kind === 'revenue' && a.hgb === 'guv.1').map((a) => a.nr)
  const all = revenue.length ? (db.value<number>(`SELECT COALESCE(SUM(p.credit - p.debit), 0) FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND p.date BETWEEN ? AND ? AND ${running} AND p.account IN (${quote(revenue)}) AND (e.origin IS NULL OR e.origin NOT LIKE 'farm:vat:%')`, [client.id, from, to]) ?? 0) : 0
  const flatTax = sum(flatSales(db, client, from, to).map((s) => splitGross(s.amount, flatRate(s.group, s.date)).tax))
  const limit = farmRate('flatLimit', makeDate(taxYear, 1, 1))
  const turnover = all - flatTax
  return { year: before, turnover, limit, over: turnover > limit }
}

export function vatView(db: Db, client: Client, fy: FiscalYear) {
  const settings = farmSettings(db, client.id)
  const day = today() < fy.start ? fy.start : today() > fy.end ? fy.end : today()
  const until = settings.optionYear === null ? null : settings.optionYear + farmRate('optionYears', day) - 1
  // The annual return asks for the turnover without tax to pay, line 34.
  const annual = [...new Set([year(fy.start), year(fy.end)])].map((y) => ({ year: y, base: sum(flatSales(db, client, makeDate(y, 1, 1), makeDate(y, 12, 31)).filter((s) => s.group !== 'drinks').map((s) => splitGross(s.amount, flatRate(s.group, s.date)).net)) }))
  return {
    settings,
    boundUntil: until,
    periods: periodRows(db, client, fy),
    comparison: comparison(db, client, fy),
    limit: turnoverLimit(db, client, year(fy.end)),
    rates: (Object.keys(flatGroups) as FlatGroup[]).map((group) => ({ group, label: flatGroups[group], rate: flatRate(group, day), pay: group === 'drinks' ? drinksRest(day) : 0, text: flatInvoiceText(group, day) })),
    annual,
    day,
  }
}

export const limitText = (l: TurnoverLimit): string => `Umsatz ${l.year}: ${formatEuro(l.turnover)}. Die Grenze liegt bei ${formatEuro(l.limit)} (§ 24 Abs. 1 Satz 1 UStG).`
