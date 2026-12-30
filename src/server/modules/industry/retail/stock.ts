import { addMonths, diffDays, endOfMonth, today } from '../../../../core/dates.ts'
import { tradeCheck } from '../../../../core/industry/hotel/figures.ts'
import type { GoodsGroup } from '../../../../core/industry/retail/accounts.ts'
import { type GroupFigures, groupFigures, type StockFigures, stockFigures } from '../../../../core/industry/retail/figures.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { stockList } from '../../invoicing/stock.ts'
import { getChart } from '../../ledger/chart.ts'
import { balances, monthly } from '../../ledger/service.ts'
import { monthsOf } from '../../reports/data.ts'
import { ratios } from '../../reports/service.ts'
import { shopOf } from './settings.ts'

export interface StockValue {
  value: number | null
  /** typed: entered here. articles: quantities and cost prices of the invoicing. books: opening balance of the stock account. */
  from: 'typed' | 'articles' | 'books' | null
}
export interface StockMonth {
  month: string
  values: Record<string, StockValue>
}
const before = (fy: FiscalYear) => addMonths(fy.start, -1).slice(0, 7)

/** Value of each group at the end of every month, starting with the one before the year. */
export function stockMonths(db: Db, client: Client, fy: FiscalYear): StockMonth[] {
  const { groups } = shopOf(db, client)
  const months = [before(fy), ...monthsOf(fy)].filter((m) => m <= today().slice(0, 7))
  const typed = new Map(db.all<{ month: string; groupId: string; value: number }>('SELECT month, groupId, value FROM retailStocks WHERE clientId = ? AND month BETWEEN ? AND ?', [client.id, before(fy), fy.end.slice(0, 7)]).map((r) => [`${r.month}|${r.groupId}`, r.value]))
  const opening = groups.some((g) => g.stock) ? balances(db, client.id, fy, { to: fy.start }) : new Map()
  const articles = groups.some((g) => g.category) ? new Map(months.map((m) => [m, stockList(db, client.id, endOfMonth(`${m}-01`))])) : null
  const valueOf = (g: GoodsGroup, month: string): StockValue => {
    const own = typed.get(`${month}|${g.id}`)
    if (own !== undefined) return { value: own, from: 'typed' }
    if (g.category) return { value: sum(articles!.get(month)!.filter((a) => a.category === g.category).map((a) => a.value)), from: 'articles' }
    const books = month === before(fy) && g.stock ? (opening.get(g.stock)?.opening ?? 0) : 0
    return books > 0 ? { value: books, from: 'books' } : { value: null, from: null }
  }
  return months.map((month) => ({ month, values: Object.fromEntries(groups.map((g) => [g.id, valueOf(g, month)])) }))
}

export function saveStock(db: Db, client: Client, month: string, values: { group: string; value: number | null }[]): void {
  const known = new Set(shopOf(db, client).groups.map((g) => g.id))
  db.tx(() => {
    for (const v of values) {
      if (!known.has(v.group)) throw new AppError('Diese Warengruppe gibt es nicht.', 'group')
      if (v.value === null) db.run('DELETE FROM retailStocks WHERE clientId = ? AND month = ? AND groupId = ?', [client.id, month, v.group])
      else db.run('INSERT OR REPLACE INTO retailStocks (clientId, month, groupId, value) VALUES (?, ?, ?, ?)', [client.id, month, v.group, v.value])
    }
  })
}

export interface GroupRow extends GroupFigures, StockFigures {
  id: string
  name: string
  sales: number
  purchases: number
  opening: number | null
  closing: number | null
  /** Month of the last stock value that is known. */
  closingMonth: string | null
}

/** Gross profit and stock of each goods group from the start of the year to the end of a month. */
export function figuresOf(db: Db, client: Client, fy: FiscalYear, until: string) {
  const shop = shopOf(db, client)
  const chart = getChart(db, client)
  const to = [until, endOfMonth(today()), fy.end].sort()[0]!
  const last = to.slice(0, 7)
  const days = Math.max(1, diffDays(fy.start, to) + 1)
  const amounts = monthly(db, client.id, fy, { withoutClosing: true }).filter((a) => a.month <= last)
  const stocks = stockMonths(db, client, fy).filter((s) => s.month <= last)
  const add = (accounts: string[], month?: string) => sum(amounts.filter((a) => accounts.includes(a.account) && (!month || a.month === month)).map((a) => a.amount))
  const row = (g: GoodsGroup): GroupRow => {
    const known = stocks.map((s) => ({ month: s.month, value: s.values[g.id]?.value ?? null })).filter((s): s is { month: string; value: number } => s.value !== null)
    const opening = known.find((s) => s.month === before(fy))?.value ?? null
    const closing = known.filter((s) => s.month !== before(fy)).at(-1) ?? null
    const sales = -add(g.revenue)
    const purchases = add(g.goods)
    const f = groupFigures({ sales, purchases, opening, closing: closing?.value ?? null })
    return { id: g.id, name: g.name, sales, purchases, opening, closing: closing?.value ?? null, closingMonth: closing?.month ?? null, ...f, ...stockFigures({ used: f.used, stocks: known.map((s) => s.value), days, sales }) }
  }
  const groups = shop.groups.map(row)
  const mine = new Set(shop.groups.flatMap((g) => [...g.revenue, ...g.goods]))
  const other = [...new Set(amounts.map((a) => a.account))].filter((nr) => !mine.has(nr) && !chart.get(nr)?.name.startsWith('Bestandsveränderung'))
  const rest = { sales: -add(other.filter((nr) => chart.get(nr)?.bwa === 'umsatz')), purchases: add(other.filter((nr) => chart.get(nr)?.bwa === 'material')) }
  const all = (key: 'sales' | 'purchases') => sum(groups.map((g) => g[key]))
  const sales = all('sales') + rest.sales
  // One group without a stock at the start leaves the whole open.
  const used = groups.some((g) => g.problem) ? null : sum(groups.map((g) => g.used!)) + rest.purchases
  const profit = used === null ? null : sales - used
  const averages = groups.map((g) => g.average).filter((v) => v !== null)
  const stock = averages.length ? stockFigures({ used: used === null ? null : sum(groups.filter((g) => g.average !== null).map((g) => g.used!)), stocks: [sum(averages)], days, sales }) : stockFigures({ used: 0, stocks: [], days, sales })
  const closing = groups.some((g) => g.closing !== null) ? sum(groups.map((g) => g.closing ?? 0)) : null
  const assets = client.profitMethod === 'bilanz' && closing ? (ratios(db, client.id, fy, { month: last < fy.start.slice(0, 7) ? undefined : last }).ratios.find((r) => r.id === 'equityRatio')?.parts.find((p) => p.label === 'Bilanzsumme')?.amount ?? 0) : 0
  return {
    from: fy.start, to, groups, rest,
    total: { sales, purchases: all('purchases') + rest.purchases, used, profit, margin: sales > 0 && profit !== null ? Math.round((profit * 1000) / sales) / 10 : null, closing, ...stock, /** Stock in percent of the balance sheet. */ assetShare: assets > 0 && closing ? Math.round((closing * 1000) / assets) / 10 : null },
    months: monthsOf(fy).filter((m) => m <= last).map((month) => ({ month, sales: -sum(shop.groups.map((g) => add(g.revenue, month))), purchases: sum(shop.groups.map((g) => add(g.goods, month))) })),
    openingMonth: before(fy), trade: shop.trade && used !== null ? tradeCheck(shop.trade, sales, used, days / 365) : null,
  }
}

