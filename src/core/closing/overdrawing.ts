import { allocate, type Cents, percentOf, sum } from '../money.ts'

/** Interest a business may always deduct (§ 4 Abs. 4a Satz 4 EStG). */
export const interestAllowance: Cents = 2_050_00
const flatRate = 6

/** Sums since the business was opened, at the earliest since 1999 (Rz. 16). Margin numbers: BMF 02.11.2018, BStBl I 2018, 1207. */
export interface Carried {
  /** Positive: drawn too much in all; negative: less than earned and paid in. */
  overdrawing: Cents
  withdrawals: Cents
  deposits: Cents
}
export interface OverdrawingInput {
  withdrawals: Cents
  deposits: Cents
  /** Profit under § 4 Abs. 1 EStG without off-balance-sheet corrections; a loss is negative and counts (Rz. 8, as changed on 18.01.2021, BStBl I 2021, 119). */
  profit: Cents
  /** Without interest for fixed assets (§ 4 Abs. 4a Satz 5 EStG, Rz. 23). */
  interest: Cents
  carried: Carried
}
export interface Overdrawing extends OverdrawingInput {
  /** Overdrawing of the year, negative when less was drawn. */
  year: Cents
  cumulated: Cents
  /** All withdrawals less all deposits. */
  surplus: Cents
  /** The lower of both, never below zero (Rz. 16). */
  base: Cents
  flat: Cents
  allowance: Cents
  cap: Cents
  /** Not deductible, added to the profit. */
  added: Cents
  next: Carried
}

export function overdrawing(i: OverdrawingInput, allowance = interestAllowance): Overdrawing {
  const year = i.withdrawals - i.deposits - i.profit
  const next = { overdrawing: i.carried.overdrawing + year, withdrawals: i.carried.withdrawals + i.withdrawals, deposits: i.carried.deposits + i.deposits }
  const surplus = next.withdrawals - next.deposits
  const base = Math.max(0, Math.min(next.overdrawing, surplus))
  const flat = percentOf(base, flatRate)
  const cap = Math.max(0, i.interest - allowance)
  return { ...i, year, cumulated: next.overdrawing, surplus, base, flat, allowance, cap, added: Math.min(flat, cap), next }
}

export interface PartnerInput extends Omit<OverdrawingInput, 'interest'> {
  /** Interest among the partner's own special expenses (Rz. 35). */
  special: Cents
  /** Share of the profit by contract. */
  weight: number
}
export interface PartnerOverdrawing extends Overdrawing {
  /** Part of `added` that belongs to the partnership, and to the partner's special accounts. */
  joint: Cents
  special: Cents
}

/** Every partner has an overdrawing of his own; interest goes by the profit share (Rz. 31), the 2,050 euro by the share of interest (Rz. 28). */
export function partnersOverdrawing(interest: Cents, partners: PartnerInput[]): PartnerOverdrawing[] {
  const joint = allocate(interest, partners.map((p) => p.weight))
  const total = partners.map((p, i) => joint[i]! + p.special)
  const allowances = sum(total) > 0 ? allocate(interestAllowance, total) : total.map(() => 0)
  return partners.map(({ special, weight: _, ...p }, i) => {
    const result = overdrawing({ ...p, interest: total[i]! }, allowances[i])
    const [ours = 0, own = 0] = result.added ? allocate(result.added, [joint[i]!, special]) : []
    return { ...result, joint: ours, special: own }
  })
}
