import type { Cents } from '../money.ts'
import { round } from '../money.ts'
import type { PayLine } from './slip.ts'

/** Employer's subsidy to the maternity benefit (§§ 20, 21 MuSchG), as the joint circular of the health insurers of 2.12.2026 works it out (section 9.2.4). */
export const BENEFIT = 13_00

export interface ReferenceMonth {
  net: Cents
  /** Days of the employment and of the month. */
  days: number
  total: number
  /** Excused days without any pay. */
  off: number
  /** Paid hours with overtime, unexcused hours, overtime alone. */
  hours: number
  missed: number
  overtime: number
}
/** monthly: a fixed pay, every month has 30 days. varying: by results. hourly: by the hour. */
export type PayBase = 'monthly' | 'varying' | 'hourly'

const WEEKS = 13
const sum = (list: ReferenceMonth[], pick: (m: ReferenceMonth) => number) => list.reduce((n, m) => n + pick(m), 0)

/** Net pay of a calendar day; null when the months say nothing. */
export function dailyNet(base: PayBase, week: number, months: ReferenceMonth[]): Cents | null {
  const net = sum(months, (m) => m.net)
  if (base === 'hourly') {
    const hours = sum(months, (m) => m.hours + m.missed)
    // Without agreed hours those of the three months count (formula 4).
    const weekly = week ? week + round(sum(months, (m) => m.overtime) / WEEKS, 2) : round(hours / WEEKS, 2)
    return hours ? round((net * weekly) / (hours * 7)) : null
  }
  const days = sum(months, (m) => (base === 'monthly' ? (30 * m.days) / m.total : m.days - m.off))
  return days ? round(net / days) : null
}

/** Pay in the sense of § 2 Abs. 5 MuSchG without one-time pay: no surcharges and benefits that are free of contributions. */
export const countsForMaternity = (l: PayLine): boolean =>
  (l.kind !== 'earning' && l.kind !== 'benefit') || l.sv === 'laufend' || l.sv === 'pauschal' || (l.kind === 'earning' && l.sv === 'frei' && l.tax !== 'frei' && l.tax !== 'sonstig')

/** What the employer adds for a day. Several share the 13 euros by the net pay each of them gives (§ 20 Abs. 2 MuSchG). */
export function dailySubsidy(daily: Cents, others: Cents): Cents {
  const all = Math.max(0, daily + others - BENEFIT)
  return others ? round((all * daily) / (daily + others)) : all
}

/** What the pay lines of a month need: the average with the day it holds from. */
export interface Subsidy {
  parts: { from: string; days: number; daily: Cents }[]
  /** Net pay of a calendar day from other employers. */
  others: Cents
  /** Where the average comes from, in words. */
  how: string
  warnings: string[]
  /** Benefits in kind that are part of the average. */
  benefits: string[]
}
