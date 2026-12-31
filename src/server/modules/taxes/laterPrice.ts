import { type Cents, sum } from '../../../core/money.ts'
import type { Business } from '../../../core/tax/est.ts'
import { type Entry, linkOf, type Person, type Reader } from './forms/types.ts'

/** Sales from this year on: § 16 Abs. 2 Satz 4, § 17 Abs. 2 Satz 7, § 52 Abs. 25a, 25b EStG. */
export const backToSale = 2027

/** The sale somebody chose, otherwise the only one there is, as "list/entry". */
export const saleOf = (r: Reader, p: Person, part: Entry): string | null => linkOf(r.form, part.group.fields.find((f) => f.id === 'sale')!, part.value('sale'), r.data, p, r.at)
export const isMet = (part: Entry): boolean => part.has('met') && part.money('amount') !== 0

/** What has come on top of the price of one sale because a condition was met. */
export const laterPart = (r: Reader, p: Person, year: number, sale: string): Cents =>
  year < backToSale ? 0 : sum(r.list('laterPrice', p).filter((e) => isMet(e) && saleOf(r, p, e) === sale).map((e) => e.money('amount')))

/** The gain from selling a business, a practice or a farm; null without one. */
export function saleValues(r: Reader, p: Person, year: number, e: Entry): Pick<Business, 'saleGain' | 'saleLater' | 'saleAllowance' | 'saleTariff' | 'gainShares' | 'gainFunds'> | null {
  const saleLater = laterPart(r, p, year, `${e.group.id}/${e.id}`)
  if (!e.money('saleGain') && !saleLater) return null
  return { saleGain: e.money('saleGain'), saleLater, saleAllowance: e.flag('saleAllowance'), saleTariff: (e.text('saleTariff') || 'fifth') as Business['saleTariff'], gainShares: e.money('gainShares'), gainFunds: e.money('gainFunds') }
}
