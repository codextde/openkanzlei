import { endOfMonth } from '../dates.ts'
import type { Cents } from '../money.ts'
import type { EmployeeRecord } from './record.ts'
import type { AbroadPay, Slip } from './slip.ts'

const taxOf = (t: Slip['tax']): Cents => [t.regular, t.once].reduce((n, x) => n + x.wage + x.soli + x.church, 0)

/** Somebody works abroad in the month with an agreement on hypothetical tax. */
export const keepsHypoTax = (e: Pick<EmployeeRecord, 'abroad'>, month: string): boolean =>
  Boolean(e.abroad?.stays.some((s) => s.hypoTax && s.tax !== 'home' && s.start <= endOfMonth(`${month}-01`) && s.end >= `${month}-01`))

/** Tax on the whole pay less the tax paid here. It is a cut of the pay: the exempt part falls by it (BMF 12.12.2023, Rn. 321). */
export function hypoTax(whole: Slip['tax'], here: Slip['tax'], exempt: Omit<AbroadPay, 'foreign'>): { amount: Cents; exempt: Omit<AbroadPay, 'foreign'> } {
  const kinds = [exempt.treaty.regular, exempt.decree.regular, exempt.treaty.once, exempt.decree.once]
  const amount = Math.min(Math.max(0, taxOf(whole) - taxOf(here)), kinds.reduce((n, x) => n + x, 0))
  let left = amount
  const [a, b, c, d] = kinds.map((x) => {
    const cut = Math.min(x, left)
    left -= cut
    return x - cut
  }) as [Cents, Cents, Cents, Cents]
  return { amount, exempt: { ...exempt, treaty: { regular: a, once: c }, decree: { regular: b, once: d } } }
}
