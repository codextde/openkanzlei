import { computePlan, type PlanData, type PlanResult, type ScenarioName } from '~/core/costing/plan.ts'
import type { Out } from '../../api.ts'

export type Loaded = Out<'costing', 'plan'>
export interface Draft {
  name: string
  note: string | null
  /** The scenario that counts as the plan elsewhere, in the BWA for example. */
  scenario: ScenarioName
  data: PlanData
}
export interface PlanView {
  plan: Loaded
  draft: Draft
  result: PlanResult
  /** Scenario on screen. */
  shown: ScenarioName
  years: { name: string; from: number; to: number }[]
  /** Index of the year on screen. */
  year: number
  mayWrite: boolean
  set(change: Partial<Draft>): void
  setData(change: Partial<PlanData>): void
}
export const scenarioNames: Record<ScenarioName, string> = { base: 'Erwartet', better: 'Besser', worse: 'Schlechter' }

export const compute = (plan: Loaded, data: PlanData, scenario: ScenarioName) => computePlan(data, plan.year.start, plan.firstYear, scenario)

export function yearsOf(plan: Loaded, data: PlanData, months: string[]): PlanView['years'] {
  return Array.from({ length: data.years }, (_, i) => {
    const from = i === 0 ? 0 : plan.firstYear + (i - 1) * 12
    const to = plan.firstYear + i * 12
    const [a, b] = [months[from]!.slice(0, 4), months[to - 1]!.slice(0, 4)]
    return { name: a === b ? a : `${a}/${b.slice(2)}`, from, to }
  })
}
export const shortMonth = (m: string) => `${m.slice(5)}/${m.slice(2, 4)}`
export const monthOptions = (months: string[]) => months.map((m) => ({ value: m, label: shortMonth(m) }))
