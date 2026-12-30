import richtsatz from '../../../data/richtsatz.json' with { type: 'json' }
import { formatDate } from '../../dates.ts'
import { type Cents, round } from '../../money.ts'

export interface MonthInput {
  rooms: number
  /** Days the house was open. */
  days: number
  sold: number
  /** Persons times nights. */
  guests: number
  /** Net sales of rooms and of food and drinks. */
  lodging: Cents
  food: Cents
  /** Guests at the tables, and seats. */
  covers: number
  seats: number
}
export interface MonthFigures {
  available: number
  occupancy: number | null
  /** Average price of a sold room night. */
  rate: Cents | null
  perRoom: Cents | null
  guestsPerRoom: number | null
  perCover: Cents | null
  /** How often a seat was taken a day. */
  turns: number | null
}
const per = (a: number, b: number, digits = 0) => (b > 0 ? round(a / b, digits) : null)

export function figures(m: MonthInput): MonthFigures {
  const available = m.rooms * m.days
  return {
    available,
    occupancy: per(m.sold * 100, available, 1),
    rate: per(m.lodging, m.sold),
    perRoom: per(m.lodging, available),
    guestsPerRoom: per(m.guests, m.sold, 1),
    perCover: per(m.food, m.covers),
    turns: m.covers ? per(m.covers, m.seats * m.days, 2) : null,
  }
}

type Range = [low: number, high: number, middle: number]
interface TradeClass {
  name: string
  rates: { from?: number; to?: number; markup?: number[]; gross1?: number[] }[]
}
const classes = richtsatz.classes as unknown as TradeClass[]
/** Trades of the official collection that sell food and drinks over the counter or at the table. */
export const foodTrades = classes.filter((c) => /^(Bäckerei|Cafés|Eisdielen|Gast-|Hotels, Gasthöfe|Imbiss|Pizzerien)/.test(c.name)).map((c) => c.name)
export const tradeSource = `${richtsatz.$source.title}, ${richtsatz.$source.publisher}, ${formatDate(richtsatz.$source.date)}`

export interface TradeCheck {
  trade: string
  markup: number
  range: Range
  state: 'low' | 'inside' | 'high'
}
/** Mark-up on the goods used against the official range. `part`: share of the year the figures cover, for the size class. */
export function tradeCheck(trade: string, sales: Cents, goods: Cents, part: number): TradeCheck | null {
  const found = classes.find((c) => c.name === trade)
  if (!found || goods <= 0 || sales <= 0) return null
  const year = sales / 100 / part
  const rate = found.rates.find((r) => (r.from === undefined || year > r.from) && (r.to === undefined || year <= r.to)) ?? found.rates.at(-1)!
  if (!rate.markup) return null
  const range = rate.markup as unknown as Range
  const markup = round(((sales - goods) / goods) * 100)
  return { trade, markup, range, state: markup < range[0] ? 'low' : markup > range[1] ? 'high' : 'inside' }
}
