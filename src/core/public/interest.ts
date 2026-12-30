import { addDays, addMonths, type IsoDate } from '../dates.ts'
import { type Cents, round } from '../money.ts'
import { baseRateAt } from '../opos/interest.ts'
import { graceEnd, nextWorkday, type Place } from '../tax/deadlines.ts'

const down = (amount: Cents): Cents => Math.floor(amount / 5000) * 5000

/** § 240 AO: 1 % of the amount rounded down to 50 euros for each month begun, on what was open on its first day. Nothing for money that arrives within three days. */
export function penaltySum(amount: Cents, due: IsoDate, payments: { date: IsoDate; amount: Cents }[], day: IsoDate, place: Place): Cents {
  const first = nextWorkday(due, place)
  let total = 0
  for (let k = 0; addMonths(first, k) < day; k++) {
    const until = k ? addMonths(first, k) : graceEnd(first, place)
    if (!k && until >= day) return 0
    const open = amount - payments.filter((p) => p.date <= until).reduce((n, p) => n + p.amount, 0)
    if (open <= 0) return total
    total += round(down(open) / 100)
  }
  return total
}

/** Whole months from `start` up to and including `end`. */
export function fullMonths(start: IsoDate, end: IsoDate): number {
  let n = 0
  while (addMonths(start, n + 1) <= addDays(end, 1)) n++
  return n
}
/** Interest for a deferral, 0.5 % for each full month (§§ 234, 238 Abs. 1 AO) or `aboveBase` points above the base rate a year where the state says so: worked out for each instalment, rounded once in favour of the debtor, nothing below 10 euros (§ 239 Abs. 2 AO). */
export function deferralInterest(plan: { from: IsoDate; to: IsoDate; amount: Cents; aboveBase?: number | null }[]): Cents {
  const percent = (p: (typeof plan)[number]) => {
    const start = addDays(p.from, 1)
    return Array.from({ length: fullMonths(start, p.to) }, (_, k) => (p.aboveBase == null ? 0.5 : (baseRateAt(addMonths(start, k)) + p.aboveBase) / 12)).reduce((n, x) => n + x, 0)
  }
  const raw = plan.reduce((n, p) => n + (down(p.amount) * percent(p)) / 100, 0)
  const euros = Math.floor(raw / 100 + 1e-9)
  return euros < 10 ? 0 : euros * 100
}
