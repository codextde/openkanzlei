import { addDays, addMonths, daysInMonth, diffDays, endOfMonth, month, year } from '../../dates.ts'
import { type Cents, round } from '../../money.ts'
import { estateRate } from './rates.ts'

export const dueParts = { rent: 'Kaltmiete', costs: 'Betriebskosten', heating: 'Heizkosten', parking: 'Stellplatz', reserve: 'Erhaltungsrücklage' } as const
export type DuePart = keyof typeof dueParts
export type Due = Record<DuePart, Cents>
export interface Terms extends Due {
  /** First day they apply. */
  from: string
}
export const dueKeys = Object.keys(dueParts) as DuePart[]
export const dueTotal = (d: Due): Cents => dueKeys.reduce((n, k) => n + d[k], 0)

export const termsAt = <T extends Terms>(terms: T[], ofMonth: string): T | null => [...terms].sort((a, b) => a.from.localeCompare(b.from)).findLast((t) => t.from <= endOfMonth(`${ofMonth}-01`)) ?? null

/** What is due for a month, by days when the lease starts or ends in it. */
export function dueOf(lease: { start: string; end: string | null }, terms: Terms[], ofMonth: string): Due | null {
  const first = `${ofMonth}-01`
  const last = endOfMonth(first)
  const now = termsAt(terms, ofMonth)
  if (!now || lease.start > last || (lease.end !== null && lease.end < first)) return null
  const from = lease.start > first ? lease.start : first
  const to = lease.end !== null && lease.end < last ? lease.end : last
  const share = (diffDays(from, to) + 1) / daysInMonth(year(first), month(first))
  return Object.fromEntries(dueKeys.map((k) => [k, round(now[k] * share)])) as Due
}

/** Last day a statement may reach the tenant with a claim, § 556 Abs. 3 Satz 2 BGB. */
export function statementDeadline(to: string): string {
  const months = estateRate('statementMonths', to)
  return endOfMonth(to) === to ? endOfMonth(addMonths(addDays(to, 1 - Number(to.slice(8))), months)) : addMonths(to, months)
}

/** `rent` is the whole monthly rent with advances. */
export function arrearsState(open: Cents, rent: Cents): 'none' | 'open' | 'notice' {
  if (open <= 0) return 'none'
  return rent > 0 && open >= rent * estateRate('noticeRents', '2026-01-01') ? 'notice' : 'open'
}
