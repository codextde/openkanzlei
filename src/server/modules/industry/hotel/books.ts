import { today } from '../../../../core/dates.ts'
import { isDrinks, isFood } from '../../../../core/industry/hotel/roles.ts'
import { type TradeCheck, tradeCheck } from '../../../../core/industry/hotel/figures.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { monthly } from '../../ledger/service.ts'
import { monthsOf } from '../../reports/data.ts'
import { type Hotel, hotelOf, rolesOf } from './settings.ts'

export const blocks = ['lodging', 'food', 'drinks', 'other', 'foodGoods', 'drinkGoods', 'stock', 'staff', 'own'] as const
export type Block = (typeof blocks)[number]
export type Amounts = Record<Block, number>

const zero = (): Amounts => Object.fromEntries(blocks.map((b) => [b, 0])) as Amounts

/** Which figure an account belongs to. Meals of owner and staff count at the price of the goods and lower what was used for guests. */
function blockOf(h: Hotel, account: { nr: string; bwa?: string; name: string }): Block | null {
  const role = rolesOf(h, account.nr)[0]
  if (role) return role === 'lodging' ? 'lodging' : isFood(role) ? 'food' : isDrinks(role) ? 'drinks' : 'other'
  if (h.goods.food.includes(account.nr)) return 'foodGoods'
  if (h.goods.drinks.includes(account.nr)) return 'drinkGoods'
  if ([h.other.own7, h.other.own19, h.other.staff7, h.other.staff19].includes(account.nr)) return 'own'
  if (account.bwa === 'umsatz') return 'other'
  if (account.bwa === 'personal') return 'staff'
  return account.bwa === 'material' && account.name.startsWith('Bestandsveränderung') ? 'stock' : null
}
const income = new Set<Block>(['lodging', 'food', 'drinks', 'other', 'own'])

/** Net amounts per month of the year; sales and costs both positive. */
export function byMonth(db: Db, client: Client, fy: FiscalYear): Map<string, Amounts> {
  const chart = getChart(db, client)
  const h = hotelOf(db, client)
  const result = new Map(monthsOf(fy).map((m) => [m, zero()]))
  for (const { account: nr, month, amount } of monthly(db, client.id, fy)) {
    const account = chart.get(nr)
    const block = account && blockOf(h, account)
    const row = result.get(month)
    if (block && row) row[block] += income.has(block) ? -amount : amount
  }
  return result
}

export interface Overview {
  months: (Amounts & { month: string })[]
  total: Amounts
  /** Goods used in percent of the sales they belong to, staff in percent of all sales. */
  shares: { food: number | null; drinks: number | null; staff: number | null; prime: number | null }
  trade: TradeCheck | null
}
const share = (a: number, b: number) => (b > 0 ? Math.round((a * 1000) / b) / 10 : null)

export function overview(db: Db, client: Client, fy: FiscalYear, to: string): Overview {
  const h = hotelOf(db, client)
  const last = [to, today()].sort()[0]!.slice(0, 7)
  const months = [...byMonth(db, client, fy)].filter(([m]) => m <= last).map(([month, a]) => ({ month, ...a }))
  const total = Object.fromEntries(blocks.map((b) => [b, sum(months.map((m) => m[b]))])) as Amounts
  const sales = total.lodging + total.food + total.drinks + total.other
  const goods = total.foodGoods + total.drinkGoods + total.stock - total.own
  return {
    months, total,
    shares: { food: share(total.foodGoods, total.food), drinks: share(total.drinkGoods, total.drinks), staff: share(total.staff, sales), prime: share(total.foodGoods + total.drinkGoods + total.staff, sales) },
    trade: h.trade ? tradeCheck(h.trade, total.food + total.drinks, goods, months.length / 12) : null,
  }
}
