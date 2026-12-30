import raw from '../../data/sachentnahmen.json' with { type: 'json' }
import { addMonths, type IsoDate, year } from '../dates.ts'
import { type Cents, round, sum } from '../money.ts'

type Rates = Record<string, [reduced: number, full: number] | string>
export type Trade = keyof typeof raw.trades
export const trades = Object.fromEntries(Object.entries(raw.trades).map(([key, t]) => [key, t.label])) as Record<Trade, string>
const ratesOf = (trade: Trade, y: string) => (raw.trades[trade] as unknown as Rates)[y] as [number, number] | undefined
export const flatRateYears = Object.keys(raw.trades.bakery).filter((k) => k !== 'label')

export interface Eater {
  name: string
  /** Only children need it. */
  birth: IsoDate | null
}
export interface MonthOfGoods {
  /** First day of the month. */
  month: IsoDate
  reduced: Cents
  full: Cents
}

/** Nothing until the second birthday, half until the twelfth (no. 4 of the letters). A month counts by the age at its start. */
export function eaterShare(birth: IsoDate | null, day: IsoDate): number {
  if (!birth || addMonths(birth, 12 * 12) <= day) return 1
  return addMonths(birth, 2 * 12) <= day ? 0.5 : 0
}

/** Goods the owner's household takes from the shop, month by month, without VAT; null when a year has no published amounts. */
export function goodsTaken(trade: Trade, people: Eater[], from: IsoDate, to: IsoDate): MonthOfGoods[] | null {
  const months: { month: IsoDate; rates: [number, number]; share: number }[] = []
  for (let month = from; month <= to; month = addMonths(month, 1)) {
    const rates = ratesOf(trade, String(year(month)))
    if (!rates) return null
    months.push({ month, rates, share: sum(people.map((p) => eaterShare(p.birth, month))) })
  }
  // Rounded on the running total, so that twelve months make the published amount.
  const spread = (index: 0 | 1) => {
    let [exact, given] = [0, 0]
    return months.map((m) => {
      exact += (m.rates[index] * 100 * m.share) / 12
      const amount = round(exact) - given
      given += amount
      return amount
    })
  }
  const [reduced, full] = [spread(0), spread(1)]
  return months.map(({ month }, i) => ({ month, reduced: reduced[i]!, full: full[i]! }))
}
