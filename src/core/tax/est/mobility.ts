import raw from '../../../data/steuer/est.json'
import { type Cents, sum } from '../../money.ts'
import { type Commuting, commutingAllowance, estParams, type LawState, mulDiv } from '../est.ts'

const { percent, minimum } = raw.annexes.mobility.value
const positive = (n: number) => Math.max(0, n)

/** The part of the distance allowance that belongs to the kilometres from the 21st on; none when tickets are deducted instead. */
export function farDistance(trip: Commuting, year: number, law: LawState = 'final'): Cents {
  const { firstKm, fromKm21 } = estParams(year, law).commuting
  const km = Math.floor(trip.km)
  if ((trip.publicTransport ?? 0) > commutingAllowance({ ...trip, publicTransport: 0 }, year, law)) return 0
  const near = trip.days * Math.min(km, 20) * firstKm
  return Math.min(trip.days * positive(km - 20) * fromKm21, positive(commutingAllowance({ ...trip, publicTransport: 0 }, year, law) - near))
}

export interface MobilityClaim {
  /** Distance allowances from the 21st kilometre on for the way to work. */
  wages: Cents
  /** All costs of the job including the way to work. */
  costs: Cents
  /** The same allowances of a business (§ 4 Abs. 5 Satz 1 Nr. 6 EStG). */
  business: Cents
}

/** § 101 Satz 2 bis 4, § 105 EStG: 14 % of the allowances without effect on the tax, from 10 euro on. */
export function mobilityPremium(claims: MobilityClaim[], lumpSum: Cents, taxable: Cents, basicAllowance: Cents): { base: Cents; premium: Cents } {
  const allowances = sum(claims.map((c) => Math.min(c.wages, positive(c.costs - lumpSum)) + c.business))
  const base = Math.min(allowances, positive(basicAllowance - taxable))
  const premium = mulDiv(base, percent, 100)
  return { base, premium: premium >= minimum ? premium : 0 }
}
