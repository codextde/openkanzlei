import type { Rate } from './types.ts'

/** The value in force on a day. A date before the first known value takes the first one. */
export function rateAt(rates: Rate[], key: string, date: string): number {
  const rate = rates.find((r) => r.key === key)
  if (!rate) throw new Error(`Unknown rate ${key}`)
  return (rate.values.findLast((v) => v.from <= date) ?? rate.values[0]!).value
}
