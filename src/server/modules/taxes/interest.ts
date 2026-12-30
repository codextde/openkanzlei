import { type Cents, sum } from '../../../core/money.ts'
import { type InterestInput, interestLimit, type InterestResult } from '../../../core/tax/interestLimit.ts'
import { computeKst, type KstInput } from '../../../core/tax/kst.ts'
import type { BookFigures } from './books.ts'
import type { Reader } from './forms/types.ts'

export type InterestAmounts = Pick<InterestInput, 'expenses' | 'income' | 'depreciation'>
export interface InterestFigures {
  own: InterestAmounts
  /** What the next year starts with. */
  next: Pick<InterestResult, 'forward' | 'ebitdaForward'>
  /** null: too little interest to matter. */
  result: InterestResult | null
}
/** The interest barrier of a corporation; a parent and its subsidiaries are one business (§ 15 Satz 1 Nr. 3 KStG). */
export function interestFigures(r: Reader, input: KstInput, books: BookFigures | null): InterestFigures {
  const [typed, before] = [r.one('interest'), r.one('interestForward')]
  const amount = (field: keyof InterestAmounts): Cents => (typed.has(field) ? typed.money(field) : (books?.interest[field].amount ?? 0))
  const own = { expenses: amount('expenses'), income: amount('income'), depreciation: amount('depreciation') }
  const ebitdaForward = [1, 2, 3, 4, 5].map((n) => ({ year: input.year - n, amount: before.money(`ebitda${n}`) })).filter((x) => x.amount)
  // The interest carried forward goes with the losses when the shares change hands (§ 8a Abs. 1 Satz 3 KStG).
  // Hidden reserves count only as far as the losses have left them.
  const plain = computeKst({ ...input, nonDeductible: { ...input.nonDeductible, interestLimit: 0 } })
  const forward = plain.reservesLeft === null ? before.money('interest') : Math.min(before.money('interest'), plain.reservesLeft)
  // Only the parent applies the limit; what the subsidiary brought along rests.
  if (input.controlled) return { own, next: { forward, ebitdaForward: ebitdaForward.filter((x) => x.year > input.year - 5) }, result: null }
  const members = r.list('member')
  const all = (field: string) => sum(members.map((m) => m.money(field)))
  const result = interestLimit({
    year: input.year, forward, ebitdaForward, exception: (typed.text('exception') || null) as InterestInput['exception'],
    profit: plain.totalIncome + (input.donations ?? 0) + (input.donationsForward ?? 0) - plain.donationsForward,
    expenses: own.expenses + all('interest'), income: own.income + all('interestIncome'), depreciation: own.depreciation + all('depreciation'),
  })
  return { own, next: result, result: result.free === 'limit' && !forward && !ebitdaForward.length ? null : result }
}
