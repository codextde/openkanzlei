import { type Cents, percentOf } from '../money.ts'

/** Common steps by age; a proposal, the reason has to be looked at case by case (§ 252 Abs. 1 Nr. 3 and 4 HGB). */
export const suggestedPercent = (overdueDays: number, level: number, handedOver: boolean): number =>
  handedOver ? 50 : overdueDays > 360 ? 100 : overdueDays > 180 ? 50 : overdueDays > 90 || level >= 3 ? 25 : 0

/** What to book so that the allowance account reaches its target: positive adds, negative releases. */
export const adjustment = (target: Cents, current: Cents): Cents => target - current

export const allowanceOf = (net: Cents, percent: number): Cents => percentOf(net, percent)
