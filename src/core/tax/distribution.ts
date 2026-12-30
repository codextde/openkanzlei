import { allocate, type Cents, sum } from '../money.ts'
import { capitalTax, churchRate, mulDiv, type State } from './est.ts'

export interface Holder {
  name: string
  street: string
  city: string
  numerator: number
  denominator: number
  /** The code of the BZSt says that church tax is withheld (§ 51a Abs. 2c EStG). */
  church: boolean
}
export interface HolderShare extends Holder {
  amount: Cents
  /** Return of contributions, no income for the shareholder (§ 20 Abs. 1 Nr. 1 Satz 3 EStG). */
  free: Cents
  taxable: Cents
  capitalTax: Cents
  soli: Cents
  churchTax: Cents
  paidOut: Cents
}

/** § 43a Abs. 1 EStG: 25 %, less the church tax that is deducted along with it, and 5.5 % surcharge (§ 4 SolzG), for each shareholder. */
export function withholding(amount: Cents, fromContribution: Cents, holders: Holder[], state: State): HolderShare[] {
  const weights = holders.map((h) => h.numerator / h.denominator)
  const amounts = allocate(amount, weights)
  const free = allocate(fromContribution, weights)
  return holders.map((h, i) => {
    const taxable = amounts[i]! - free[i]!
    const rate = h.church ? churchRate(state) : 0
    const tax = capitalTax(taxable, 0, rate)
    const soli = mulDiv(tax, 55, 1000, 'down')
    const church = mulDiv(tax, rate, 100, 'down')
    return { ...h, amount: amounts[i]!, free: free[i]!, taxable, capitalTax: tax, soli, churchTax: church, paidOut: amounts[i]! - tax - soli - church }
  })
}
export const withheld = (shares: HolderShare[]): Cents => sum(shares.map((s) => s.capitalTax + s.soli + s.churchTax))
