import { type Cents, percentOf, round } from '../../money.ts'

export interface ValuationInput {
  orderValue: Cents
  /** Expected cost of the whole project. */
  estimate: Cents
  /** Revenue already booked for accepted parts. */
  revenue: Cents
  material: Cents
  wages: Cents
  other: Cents
  accepted: boolean
}
export interface ValuationRates {
  /** Overhead in percent of material, of wages, and of the cost of production. */
  material: number
  production: number
  admin: number
  /** § 255 Abs. 2 Satz 3 HGB allows a share of general administration, it does not ask for it. */
  withAdmin: boolean
}
export interface Valuation {
  overhead: Cents
  /** Herstellungskosten of everything done so far, § 255 Abs. 2 HGB. */
  production: Cents
  /** Part of them that belongs to revenue already booked. */
  sold: Cents
  loss: Cents
  writeDown: Cents
  value: Cents
  provision: Cents
}

/** Unfinished work at the end of a year, without a loss inside: first the stock goes down, the rest is a provision. */
export function valueProject(p: ValuationInput, rates: ValuationRates): Valuation {
  const direct = p.material + p.wages + p.other
  const made = percentOf(p.material, rates.material) + percentOf(p.wages, rates.production)
  const overhead = made + (rates.withAdmin ? percentOf(direct + made, rates.admin) : 0)
  const production = direct + overhead
  if (p.accepted) return { overhead, production, sold: production, loss: 0, writeDown: 0, value: 0, provision: 0 }
  const total = Math.max(p.estimate, production)
  const billed = p.orderValue > 0 ? Math.min(1, Math.max(0, p.revenue / p.orderValue)) : 0
  const sold = Math.min(production, round(total * billed))
  const stock = production - sold
  const loss = Math.max(0, round((total - p.orderValue) * (1 - billed)))
  const writeDown = Math.min(stock, loss)
  return { overhead, production, sold, loss, writeDown, value: stock - writeDown, provision: loss - writeDown }
}
