import type { Cents } from '../money.ts'

/** A year of a limited partner. The capital account is that of the tax balance sheet with the supplementary one, without special business assets (BFH IV R 28/23). */
export interface LimitedInput {
  opening: Cents
  deposits: Cents
  withdrawals: Cents
  /** Share of the balance sheet result, a loss negative. Corrections outside the balance sheet stay out. */
  result: Cents
  /** Contribution entered in the commercial register, at the start and the end of the year. */
  registeredBefore: Cents
  registered: Cents
  /** What of it is paid in and has not flowed back (§ 172 Abs. 4 HGB). */
  paidBefore: Cents
  paid: Cents
  /** Not registered by name, or nobody will ever claim it (Abs. 1 Satz 3). */
  unlikely: boolean
  /** Loss from earlier years that only counts against profits of this partnership. */
  forward: Cents
  /** Losses already deducted because of the liability; that room exists once (R 15a Abs. 3 EStR). */
  extendedUsed: Cents
  /** Losses deducted in the ten years before, less what was taken back. */
  deductedBefore: Cents
}
export interface LimitedResult {
  closing: Cents
  /** Loss within the contribution (Abs. 1 Satz 1), and beyond it within the liability (Satz 2). */
  deductible: Cents
  extended: Cents
  /** Loss that waits for later profits. */
  restricted: Cents
  /** Earlier losses set off against the profit of this year (Abs. 2). */
  offset: Cents
  /** Profit because money was taken out or the liability fell (Abs. 3). */
  attributed: Cents
  /** What of the result counts in the partner's own return. */
  taxable: Cents
  forward: Cents
  extendedUsed: Cents
  /** Deducted this year less taken back, for the limit of eleven years. */
  deducted: Cents
}

const positive = (amount: Cents): Cents => Math.max(0, amount)
const debit = (capital: Cents): Cents => Math.max(0, -capital)

/** § 15a EStG for one partner and one year. */
export function limitedLoss(i: LimitedInput): LimitedResult {
  const before = i.opening + i.deposits - i.withdrawals
  const closing = before + i.result
  const [loss, profit] = [positive(-i.result), positive(i.result)]
  const liability = (registered: Cents, paid: Cents) => (i.unlikely ? 0 : positive(registered - paid))
  const open = liability(i.registered, i.paid)

  // A contribution of this year makes room for the loss of this year, unless it only ends a liability that was used up already.
  const settled = Math.min(positive(i.paid - i.paidBefore), i.extendedUsed)
  const deductible = Math.min(loss, positive(positive(i.opening) + i.deposits - i.withdrawals - settled))
  const extended = Math.min(loss - deductible, positive(open - i.extendedUsed))
  const restricted = loss - deductible - extended

  const revived = positive(open - liability(i.registered, i.paidBefore))
  const takenOut = positive(debit(i.result < 0 ? before : closing) - debit(i.opening) - revived)
  const limit = positive(i.deductedBefore + deductible + extended)
  const capital = Math.min(takenOut, limit)
  const lowered = Math.min(positive(liability(i.registeredBefore, i.paidBefore) - liability(i.registered, i.paidBefore)), i.extendedUsed + extended, limit - capital)
  const attributed = capital + lowered

  const offset = Math.min(profit, i.forward + attributed)
  // Taxed profits fill up what earlier losses took, and with it the room the liability gives.
  const refilled = Math.min(profit - offset, debit(before))
  return {
    closing, deductible, extended, restricted, offset, attributed,
    taxable: profit - offset + attributed - deductible - extended,
    forward: i.forward + restricted + attributed - offset,
    extendedUsed: positive(i.extendedUsed + extended - lowered - refilled),
    deducted: deductible + extended - attributed,
  }
}
