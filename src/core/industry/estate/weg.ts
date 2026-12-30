import { allocate, type Cents, round, sum } from '../../money.ts'
import type { CostKey } from './costs.ts'

export interface PlanLine {
  amount: Cents
  key: CostKey
  unitId: number | null
}
export interface OwnerUnit {
  id: number
  area: number
  mea: number
}
export interface OwnerPlan {
  unitId: number
  cost: Cents
  reserve: Cents
  monthlyCost: Cents
  monthlyReserve: Cents
}
/** Nobody knows next year's consumption, so what is metered goes by area. Shares of ownership are the rule, § 16 Abs. 2 WEG. */
const weightOf = (key: CostKey, u: OwnerUnit, unitId: number | null): number => (key === 'direct' ? Number(u.id === unitId) : key === 'units' ? 1 : key === 'mea' ? u.mea : u.area)

/** Wirtschaftsplan, § 28 Abs. 1 WEG: what each unit pays in advance for costs and the reserve. */
export function ownerPlan(p: { lines: PlanLine[]; reserve: Cents; units: OwnerUnit[] }): OwnerPlan[] {
  const shares = p.lines.map((l) => allocate(l.amount, p.units.map((u) => weightOf(l.key, u, l.unitId))))
  const reserves = allocate(p.reserve, p.units.map((u) => u.mea))
  return p.units.map((u, k) => {
    const cost = sum(shares.map((s) => s[k]!))
    return { unitId: u.id, cost, reserve: reserves[k]!, monthlyCost: round(cost / 12), monthlyReserve: round(reserves[k]! / 12) }
  })
}

/** Erhaltungsrücklage as it is, and what owners still owe to it, § 28 Abs. 4 WEG. */
export const reserve = (p: { opening: Cents; due: Cents; paid: Cents; interest: Cents; spent: Cents }): { closing: Cents; missing: Cents } => ({ closing: p.opening + p.paid + p.interest - p.spent, missing: p.due - p.paid })
