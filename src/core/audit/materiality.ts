import { percentOf } from '../money.ts'

/** What the size of an error is measured against. The ranges are common practice, not law; the reason for the choice belongs into the file. */
export const bases = {
  profit: { label: 'Ergebnis vor Steuern', range: [3, 10], typical: 5, when: 'Dauerhaft gewinnorientierte Unternehmen mit stabilem Ergebnis' },
  revenue: { label: 'Umsatzerlöse', range: [0.5, 1.5], typical: 1, when: 'Schwankendes oder sehr niedriges Ergebnis' },
  assets: { label: 'Bilanzsumme', range: [0.5, 2], typical: 1, when: 'Vermögensverwaltende oder anlageintensive Unternehmen' },
  equity: { label: 'Eigenkapital', range: [1, 5], typical: 3, when: 'Unternehmen in Krise oder Gründung' },
} as const
export type Base = keyof typeof bases

export interface MaterialityInput {
  base: Base
  percent: number
  /** Share of the total for the work on single positions, against many small errors adding up. */
  performancePercent: number
  /** Share below which errors are not collected. */
  trivialPercent: number
}
export interface Materiality {
  value: number
  total: number
  performance: number
  trivial: number
  /** Outside the usual range. */
  unusual: boolean
}
const roundDown = (cents: number): number => {
  const step = cents >= 100_000_00 ? 1_000_00 : cents >= 10_000_00 ? 500_00 : cents >= 1_000_00 ? 100_00 : 10_00
  return Math.floor(cents / step) * step
}
export function materiality(value: number, i: MaterialityInput): Materiality {
  const total = roundDown(percentOf(Math.abs(value), i.percent))
  const [low, high] = bases[i.base].range
  return { value, total, performance: roundDown(percentOf(total, i.performancePercent)), trivial: roundDown(percentOf(total, i.trivialPercent)), unusual: i.percent < low || i.percent > high }
}
/** Profit when it is steady and worth it, otherwise turnover. */
export function suggestBase(figures: Record<Base, number>): Base {
  if (figures.profit > 0 && figures.revenue > 0 && figures.profit / figures.revenue >= 0.02) return 'profit'
  return figures.revenue > 0 ? 'revenue' : 'assets'
}

/** Likelihood times impact, both 1 to 3. */
export const riskLevel = (likelihood: number, impact: number): 'high' | 'medium' | 'low' => (likelihood * impact >= 6 ? 'high' : likelihood * impact >= 3 ? 'medium' : 'low')
