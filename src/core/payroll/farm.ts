import data from '../../data/lohn/lkk.json' with { type: 'json' }
import type { Cents } from '../money.ts'
import type { InsurerRates } from './params.ts'
import type { EmployeeRecord } from './record.ts'
import type { Voluntary } from './subsidy.ts'
import { ratio } from './svMath.ts'

/** Working for the farmer in the family: the fund bills the farmer for health and care insurance, apart from the pay (§§ 2, 48 KVLG 1989). */
export const farmFamily = (contributionGroup: string): boolean => contributionGroup[0] === '4'

/** Voluntary member of the agricultural fund, whoever pays the contribution. */
export const farmMember = (e: Pick<EmployeeRecord, 'contributionGroup' | 'voluntary' | 'privateHealth'>, insurer: InsurerRates | null): boolean => Boolean(insurer?.farm) && !e.privateHealth && (e.contributionGroup[0] === '9' || (e.contributionGroup[0] === '0' && Boolean(e.voluntary?.selfPays)))

/** Monthly contributions of a voluntary member of the agricultural fund. They follow its classes, not the pay; the firm bears half, of the care insurance without surcharge and discounts. */
export function farmPremium(e: Pick<EmployeeRecord, 'privateSickPay' | 'voluntary'>, year: number, features: { kinderlos: boolean; kinder: number }, saxony: boolean, days: number): NonNullable<Voluntary['amounts']> | null {
  const list = (data.jahre as Record<string, { kv: Cents; pv: { kinderlos: Cents; kinder: Cents[] } }>)[year]
  // Without a claim to Krankengeld the statutes set the class: the fund tells the amount.
  const health = e.voluntary?.health || (e.privateSickPay ? (list?.kv ?? 0) : 0)
  if (!list || !health) return null
  const care = features.kinderlos ? list.pv.kinderlos : list.pv.kinder[Math.max(0, Math.min(5, features.kinder) - 1)]!
  const base = list.pv.kinder[0]!
  const part = (amount: Cents) => ratio(amount, days, 30)
  return { kv: part(health), pv: part(care), firmKv: part(ratio(health, 1, 2)), firmPv: part(saxony ? ratio(base, 13, 36) : ratio(base, 1, 2)) }
}
