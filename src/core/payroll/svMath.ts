import type { Cents } from '../money.ts'

/** Exact arithmetic of the contributions: rates are kept as integers with four decimals of a percent, 14.6 % = 146000. */
const RATE = 10_000
export const rateInt = (percent: number): number => {
  const value = Math.round(percent * RATE)
  if (Math.abs(value - percent * RATE) > 1e-6) throw new RangeError(`Rate ${percent} has more than four decimals`)
  return value
}

/** n / d, half up, exact. */
export function divide(n: bigint, d: bigint): Cents {
  if (n < 0n || d <= 0n) throw new RangeError('Negative contribution base')
  return Number((2n * n + d) / (2n * d))
}

/** base × rate (as rateInt), half up to the cent. */
export const share = (base: Cents, rate: number): Cents => divide(BigInt(base) * BigInt(rate), BigInt(100 * RATE))
export const ratio = (amount: Cents, n: number, d: number): Cents => divide(BigInt(amount) * BigInt(n), BigInt(d))
