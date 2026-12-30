import { allocate, type Cents, round, sum } from '../money.ts'

export interface PartnerTerms {
  name: string
  /** Profit share as a fraction. */
  numerator: number
  denominator: number
  /** Paid ahead of the split (Vorabgewinn, Tätigkeitsvergütung). */
  advance?: Cents
  /** Interest on the capital at the start of the year, percent. */
  interest?: number
  /** Capital at the start of the year. */
  opening?: Cents
}
export interface ProfitShare {
  advance: Cents
  interest: Cents
  rest: Cents
  total: Cents
}

const weight = (p: PartnerTerms) => (p.denominator ? p.numerator / p.denominator : 0)

/** Splits a result (§ 709 Abs. 3 BGB, § 120 HGB): what the contract gives ahead first, the rest by shares. */
export function shareResult(result: Cents, partners: PartnerTerms[]): ProfitShare[] {
  const ahead = partners.map((p) => ({ advance: p.advance ?? 0, interest: Math.max(0, round(((p.opening ?? 0) * (p.interest ?? 0)) / 100)) }))
  const rest = allocate(result - sum(ahead.map((a) => a.advance + a.interest)), partners.map(weight))
  return partners.map((_, i) => ({ ...ahead[i]!, rest: rest[i]!, total: ahead[i]!.advance + ahead[i]!.interest + rest[i]! }))
}

export const splitByShare = (amount: Cents, partners: PartnerTerms[]): Cents[] => allocate(amount, partners.map(weight))
