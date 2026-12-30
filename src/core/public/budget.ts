import type { Cents } from '../money.ts'

export interface Pool {
  id: number
  name: string
  /** Empty: every product. */
  products: string[]
  /** Beginnings of account numbers. */
  accounts: string[]
  /** Income above the plan raises what may be spent, income below lowers it (§ 21 Abs. 2 KomHVO NRW). */
  income: boolean
}
export interface UnitFigures {
  /** Plan of the year. */
  plan: Cents
  /** Supplementary budgets. */
  supplement: Cents
  /** Carried over from the year before. */
  carried: Cents
  /** Approved above plan, and moved from or to other units. */
  moved: Cents
  locked: Cents
  /** Extra income of the pool. */
  income: Cents
  booked: Cents
  /** Determined, but not in the books yet. */
  pending: Cents
  reserved: Cents
}
export const noFigures = (): UnitFigures => ({ plan: 0, supplement: 0, carried: 0, moved: 0, locked: 0, income: 0, booked: 0, pending: 0, reserved: 0 })
/** Fortgeschriebener Ansatz. */
export const updatedPlan = (f: UnitFigures): Cents => f.plan + f.supplement + f.carried + f.moved
export const available = (f: UnitFigures): Cents => updatedPlan(f) - f.locked + f.income - f.booked - f.pending - f.reserved

const holds = (pool: Pool, product: string, account: string) => (pool.products.length === 0 || pool.products.some((p) => product === p || product.startsWith(`${p}.`))) && pool.accounts.some((a) => account.startsWith(a))
/** The first pool that takes the pair, or the pair on its own. */
export function unitOf(pools: Pool[], product: string, account: string): { key: string; pool: Pool | null } {
  const pool = pools.find((p) => holds(p, product, account)) ?? null
  return { key: pool ? `pool:${pool.id}` : `${product}|${account}`, pool }
}

/** Reduction of the year's result allowed without naming the places, § 79 Abs. 3 GO NRW: at most 2 % of the ordinary expenses. */
export const cutLimit = (ordinaryExpenses: Cents, percent: number): Cents => Math.floor((ordinaryExpenses * percent) / 100)
