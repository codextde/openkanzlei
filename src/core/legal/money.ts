import { diffDays, type IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'

export interface MoneyEntry {
  id: number
  date: IsoDate
  direction: 'in' | 'out'
  amount: Cents
  /** Entry that this one takes back. */
  cancels: number | null
}
export interface MoneyState {
  balance: Cents
  /** Day of the oldest receipt that is not paid out in full. */
  since: IsoDate | null
  days: number
}
/** Payouts use the oldest receipts first. Entries that were taken back do not count. */
export function moneyState(entries: MoneyEntry[], on: IsoDate): MoneyState {
  const taken = new Set(entries.flatMap((e) => (e.cancels ? [e.cancels, e.id] : [])))
  const live = entries.filter((e) => !taken.has(e.id) && e.date <= on).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
  let paid = live.reduce((n, e) => n + (e.direction === 'out' ? e.amount : 0), 0)
  const balance = live.reduce((n, e) => n + (e.direction === 'in' ? e.amount : -e.amount), 0)
  let since: IsoDate | null = null
  for (const e of live) {
    if (e.direction === 'out') continue
    const used = Math.min(paid, e.amount)
    paid -= used
    if (used < e.amount) {
      since = e.date
      break
    }
  }
  return { balance, since: balance > 0 ? since : null, days: balance > 0 && since ? diffDays(since, on) : 0 }
}
