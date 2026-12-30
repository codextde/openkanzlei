import type { Cents } from '../../../core/money.ts'

export interface ContributionInput {
  /** End of last year. */
  opening: Cents
  paidIn: Cents
  /** Distributions of the year, without repayment of share capital. */
  paidOut: Cents
  /** Equity of the tax balance sheet at the end of last year. */
  equity: Cents
  nominal: Cents
  /** Tax group: tax profit less transferred profit (§ 27 Abs. 6 KStG). */
  transfer?: Cents
}
export interface ContributionResult {
  /** Profit that counts as distributed first (§ 27 Abs. 1 Satz 5 KStG). */
  distributable: Cents
  /** Part of the distributions that returns contributions, free of tax for the shareholders. */
  used: Cents
  closing: Cents
}

/** § 27 Abs. 1 KStG: distributions reduce the contribution account only beyond the distributable profit of last year's end. */
export function contributionAccount(i: ContributionInput): ContributionResult {
  const distributable = Math.max(0, i.equity - i.nominal - i.opening)
  const used = Math.min(Math.max(0, i.opening), Math.max(0, i.paidOut - distributable))
  return { distributable, used, closing: i.opening + i.paidIn - used + (i.transfer ?? 0) }
}
