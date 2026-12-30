import type { Account } from '../ledger/types.ts'
import { round } from '../money.ts'

/** Figures over time and against the trade: does the course of the year make sense? */

export interface MonthPoint {
  month: string
  sales: number
  goods: number
  /** Gross profit in percent of the goods used. */
  markup: number | null
  /** Far from the middle of the year. */
  odd: boolean
}
const median = (list: number[]) => {
  const sorted = [...list].sort((a, b) => a - b)
  const half = sorted.length >> 1
  return sorted.length ? (sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2) : 0
}
/** Middle value and spread that single outliers do not shift; 1.4826 makes the spread comparable to a standard deviation. */
export function robust(list: number[]): { middle: number; spread: number } {
  const middle = median(list)
  return { middle, spread: 1.4826 * median(list.map((x) => Math.abs(x - middle))) }
}

export function monthSeries(rows: { month: string; sales: number; goods: number }[]): { points: MonthPoint[]; middle: number | null; spread: number } {
  const markups = rows.map((r) => (r.goods > 0 && r.sales > 0 ? round(((r.sales - r.goods) / r.goods) * 100, 1) : null))
  const known = markups.filter((m): m is number => m !== null)
  const { middle, spread } = robust(known)
  // With fewer than six months there is no pattern to differ from.
  const limit = known.length >= 6 ? Math.max(3 * spread, Math.abs(middle) * 0.25, 10) : Infinity
  return { points: rows.map((r, i) => ({ ...r, markup: markups[i]!, odd: markups[i] !== null && Math.abs(markups[i]! - middle) > limit })), middle: known.length ? middle : null, spread }
}

export interface StructureRow {
  account: string
  name: string
  now: number
  before: number
  /** Share of turnover in percent. */
  share: number
  shareBefore: number
  odd: boolean
}
/** Every cost account as a share of turnover, this year against the last. */
export function structure(now: Map<string, number>, before: Map<string, number>, sales: number, salesBefore: number, name: (nr: string) => string): StructureRow[] {
  const share = (amount: number, base: number) => (base ? round((amount / base) * 100, 2) : 0)
  return [...new Set([...now.keys(), ...before.keys()])]
    .map((account) => {
      const [a, b] = [now.get(account) ?? 0, before.get(account) ?? 0]
      const [s, t] = [share(a, sales), share(b, salesBefore)]
      return { account, name: name(account), now: a, before: b, share: s, shareBefore: t, odd: sales > 0 && salesBefore > 0 && Math.abs(s - t) >= 1 && Math.abs(s - t) >= 0.3 * Math.max(s, t) }
    })
    .filter((r) => r.now || r.before)
    .sort((x, y) => Math.abs(y.now) - Math.abs(x.now))
}

export interface TradeRate {
  from?: number
  to?: number
  markup?: [number, number, number]
  gross1?: [number | null, number | null, number]
  gross2?: [number, number, number]
  half: [number, number, number]
  net: [number, number, number]
}
export interface TradeClass {
  name: string
  rates: TradeRate[]
}
export type RateKey = 'markup' | 'gross1' | 'gross2' | 'half' | 'net'
export const rateNames: Record<RateKey, string> = { markup: 'Rohgewinnaufschlag', gross1: 'Rohgewinn I', gross2: 'Rohgewinn II', half: 'Halbreingewinn', net: 'Reingewinn' }

/** Totals of a year in the layout of the Richtsatzsammlung (part B, numbers 5 and 8). Cents, costs positive. */
export interface TradeFigures {
  sales: number
  goods: number
  /** Wages of the people who make the product; only trades that make something. */
  productionWages: number
  /** Everything else that is neither pay of office staff nor cost of premises. */
  general: number
  /** Pay of administration and sales, rent and own premises. */
  special: number
}
export interface RateRow {
  key: RateKey
  own: number
  low: number | null
  high: number | null
  middle: number
  state: 'below' | 'inside' | 'above'
}
export const classFor = (c: TradeClass, sales: number): TradeRate => c.rates.find((r) => (r.from === undefined || sales > r.from * 100) && (r.to === undefined || sales <= r.to * 100)) ?? c.rates.at(-1)!

/** `yearSales`: turnover of a full year, which picks the class while the year still runs. */
export function compareTrade(c: TradeClass, f: TradeFigures, yearSales = f.sales): { rate: TradeRate; rows: RateRow[] } {
  const rate = classFor(c, yearSales)
  const share = (amount: number) => (f.sales > 0 ? round((amount / f.sales) * 100, 1) : 0)
  const gross1 = f.sales - f.goods
  const gross2 = gross1 - f.productionWages
  const half = (rate.gross2 ? gross2 : gross1) - f.general
  const own: Record<RateKey, number | null> = { markup: f.goods > 0 ? round((gross1 / f.goods) * 100, 1) : null, gross1: share(gross1), gross2: share(gross2), half: share(half), net: share(half - f.special) }
  return {
    rate,
    rows: (Object.keys(rateNames) as RateKey[]).flatMap((key): RateRow[] => {
      const values = rate[key]
      const mine = own[key]
      if (!values || mine === null) return []
      const [low, high, middle] = values
      return [{ key, own: mine, low, high, middle, state: low !== null && mine < low ? 'below' : high !== null && mine > high ? 'above' : 'inside' }]
    }),
  }
}

/** Sorts a year into the layout above. `production` is the part of wages that goes into the product, 0 to 1. */
export function tradeFigures(balances: { account: Account; amount: number }[], production: number): TradeFigures {
  const f: TradeFigures = { sales: 0, goods: 0, productionWages: 0, general: 0, special: 0 }
  for (const { account, amount } of balances) {
    switch (account.bwa) {
      case 'umsatz': case 'bestand': f.sales -= amount; break
      case 'material': f.goods += amount; break
      case 'personal': {
        // Contributions of the employer count as general costs (number 8.3.1).
        if (/sozial|berufsgen|altersv|umlage/i.test(account.name)) f.general += amount
        else {
          const made = Math.round(amount * production)
          f.productionWages += made
          f.special += amount - made
        }
        break
      }
      case 'raum': f.special += amount; break
      // Taxes on income, results outside the business and other income stay out (numbers 8.1 and 8.4.5).
      case 'steuern_ee': case 'neutr_ertrag': case 'neutr_aufwand': case 'sonst_erloese': case 'zinsertrag': case 'eigenleistungen': case 'verr_kalk': break
      default: if (account.kind === 'expense') f.general += amount
    }
  }
  return f
}
