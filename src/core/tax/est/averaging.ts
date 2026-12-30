import { type Cents, sum } from '../../money.ts'
import { type EstInput, mulDiv, tariffTax } from '../est.ts'

const positive = (n: number) => Math.max(0, n)

/** § 32c EStG: the reduction comes with the return of the last of three fixed years. */
export const averagingYears = [2025, 2028]

/** The two years before, already divided: tax on the farm income as it was, and with the average. */
export interface FarmAverage {
  farming: Cents
  actual: Cents
  fictitious: Cents
}

/** § 32c Abs. 3 Satz 1 EStG: the part of the tariff tax that falls on the farm. */
export const farmPart = (tax: Cents, farming: Cents, positiveIncome: Cents): Cents => (positiveIncome > 0 ? mulDiv(tax, Math.min(positive(farming), positiveIncome), positiveIncome) : 0)

export const averageOf = (farming: Cents[]): Cents => Math.round(sum(farming) / 3)

export interface EarlierYear {
  year: number
  farming: Cents
  /** Sum of the kinds of income with a positive result. */
  positive: Cents
  taxable: Cents
  splitting: boolean
}

/** The fictitious year from its figures alone: only the farm income in the taxable income changes. */
export function averagedYear(y: EarlierYear, average: Cents): Cents {
  const tax = tariffTax(y.taxable - y.farming + average, y.year, { splitting: y.splitting })
  return farmPart(tax, average, y.positive - positive(y.farming) + positive(average))
}

/** The same return with another income from the farm. */
export function withFarming(input: EstInput, change: Cents): EstInput {
  const found = input.persons.findIndex((p) => p.farming)
  const persons = input.persons.map((p, i) => (i === Math.max(0, found) ? { ...p, farming: (p.farming ?? 0) + change } : p)) as EstInput['persons']
  return { ...input, persons, averaging: undefined }
}
