import { addMonths, day, monthsBetween, startOfMonth } from '../dates.ts'
import { type Cents, round } from '../money.ts'

/** An asset whose input tax follows its use for five years, land and buildings ten (§ 15a Abs. 1 UStG). */
export interface AdjustAsset {
  inputTax: Cents
  /** First use. */
  start: string
  years: 5 | 10
  /** Share deducted at the start, in percent. */
  deducted: number
}

/** § 45 UStDV: the period starts and ends with whole months; from the 16th on the month counts for the next one. */
export function adjustPeriod(a: Pick<AdjustAsset, 'start' | 'years'>): { from: string; to: string } {
  const from = day(a.start) < 16 ? startOfMonth(a.start) : addMonths(startOfMonth(a.start), 1)
  return { from, to: addMonths(from, a.years * 12) }
}

export interface Adjustment {
  months: number
  /** Positive: more input tax. Negative: to pay back. */
  amount: Cents
  /** Why nothing is corrected (§ 44 UStDV). */
  reason: 'none' | 'small' | 'minor' | 'over' | null
  /** Over 6,000 euros a year: already in the advance return, otherwise in the annual return (§ 44 Abs. 3 UStDV). */
  advance: boolean
}

/** § 15a Abs. 1 and 5 UStG with the limits of § 44 UStDV for one calendar year. */
export function adjustment(a: AdjustAsset, year: number, used: number): Adjustment {
  const { from, to } = adjustPeriod(a)
  const first = from > `${year}-01-01` ? from : `${year}-01-01`
  const last = to < `${year + 1}-01-01` ? to : `${year + 1}-01-01`
  const months = Math.max(0, monthsBetween(first, last))
  const none = (reason: Adjustment['reason'], amount = 0): Adjustment => ({ months, amount, reason, advance: false })
  if (months === 0) return none('over')
  if (used === a.deducted) return none('none')
  if (a.inputTax <= 100_000) return none('small')
  const amount = round((a.inputTax * months * (used - a.deducted)) / (a.years * 12 * 100))
  if (Math.abs(used - a.deducted) < 10 && Math.abs(amount) <= 100_000) return none('minor')
  return { months, amount, reason: null, advance: Math.abs(amount) > 600_000 }
}
export const adjustReasons: Record<NonNullable<Adjustment['reason']>, string> = {
  none: 'Nutzung unverändert',
  small: 'Vorsteuer höchstens 1.000 € (§ 44 Abs. 1 UStDV)',
  minor: 'Änderung unter 10 Prozentpunkten und höchstens 1.000 € (§ 44 Abs. 2 UStDV)',
  over: 'Berichtigungszeitraum vorbei',
}

/** § 15 Abs. 4 UStG by turnover: deductible share, rounded up to a whole percent. */
export const deductibleShare = (withDeduction: Cents, without: Cents): number => {
  const total = withDeduction + without
  return total <= 0 ? 100 : Math.min(100, Math.ceil(round((withDeduction / total) * 100, 6)))
}
