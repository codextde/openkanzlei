import type { Cents } from '../../money.ts'

export interface SmallBusiness {
  /** null: last year's turnover is not known. */
  exempt: boolean | null
  previous: Cents | null
  current: Cents
  previousLimit: Cents
  currentLimit: Cents
  /** Day of the turnover that went over the limit of the running year; it and all later ones are taxed. */
  crossedOn: string | null
  /** Next year the exemption needs this year's turnover to stay below the lower limit. */
  nextYear: boolean
}

/** § 19 Abs. 1 UStG since 2025: last year up to the lower limit, this year up to the upper one. Turnover without the exempt treatments (Abs. 2). */
export function smallBusiness(i: { previous: Cents | null; turnover: { date: string; amount: Cents }[]; previousLimit: Cents; currentLimit: Cents }): SmallBusiness {
  let current = 0
  let crossedOn: string | null = null
  for (const t of i.turnover.toSorted((a, b) => a.date.localeCompare(b.date))) {
    current += t.amount
    if (crossedOn === null && current > i.currentLimit) crossedOn = t.date
  }
  const exempt = i.previous === null ? null : i.previous <= i.previousLimit && crossedOn === null
  return { exempt, previous: i.previous, current, previousLimit: i.previousLimit, currentLimit: i.currentLimit, crossedOn, nextYear: current <= i.previousLimit }
}
