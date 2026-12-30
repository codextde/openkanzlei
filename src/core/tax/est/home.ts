import raw from '../../../data/steuer/est.json'
import type { Cents } from '../../money.ts'
import { mulDiv } from '../est.ts'

const monument = raw.annexes.monument.value

export type OwnUse = 'none' | 'reserved' | 'anytime' | 'unknown'
export interface HolidayDays {
  own: number
  let: number
  empty: number
  /** reserved: own use limited to agreed times. anytime: possible whenever the flat is empty. unknown: extent of own use not provable. */
  use: OwnUse
}

/** Share of the costs that belongs to letting, as days (BMF 8.10.2004, BStBl I S. 933, Rz. 21 to 23). */
export function lettingShare(days: HolidayDays): { num: number; den: number } {
  const { own, empty } = days
  if (days.use === 'none') return { num: 1, den: 1 }
  const all = own + days.let + empty
  if (all <= 0) return { num: 1, den: 1 }
  if (days.use === 'reserved') return { num: days.let + empty, den: all }
  if (days.use === 'unknown') return { num: 2 * days.let + empty, den: 2 * all }
  return own + days.let > 0 ? { num: days.let, den: own + days.let } : { num: 0, den: 1 }
}

/** BFH 12.8.2025, IX R 23/24: letting stays clearly below the usual days of the place from 25 % on, on the average of three to five years. */
export const belowUsualDays = (letDays: number, usualDays: number): boolean => usualDays > 0 && letDays * 100 <= usualDays * 75

export interface MonumentCost {
  /** Certified costs less grants, own share. */
  cost: Cents
  /** Year in which the work was finished. */
  completed: number
  /** Building application before 1 January 2004. */
  old?: boolean
}

/** § 10f Abs. 1, 2 EStG: 9 % in the year of completion and the nine years after it. */
export function monumentDeduction(m: MonumentCost, year: number): Cents {
  const index = year - m.completed
  if (index < 0 || index >= monument.years || m.cost <= 0) return 0
  return mulDiv(m.cost, m.old ? monument.percentBefore2004 : monument.percent, 100, 'down')
}
