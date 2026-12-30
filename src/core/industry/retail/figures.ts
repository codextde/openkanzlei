import { type Cents, round, sum } from '../../money.ts'

export interface StockFigures {
  average: Cents | null
  /** How often the stock is sold in a year. */
  turnover: number | null
  daysInStock: number | null
  /** Average stock in percent of a year's sales. */
  share: number | null
}
export function stockFigures(i: { used: Cents | null; stocks: Cents[]; days: number; sales: Cents }): StockFigures {
  if (i.stocks.length === 0) return { average: null, turnover: null, daysInStock: null, share: null }
  const average = round(sum(i.stocks) / i.stocks.length)
  const used = i.used ?? 0
  const known = average > 0 && used > 0
  return {
    average,
    turnover: known ? round((used * 365) / i.days / average, 1) : null,
    daysInStock: known ? round((average * i.days) / used, 1) : null,
    share: i.sales > 0 ? round((average * 100 * i.days) / (i.sales * 365), 1) : null,
  }
}

export interface GroupFigures {
  /** null: a stock is missing or cannot be right, see `problem`. */
  used: Cents | null
  profit: Cents | null
  /** Profit in percent of the sales, and of the goods used. */
  margin: number | null
  markup: number | null
  /** opening: there is a stock at the end but none at the start. closing: more is left than was ever there. */
  problem: 'opening' | 'closing' | null
}
/** Goods used: bought, plus the stock at the start, minus the stock at the end. Without stocks: what was bought. */
export function groupFigures(i: { sales: Cents; purchases: Cents; opening: Cents | null; closing: Cents | null }): GroupFigures {
  const used = i.closing === null ? i.purchases : i.purchases + (i.opening ?? 0) - i.closing
  const problem = i.closing === null ? null : i.opening === null ? 'opening' : used < 0 ? 'closing' : null
  if (problem) return { used: null, profit: null, margin: null, markup: null, problem }
  const profit = i.sales - used
  return { used, profit, margin: i.sales > 0 ? round((profit * 100) / i.sales, 1) : null, markup: used > 0 ? round((profit * 100) / used, 1) : null, problem }
}
