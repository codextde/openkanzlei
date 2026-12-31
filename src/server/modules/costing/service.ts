import { computePlan, type PlanData, type PlanResult, type ScenarioName } from '../../../core/costing/plan.ts'
import { monthsBetween } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { readRow } from '../../rows.ts'
import { fiscalYear, type FiscalYear } from '../clients/index.ts'
import { runTotals } from './allocation.ts'
import { costLines } from './lines.ts'

export interface PlanRow {
  id: number
  clientId: number
  fiscalYearId: number
  name: string
  active: number
  scenario: ScenarioName
  data: string
  note: string | null
  updatedAt: string
  updatedBy: number | null
}

export const planData = (plan: Pick<PlanRow, 'data'>): PlanData => readRow('Planung', plan, (r) => JSON.parse(r.data) as PlanData)

export function planResult(db: Db, clientId: number, plan: PlanRow, scenario: ScenarioName = plan.scenario): PlanResult {
  const fy = fiscalYear(db, clientId, plan.fiscalYearId)
  return computePlan(planData(plan), fy.start, monthsBetween(fy.start, fy.end) + 1, scenario)
}

export const activePlan = (db: Db, clientId: number, fiscalYearId: number): PlanRow | null => db.one<PlanRow>('SELECT * FROM businessPlans WHERE clientId = ? AND fiscalYearId = ? AND active = 1', [clientId, fiscalYearId])

/**
 * The active plan of a year as BWA rows per month ("2026-03"), sum rows included, signs as in the BWA (costs positive).
 * Empty when there is no active plan.
 */
export function planFor(db: Db, clientId: number, fiscalYearId: number): Record<string, Record<string, number>> {
  const plan = activePlan(db, clientId, fiscalYearId)
  if (!plan) return {}
  const fy = fiscalYear(db, clientId, fiscalYearId)
  const { months, rows } = planResult(db, clientId, plan)
  const own = months.filter((m) => m <= fy.end.slice(0, 7))
  return Object.fromEntries(Object.entries(rows).map(([id, values]) => [id, Object.fromEntries(own.map((m, i) => [m, values[i]!]))]))
}

/** Costs and revenue booked on one cost centre in a year by account (debit minus credit), and what the allocations put on it. */
export function centerCosts(db: Db, clientId: number, fy: FiscalYear, nr: string): { accounts: { account: string; amount: number }[]; allocated: number } {
  const accounts = new Map<string, number>()
  for (const l of costLines(db, clientId, fy)) if (l.cost1 === nr) accounts.set(l.account, (accounts.get(l.account) ?? 0) + l.amount)
  return { accounts: [...accounts].map(([account, amount]) => ({ account, amount })).sort((a, b) => a.account.localeCompare(b.account)), allocated: runTotals(db, clientId, fy.start, fy.end)[nr] ?? 0 }
}
