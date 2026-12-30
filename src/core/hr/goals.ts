import type { Cents } from '../money.ts'

export interface GoalResult {
  /** Percent of the whole agreement; all goals together 100. */
  weight: number
  /** Percent reached; null while nobody has judged it. */
  achieved: number | null
}
/** Weighted result in percent; null while a goal is open or the weights do not add up. */
export function reached(goals: GoalResult[]): number | null {
  if (goals.reduce((n, g) => n + g.weight, 0) !== 100 || goals.some((g) => g.achieved === null)) return null
  return goals.reduce((n, g) => n + g.weight * g.achieved!, 0) / 100
}
export function bonusOf(target: Cents, goals: GoalResult[]): Cents | null {
  const percent = reached(goals)
  return percent === null ? null : Math.round((target * percent) / 100)
}
