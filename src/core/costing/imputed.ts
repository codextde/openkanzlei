import { type Cents, percentOf, round } from '../money.ts'

export const imputedKinds = {
  depreciation: 'Abschreibung',
  interest: 'Zinsen',
  salary: 'Unternehmerlohn',
  rent: 'Miete',
  risk: 'Wagnisse',
} as const
export type ImputedKind = keyof typeof imputedKinds

export interface ImputedCost {
  kind: ImputedKind
  /** Replacement value, capital in use, yearly salary, yearly rent or the turnover the risk is measured on. */
  base: Cents
  rate: number | null
  years: number | null
}

export function imputedPerYear(c: ImputedCost): Cents {
  if (c.kind === 'depreciation') return c.years ? round(c.base / c.years) : 0
  if (c.kind === 'interest' || c.kind === 'risk') return percentOf(c.base, c.rate ?? 0)
  return c.base
}
/** Month 1 to 12; the twelve parts add up to the year. */
export const imputedInMonth = (c: ImputedCost, month: number): Cents => {
  const year = imputedPerYear(c)
  return round((year * month) / 12) - round((year * (month - 1)) / 12)
}
