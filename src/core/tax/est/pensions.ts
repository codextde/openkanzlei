import raw from '../../../data/steuer/est.json'
import type { Cents } from '../../money.ts'
import { annuityShare, type CivilPension, civilPensionAllowance, mulDiv } from '../est.ts'

const { abridgedAnnuity, housingAccount } = raw.annexes
const lumpSum = raw.common.civilPensionLumpSum.value

/** § 55 Abs. 2 EStDV: percent of an annuity that ends at the latest after `years`; part years are cut off (R 22.4 Abs. 4 EStR). */
export function abridgedShare(years: number, ageAtStart: number): number {
  const term = Math.floor(years)
  const row = (abridgedAnnuity.value as [number, number, number | null][]).findLast(([from]) => term >= from)
  if (!row) return 0
  const [, percent, lifelongFrom] = row
  return term >= 80 || (lifelongFrom !== null && ageAtStart >= lifelongFrom) ? annuityShare(ageAtStart) : percent
}

/** § 22 Nr. 5 Satz 11 EStG: a pension fund that took over a running company pension keeps the allowances of § 19 Abs. 2 and § 9a Satz 1 Nr. 1 Buchst. b. */
export function takenOverPension(pension: CivilPension): Cents {
  const { allowance, supplement } = civilPensionAllowance(pension)
  const rest = Math.max(0, pension.amount - allowance - supplement)
  return rest - Math.min(rest, lumpSum)
}

/** § 22 Nr. 5 Satz 2 Buchst. b, § 20 Abs. 1 Nr. 6 EStG: payment less contributions, half of it from the age of 60 (contracts from 2012 on: 62) after twelve years. */
export function lumpPayment(paid: Cents, contributions: Cents, half: boolean): Cents {
  const gain = paid - contributions
  return half ? mulDiv(gain, 1, 2, 'down') : gain
}

/** § 92a Abs. 2 Satz 5 EStG: account at the end of the first year of payments, spread over the years to the 85th birthday. */
export function yearlyReduction(account: Cents, ageAtStart: number): Cents {
  const years = housingAccount.value.endAge - ageAtStart
  return years > 0 ? mulDiv(account, 1, years) : account
}

/** § 22 Nr. 5 Satz 5 EStG: the whole account at once, 70 % of it taxed. */
export const accountRelease = (account: Cents): Cents => mulDiv(account, housingAccount.value.lumpPercent, 100)

/** § 22 Nr. 5 Satz 6 EStG: moving out after a release brings back the untaxed 30 %, one and a half times in the first ten years, once up to the 20th. */
export function moveOut(account: Cents, yearsSinceStart: number): Cents {
  const { lumpPercent, fullUntilYear, singleUntilYear } = housingAccount.value
  const factor = yearsSinceStart <= fullUntilYear ? 150 : yearsSinceStart <= singleUntilYear ? 100 : 0
  return mulDiv(account, (100 - lumpPercent) * factor, 10_000)
}
