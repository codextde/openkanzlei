import { addDays, day, diffDays, type IsoDate, month, year } from '../dates.ts'
import { type Cents, round, sum } from '../money.ts'

/** 30/360: German commercial method. act/365: exact days, the year with 365. */
export type DayCount = '30/360' | 'act/365'
export interface InterestTerms {
  /** Percent a year on what the account holder owes, and on what he is owed. */
  debit: number
  credit: number
  count: DayCount
}
export interface ScaleRow {
  /** The balance stands from this day on. */
  from: IsoDate
  days: number
  /** Positive: the account holder owes it. */
  balance: Cents
  /** Zinszahl: whole euro times days, a hundredth of it. */
  number: number
  interest: Cents
}
export interface InterestScale {
  rows: ScaleRow[]
  /** Owed by the account holder, and to him. */
  debit: Cents
  credit: Cents
}

const commercial = (d: IsoDate) => year(d) * 360 + month(d) * 30 + Math.min(day(d), 30)
const daysBetween = (from: IsoDate, to: IsoDate, count: DayCount) => (count === '30/360' ? commercial(to) - commercial(from) : diffDays(from, to))

/** Zinsstaffel (§ 355 HGB): the balance after every movement for the days it stood. Interest runs from the day after the movement. */
export function interestScale(opening: Cents, movements: { date: IsoDate; amount: Cents }[], from: IsoDate, to: IsoDate, terms: InterestTerms): InterestScale {
  const byDay = new Map<IsoDate, Cents>()
  for (const m of movements) byDay.set(m.date, (byDay.get(m.date) ?? 0) + m.amount)
  const steps = [{ date: addDays(from, -1), amount: opening }, ...[...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([date, amount]) => ({ date, amount }))]
  const basis = terms.count === '30/360' ? 360 : 365
  let balance = 0
  const exact = steps.map((s, i) => {
    balance += s.amount
    const days = Math.max(0, daysBetween(s.date, steps[i + 1]?.date ?? to, terms.count))
    return { from: s.date, days, balance, number: (balance * days) / 10_000, interest: (balance * days * (balance > 0 ? terms.debit : terms.credit)) / 100 / basis }
  })
  const total = (sign: 1 | -1) => round(sum(exact.filter((r) => r.balance * sign > 0).map((r) => r.interest)) * sign)
  return { rows: exact.filter((r) => r.days > 0 && r.balance !== 0).map((r) => ({ ...r, number: round(r.number), interest: round(r.interest) })), debit: total(1), credit: total(-1) }
}
