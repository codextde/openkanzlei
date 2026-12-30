import { diffDays, type IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'

export const bucketLabels = ['Nicht fällig', '1–30 Tage', '31–60 Tage', '61–90 Tage', 'Über 90 Tage'] as const
export type Buckets = [Cents, Cents, Cents, Cents, Cents]

export const overdueDays = (dueDate: IsoDate, asOf: IsoDate): number => Math.max(0, diffDays(dueDate, asOf))

export function bucketOf(dueDate: IsoDate, asOf: IsoDate): 0 | 1 | 2 | 3 | 4 {
  const days = overdueDays(dueDate, asOf)
  return days === 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : 4
}

export function age(items: { dueDate: IsoDate; open: Cents }[], asOf: IsoDate): Buckets {
  const buckets: Buckets = [0, 0, 0, 0, 0]
  for (const item of items) buckets[bucketOf(item.dueDate, asOf)] += item.open
  return buckets
}

/** Days from invoice to payment and from due date to payment, weighted by the amounts. */
export function daysToPay(payments: { invoiced: IsoDate; due: IsoDate; paid: IsoDate; amount: Cents }[]): { days: number; late: number } | null {
  const total = payments.reduce((n, p) => n + p.amount, 0)
  if (total === 0) return null
  const mean = (from: 'invoiced' | 'due') => Math.round(payments.reduce((n, p) => n + diffDays(p[from], p.paid) * p.amount, 0) / total)
  return { days: mean('invoiced'), late: mean('due') }
}
