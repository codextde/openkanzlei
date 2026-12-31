import data from '../../data/ust-marge.json' with { type: 'json' }
import { year as yearOf } from '../dates.ts'
import { type Cents, percentOf, round, splitGross, sum } from '../money.ts'
import { periodLabel } from './periods.ts'

export type GoodsKind = 'used' | 'art' | 'collector'
/** Kinds of goods with the note § 14a Abs. 6 UStG wants on the invoice and the code of EN 16931 for it. */
export const goodsKinds = data.goods as Record<GoodsKind, { label: string; de: string; en: string; vatex: string }>
export const travelNote = data.travel
/** Origin of the entries with the taxed margin of a trip, down payments included. */
export const taxedTrips = 'margin:trip:*[tT]axable'

/** Highest purchase price for the total margin (§ 25a Abs. 4 Satz 2 UStG), and for one of a work of art that does not matter (Abschnitt 25a.1 Abs. 11a Satz 10 UStAE). */
export const marginLimit = (day: string): Cents => data.limits.findLast((l) => l.from <= day)!.euros * 100

export interface Margin {
  gross: Cents
  net: Cents
  tax: Cents
}
/** The tax is inside the margin and always at the general rate (§ 25a Abs. 3 Satz 3, Abs. 5 Satz 1, § 25 Abs. 3 Satz 2 UStG). */
export const marginOf = (gross: Cents): Margin => ({ gross, ...splitGross(gross, data.rate) })

/**
 * Works of art whose price is unknown, bought together for one price or insignificant without tax are taxed with 30 % of the sale price.
 * That is no choice, and it does not hold for collectors' items (§ 25a Abs. 3 Satz 2 UStG, Abschnitt 25a.1 Abs. 11a Satz 1 bis 3 UStAE).
 */
export const isFlat = (item: { kind: GoodsKind; flat: boolean | number; lot: boolean | number; price: Cents; inputTax: Cents }, day: string): boolean =>
  item.kind === 'art' && (Boolean(item.flat || item.lot) || item.price - item.inputTax <= marginLimit(day))
/** Margin of one piece, never below 0, or the flat one. */
export const goodsMargin = (price: Cents, cost: Cents, flat = false): Cents => Math.max(0, flat ? percentOf(price, data.flat) : price - cost)

export interface SaleEvent {
  key: string
  date: string
  /** Change of the agreed price: the sale, a reduction, a cancellation. */
  price?: Cents
  /** Money that came in or went back. */
  received?: Cents
}
/**
 * What counts with each event: with the sale, or under Ist-Versteuerung with the money. `share`: the part of a price that counts. With
 * `delivered` false only money counts until the event `done` (§ 13 Abs. 1 Nr. 1 Buchst. a Satz 4 UStG), also that of a cancelled sale until it goes back.
 */
export function countedSteps(events: SaleEvent[], onReceipt: boolean, share: (price: Cents) => Cents, delivered = true): { key: string; date: string; amount: Cents }[] {
  let [price, agreed, received, before] = [0, 0, 0, 0]
  return [...events]
    .sort((a, b) => a.date.localeCompare(b.date) || Number(a.price === undefined) - Number(b.price === undefined))
    .map((e) => {
      price += e.price ?? 0
      received += e.received ?? 0
      if (price > 0) agreed = price
      delivered ||= e.key === 'done' && price > 0
      const full = delivered && price <= 0 ? 0 : share(agreed)
      const now = agreed > 0 && (onReceipt || !delivered) ? travelShare(full, Math.max(0, Math.min(received, agreed)), agreed) : full
      const step = { key: e.key, date: e.date, amount: now - before }
      before = now
      return step
    })
    .filter((s) => s.amount !== 0)
}
/**
 * The year whose total each step changes. Sales and money count in their own year; what goes back later corrects the year it once counted in,
 * the last one first (§ 17 Abs. 1 UStG), and what comes again fills that up first.
 */
export function byYear<T extends { date: string; amount: Cents }>(steps: T[]): (T & { year: number })[] {
  const counted: { year: number; amount: Cents }[] = []
  const taken: { year: number; amount: Cents }[] = []
  const move = (from: typeof counted, to: typeof counted, amount: Cents): Cents => {
    const last = from.at(-1)!
    const part = Math.min(amount, last.amount)
    last.amount -= part
    if (last.amount === 0) from.pop()
    to.push({ year: last.year, amount: part })
    return part
  }
  return steps.flatMap((s) => {
    const parts: { year: number; amount: Cents }[] = []
    let rest = Math.abs(s.amount)
    const [from, to] = s.amount < 0 ? [counted, taken] : [taken, counted]
    while (rest > 0 && from.length) {
      const part = move(from, to, rest)
      parts.push({ year: to.at(-1)!.year, amount: part })
      rest -= part
    }
    if (rest > 0) {
      parts.push({ year: yearOf(s.date), amount: rest })
      if (s.amount > 0) counted.push({ year: yearOf(s.date), amount: rest })
    }
    return parts.map((p) => ({ ...s, year: p.year, amount: Math.sign(s.amount) * p.amount }))
  })
}
/** A part in proportion to the money received. */
export const travelShare = (part: Cents, received: Cents, price: Cents): Cents => (price === 0 ? 0 : round((part * received) / price))

export interface PeriodSums {
  period: string
  sales: Cents
  purchases: Cents
}
export interface TotalMargin extends PeriodSums {
  difference: Cents
  /** Taxable part of this period with the tax in it; negative when it takes back what earlier periods of the year were taxed with. */
  margin: Cents
}
/** Total margin per period of one calendar year: losses of a period are set off within the year, a loss of the year is lost. Later periods hold what corrects this year. */
export function totalMargins(periods: PeriodSums[]): TotalMargin[] {
  let running = 0
  return periods.map((p) => {
    const before = Math.max(0, running)
    const difference = p.sales - p.purchases
    running += difference
    return { ...p, difference, margin: Math.max(0, running) - before }
  })
}

/** "Januar 2027", or with the earlier year that this row corrects. */
export const totalLabel = (t: { period: string; of: number | null }): string => `${periodLabel(t.period)}${t.of ? `, berichtigt ${t.of}` : ''}`

export interface Trip {
  /** What the travellers pay, tax included. */
  price: Cents
  /** Services with own means and those of others, by single prices or by costs (Abschnitt 25.3 Abs. 2 UStAE); null: nothing of our own. */
  own: { own: Cents; foreign: Cents } | null
  /** Reisevorleistungen with tax; `outside`: percent of it outside of the EU. */
  costs: { amount: Cents; outside: number }[]
}
export interface TripMargin {
  /** Part of the price for own services, taxed as usual. */
  ownPart: Cents
  travelPart: Cents
  costs: Cents
  margin: Cents
  /** Part of the margin with tax in it. */
  taxable: Cents
  /** § 25 Abs. 2 UStG. */
  free: Cents
}
/** Margin of one trip, never below 0 and never set off with another one (§ 25 Abs. 3 UStG since 2022). */
export function tripMargin(t: Trip): TripMargin {
  const parts = t.own ? t.own.own + t.own.foreign : 0
  const ownPart = parts > 0 ? round((t.price * t.own!.own) / parts) : 0
  const travelPart = t.price - ownPart
  const costs = sum(t.costs.map((c) => c.amount))
  const margin = Math.max(0, travelPart - costs)
  const inside = sum(t.costs.map((c) => c.amount * (100 - c.outside)))
  const taxable = costs > 0 ? round((margin * inside) / (costs * 100)) : margin
  return { ownPart, travelPart, costs, margin, taxable, free: margin - taxable }
}
