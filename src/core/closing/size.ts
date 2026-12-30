import law from '../../data/closing.json' with { type: 'json' }
import type { Cents } from '../money.ts'
import type { Entity } from './entity.ts'

export const sizeClasses = ['kleinst', 'klein', 'mittel', 'gross'] as const
export type SizeClass = (typeof sizeClasses)[number]

export interface SizeFigures {
  /** Balance sheet total without a deficit not covered by equity (§ 267 Abs. 4a HGB). */
  total: Cents
  /** Revenue of the twelve months before the balance sheet date. */
  revenue: Cents
  /** Average of the four quarters, without trainees (§ 267 Abs. 5 HGB). */
  employees: number
}
export interface SizeYear {
  start: string
  figures: SizeFigures
}
export interface SizeResult {
  /** Class by the figures of this date alone. */
  own: SizeClass
  /** Class with legal effect: a limit counts once it was crossed on two dates in a row (§ 267 Abs. 4 Satz 1 HGB). */
  legal: SizeClass
  limits: { name: Exclude<SizeClass, 'gross'>; total: Cents; revenue: Cents; employees: number; kept: number }[]
}

const limitsAt = (start: string) => law.sizes.value.find((v) => v.from <= start) ?? law.sizes.value.at(-1)!
const bounds = ['kleinst', 'klein', 'mittel'] as const

function kept(f: SizeFigures, start: string, bound: (typeof bounds)[number]): number {
  const [total, revenue, employees] = limitsAt(start)[bound] as [number, number, number]
  return Number(f.total <= total) + Number(f.revenue <= revenue) + Number(f.employees <= employees)
}
const smallest = (within: (b: (typeof bounds)[number]) => boolean): SizeClass => bounds.find(within) ?? 'gross'

/** Size class of every year, oldest first. A new company is classed by its first date (§ 267 Abs. 4 Satz 2 HGB). */
export function sizeClassOf(years: SizeYear[]): SizeResult[] {
  const state = { kleinst: true, klein: true, mittel: true }
  return years.map(({ start, figures }, i) => {
    const before = years[i - 1]
    for (const b of bounds) {
      const now = kept(figures, start, b) >= 2
      // New limits also apply to the date before when the first year under them is judged (Art. 95 EGHGB).
      if (!before || (kept(before.figures, start, b) >= 2) === now) state[b] = now
    }
    const v = limitsAt(start)
    return {
      own: smallest((b) => kept(figures, start, b) >= 2),
      legal: smallest((b) => state[b]),
      limits: bounds.map((name) => ({ name, total: v[name][0]!, revenue: v[name][1]!, employees: v[name][2]!, kept: kept(figures, start, name) })),
    }
  })
}

/** Months to draw up the accounts: § 264 Abs. 1 HGB, for a cooperative § 336 Abs. 1 HGB. */
export const prepareMonths = (size: SizeClass, e: Pick<Entity, 'law'>, listed = false): number => (e.law === 'cooperative' ? (listed ? 4 : 5) : law.prepareMonths[size])
export const publicationFee = (size: SizeClass): Cents => law.publicationFees[size] + (size === 'kleinst' || size === 'klein' ? law.publicationFees.yearly.small : law.publicationFees.yearly.other)
