import type { Cents } from '../../money.ts'
import { mulDiv } from '../../tax/est.ts'

export interface Activity {
  /** Turnover of the year without VAT. */
  turnover: Cents
  /** Serves the exercise of public authority, § 4 Abs. 5 KStG. */
  sovereign: boolean
  /** Only the management of own assets, such as plain letting. */
  assets: boolean
  /** Lets a whole business to somebody else, § 4 Abs. 4 KStG. */
  lease: boolean
  /** Competes directly with private firms, or another special reason below the limit. */
  competition: boolean
}
export type BusinessState = 'sovereign' | 'assets' | 'small' | 'business'
export const businessStates: Record<BusinessState, string> = { sovereign: 'Hoheitlich, kein Betrieb', assets: 'Vermögensverwaltung, kein Betrieb', small: 'In der Regel kein Betrieb', business: 'Betrieb gewerblicher Art' }
/** § 2b UStG. free: public authority below the limit. check: public authority, but private firms may compete. taxed: acts like a private firm. */
export type VatState = 'free' | 'check' | 'taxed'
export const vatStates: Record<VatState, string> = { free: 'Kein Unternehmer', check: 'Wettbewerb prüfen', taxed: 'Unternehmerisch' }
export interface Assessment {
  state: BusinessState
  /** So large that it counts as a unit of its own even without a separate office or books. */
  unit: boolean
  vat: VatState
}

export function assessBusiness(a: Activity, limits: { regular: Cents; unit: Cents; competition: Cents }): Assessment {
  const state = a.sovereign ? 'sovereign' : a.lease ? 'business' : a.assets ? 'assets' : a.turnover > limits.regular || a.competition ? 'business' : 'small'
  return { state, unit: a.turnover > limits.unit, vat: !a.sovereign ? 'taxed' : a.turnover > limits.competition ? 'check' : 'free' }
}

/** Corporation tax and solidarity surcharge (5.5 %, § 4 SolzG) on the profit of one business. */
export function businessTax(profit: Cents, rates: { allowance: Cents; corporateTax: number }): { taxable: Cents; tax: Cents; surcharge: Cents } {
  const taxable = Math.floor(Math.max(0, profit - rates.allowance) / 100) * 100
  const tax = Math.floor(mulDiv(taxable, rates.corporateTax, 100) / 100) * 100
  return { taxable, tax, surcharge: mulDiv(tax, 55, 1000, 'down') }
}
