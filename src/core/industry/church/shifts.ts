import { year as yearOf } from '../../dates.ts'
import type { Cents } from '../../money.ts'

export interface Shift {
  date: string
  book: Cents
  proceeds: Cents
  costs: Cents
}
export const shiftGain = (s: Pick<Shift, 'book' | 'proceeds' | 'costs'>): Cents => s.proceeds - s.costs - s.book

export interface ShiftYear {
  year: number
  gains: Cents
  losses: Cents
  net: Cents
  /** All years up to this one. */
  balance: Cents
}
/** Gains and losses of regrouping the Grundstock, year by year. */
export function shiftTable(shifts: Shift[]): ShiftYear[] {
  const years = new Map<number, ShiftYear>()
  for (const s of shifts.toSorted((a, b) => a.date.localeCompare(b.date))) {
    const y = yearOf(s.date)
    const row = years.get(y) ?? years.set(y, { year: y, gains: 0, losses: 0, net: 0, balance: 0 }).get(y)!
    const gain = shiftGain(s)
    if (gain > 0) row.gains += gain
    else row.losses -= gain
    row.net += gain
  }
  let balance = 0
  return [...years.values()].map((r) => ({ ...r, balance: (balance += r.net) }))
}
