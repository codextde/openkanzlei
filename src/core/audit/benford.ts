/** Benford's law: how often each leading digit appears in amounts that grew freely. */

export interface DigitRow {
  digit: number
  count: number
  actual: number
  expected: number
  /** Distance in standard deviations, with continuity correction. */
  z: number
}
export type Fit = 'close' | 'acceptable' | 'marginal' | 'none'
export interface DigitTest {
  position: 1 | 2
  n: number
  rows: DigitRow[]
  chi2: number
  /** Limit of chi² at 5 % error: 15.507 for eight, 16.919 for nine degrees of freedom. */
  limit: number
  /** Mean absolute deviation; it does not grow with the number of amounts, unlike chi². */
  mad: number
  fit: Fit
}

export const firstExpected = (digit: number): number => Math.log10(1 + 1 / digit)
export const secondExpected = (digit: number): number => Array.from({ length: 9 }, (_, i) => Math.log10(1 + 1 / (10 * (i + 1) + digit))).reduce((a, b) => a + b, 0)

/** First or second leading digit of an amount in cents; amounts below 10 euros say little and count for nothing. */
export function digitOf(cents: number, position: 1 | 2): number | null {
  const text = String(Math.abs(Math.round(cents)))
  return text.length < 4 ? null : Number(text[position - 1])
}

// Bands for the mean absolute deviation after Nigrini, Benford's Law (2012).
const bands: Record<1 | 2, [number, number, number]> = { 1: [0.006, 0.012, 0.015], 2: [0.008, 0.01, 0.012] }

export function digitTest(amounts: number[], position: 1 | 2): DigitTest {
  const digits = position === 1 ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
  const counts = new Map(digits.map((d) => [d, 0]))
  let n = 0
  for (const a of amounts) {
    const d = digitOf(a, position)
    if (d === null) continue
    counts.set(d, counts.get(d)! + 1)
    n++
  }
  let chi2 = 0
  const rows = digits.map((digit): DigitRow => {
    const count = counts.get(digit)!
    const expected = position === 1 ? firstExpected(digit) : secondExpected(digit)
    const actual = n ? count / n : 0
    if (n) chi2 += (count - n * expected) ** 2 / (n * expected)
    const gap = Math.abs(actual - expected)
    const correction = n && gap > 1 / (2 * n) ? 1 / (2 * n) : 0
    return { digit, count, actual, expected, z: n ? (gap - correction) / Math.sqrt((expected * (1 - expected)) / n) : 0 }
  })
  const mad = rows.reduce((s, r) => s + Math.abs(r.actual - r.expected), 0) / rows.length
  const [close, acceptable, marginal] = bands[position]
  return { position, n, rows, chi2, limit: position === 1 ? 15.507 : 16.919, mad, fit: mad <= close ? 'close' : mad <= acceptable ? 'acceptable' : mad <= marginal ? 'marginal' : 'none' }
}

/** Below this many amounts chance alone produces large gaps. */
export const enoughAmounts = 300
export const fitNames: Record<Fit, string> = { close: 'Enge Übereinstimmung', acceptable: 'Annehmbar', marginal: 'Grenzwertig', none: 'Keine Übereinstimmung' }
