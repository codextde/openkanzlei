import table from '../../../data/industry/estate-co2.json'
import { diffDays } from '../../dates.ts'
import { type Cents, percentOf, round } from '../../money.ts'
import { estateRate } from './rates.ts'

const co2Steps = table.steps

/** Share of the landlord for the CO2 of a building per square metre and year. */
export const landlordPercent = (perArea: number, partOfYear = 1): number => co2Steps.find((s) => s.below === null || perArea < s.below * partOfYear)!.landlord

export interface Co2Input {
  /** From the bill of the fuel or heat supplier, § 3 CO2KostAufG. */
  kg: number
  cost: Cents
  area: number
  from: string
  to: string
  /** Not a residential building. */
  shop: boolean
  /** How many of the two renovations public law forbids, § 9: 1 halves the share of the landlord, 2 ends it. */
  limits: 0 | 1 | 2
}
export interface Co2Split {
  perArea: number
  percent: number
  landlord: Cents
  tenants: Cents
}
export function co2Split(c: Co2Input): Co2Split {
  const perArea = c.area > 0 ? round(c.kg / c.area, 1) : 0
  const table = c.shop ? estateRate('co2Shop', c.to) : landlordPercent(perArea, Math.min(1, (diffDays(c.from, c.to) + 1) / 365))
  const percent = c.limits === 2 ? 0 : c.limits === 1 ? table / 2 : table
  const landlord = percentOf(c.cost, percent)
  return { perArea, percent, landlord, tenants: c.cost - landlord }
}
