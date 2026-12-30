import { addMonths, day, daysInMonth, diffDays, endOfMonth, type IsoDate, month, monthsBetween, year } from '../dates.ts'
import { allocate, type Cents, round, sum } from '../money.ts'

export interface LoanTerms {
  amount: Cents
  payout: IsoDate
  /** Kept back at payout; spread over the term (§ 250 Abs. 3 HGB). */
  disagio: Cents
  /** annuity: equal instalments. linear: equal repayment plus interest. bullet: repaid at the end. */
  kind: 'annuity' | 'linear' | 'bullet'
  /** Nominal interest per year in percent, and later changes. */
  rate: number
  rates: { from: IsoDate; rate: number }[]
  /** Months between two instalments. */
  every: 1 | 3 | 6 | 12
  first: IsoDate
  end: IsoDate
  /** First instalment with repayment, when interest-only months come before. */
  repayFrom: IsoDate | null
  /** annuity: interest and repayment together. linear: repayment alone. Worked out from the term when missing. */
  instalment: Cents | null
  dayCount: '30/360' | 'act/360' | 'act/365'
  /** Guarantee commission or account fee with each instalment. */
  fee: Cents
  extras: { date: IsoDate; amount: Cents }[]
  /** Fixed interest until; a disagio is spread up to here. */
  fixedUntil: IsoDate | null
  /** Debt handed over by another firm; the plan starts here. */
  opening: { date: IsoDate; rest: Cents } | null
}
export interface LoanRow {
  date: IsoDate
  interest: Cents
  repayment: Cents
  fee: Cents
  /** Debt after the payment. */
  rest: Cents
  extra: boolean
}

/** Days by the banking convention; 30E/360 counts every month as 30 days. */
export function interestDays(from: IsoDate, to: IsoDate, convention: LoanTerms['dayCount']): { days: number; base: number } {
  if (convention !== '30/360') return { days: diffDays(from, to), base: convention === 'act/360' ? 360 : 365 }
  const months = (year(to) - year(from)) * 12 + month(to) - month(from)
  // From one instalment to the next every month counts 30 days, also from 28 January to 28 February
  if (day(from) === day(to)) return { days: months * 30, base: 360 }
  const d = (x: IsoDate) => (day(x) === daysInMonth(year(x), month(x)) ? 30 : Math.min(30, day(x)))
  return { days: months * 30 + d(to) - d(from), base: 360 }
}

/** Every payment of the loan until it is paid off. */
export function loanPlan(t: LoanTerms): LoanRow[] {
  const start = t.opening?.date ?? t.payout
  let rest = t.opening?.rest ?? t.amount
  const payments: IsoDate[] = []
  for (let k = 0; k < 1200; k++) {
    const date = addMonths(t.first, k * t.every)
    if (date > t.end) break
    if (date > start) payments.push(date)
  }
  if (!payments.length) payments.push(t.end)
  const rateAt = (date: IsoDate) => t.rates.filter((r) => r.from <= date).sort((a, b) => a.from.localeCompare(b.from)).at(-1)?.rate ?? t.rate
  const rows: LoanRow[] = []
  let since = start
  let accrued = 0
  /** Interest up to a day, in parts when the rate changes in between. */
  const accrue = (to: IsoDate) => {
    for (const cut of [...t.rates.map((r) => r.from).filter((d) => d > since && d < to).sort(), to]) {
      const { days, base } = interestDays(since, cut, t.dayCount)
      accrued += (rest * rateAt(since) * days) / (100 * base)
      since = cut
    }
  }
  const extras = t.extras.filter((x) => x.date > start).sort((a, b) => a.date.localeCompare(b.date))
  const repaying = payments.filter((d) => !t.repayFrom || d >= t.repayFrom)
  let fixed: { rate: number; amount: Cents } | null = null
  payments.forEach((date, index) => {
    while (extras[0] && extras[0].date < date) {
      const x = extras.shift()!
      accrue(x.date)
      const amount = Math.min(rest, x.amount)
      rest -= amount
      if (amount) rows.push({ date: x.date, interest: 0, repayment: amount, fee: 0, rest, extra: true })
    }
    if (rest === 0) return
    accrue(date)
    const interest = round(accrued)
    accrued = 0
    const last = index === payments.length - 1
    const left = repaying.filter((d) => d >= date).length
    const amortises = !t.repayFrom || date >= t.repayFrom
    let repayment = 0
    if (t.kind === 'linear' && amortises) repayment = t.instalment ?? Math.round(rest / left)
    if (t.kind === 'annuity' && amortises) {
      const rate = rateAt(date)
      if (t.instalment === null && fixed?.rate !== rate) {
        const q = (rate * t.every) / 1200
        fixed = { rate, amount: round(q === 0 ? rest / left : (rest * q) / (1 - (1 + q) ** -left)) }
      }
      repayment = (t.instalment ?? fixed!.amount) - interest
    }
    repayment = last ? rest : Math.min(rest, Math.max(0, repayment))
    rest -= repayment
    rows.push({ date, interest, repayment, fee: t.fee, rest, extra: false })
  })
  return rows
}

export const debtAt = (t: LoanTerms, rows: LoanRow[], date: IsoDate): Cents => (date < t.payout ? 0 : (rows.findLast((r) => r.date <= date)?.rest ?? t.opening?.rest ?? t.amount))

export interface RemainingTerms {
  total: Cents
  /** Due within one year. */
  upTo1: Cents
  from1To5: Cents
  over5: Cents
}
/** Remaining terms on a balance sheet date (§ 268 Abs. 5, § 285 Nr. 1 HGB). */
export function remainingTerms(rows: Pick<LoanRow, 'date' | 'repayment'>[], date: IsoDate): RemainingTerms {
  const [one, five] = [addMonths(date, 12), addMonths(date, 60)]
  const part = (from: IsoDate, to: IsoDate | null) => sum(rows.filter((r) => r.date > from && (to === null || r.date <= to)).map((r) => r.repayment))
  const result = { upTo1: part(date, one), from1To5: part(one, five), over5: part(five, null) }
  return { total: result.upTo1 + result.from1To5 + result.over5, ...result }
}

/** Interest of the current period that is not paid yet on a day, for the accrual at the end of the year. */
export function accruedInterest(t: LoanTerms, rows: LoanRow[], date: IsoDate): Cents {
  const next = rows.find((r) => r.date > date && !r.extra)
  const since = rows.findLast((r) => r.date <= date && !r.extra)?.date ?? t.opening?.date ?? t.payout
  if (!next || since >= date) return 0
  const passed = interestDays(since, date, t.dayCount).days
  const whole = interestDays(since, next.date, t.dayCount).days
  return whole > 0 ? round((next.interest * passed) / whole) : 0
}

/** The disagio by month: falling with the debt (Zinsstaffelmethode), in equal parts for a bullet loan. */
export function disagioPlan(t: LoanTerms): Map<string, Cents> {
  if (!t.disagio) return new Map()
  const until = t.fixedUntil && t.fixedUntil < t.end ? t.fixedUntil : t.end
  const months = Math.max(1, monthsBetween(t.payout, until) + (until === endOfMonth(until) ? 1 : 0))
  const parts = allocate(t.disagio, Array.from({ length: months }, (_, i) => (t.kind === 'bullet' ? 1 : months - i)))
  return new Map(parts.map((amount, i) => [addMonths(`${t.payout.slice(0, 7)}-01`, i).slice(0, 7), amount]))
}
