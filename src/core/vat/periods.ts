import { addDays, addMonths, endOfMonth, formatMonth, pad } from '../dates.ts'
import type { Period, Rhythm } from '../tax/deadlines.ts'

export type { Rhythm } from '../tax/deadlines.ts'

/** Keys of reporting periods: "2026-11", "2026-Q4", "2026". */
export const periodKey = ({ year, rhythm, number = 1 }: Period): string => (rhythm === 'month' ? `${year}-${pad(number)}` : rhythm === 'quarter' ? `${year}-Q${number}` : String(year))

export const isPeriod = (key: string): boolean => /^\d{4}(-(0[1-9]|1[0-2]|Q[1-4]))?$/.test(key)

export function parsePeriod(key: string): Period {
  if (!isPeriod(key)) throw new Error(`Bad period ${key}`)
  const year = Number(key.slice(0, 4))
  if (key.length === 4) return { year, rhythm: 'year', number: 1 }
  return key[5] === 'Q' ? { year, rhythm: 'quarter', number: Number(key[6]) } : { year, rhythm: 'month', number: Number(key.slice(5)) }
}

export function periodRange(key: string): { from: string; to: string } {
  const { year, rhythm, number = 1 } = parsePeriod(key)
  if (rhythm === 'year') return { from: `${year}-01-01`, to: `${year}-12-31` }
  const from = `${year}-${pad(rhythm === 'month' ? number : number * 3 - 2)}-01`
  return { from, to: endOfMonth(rhythm === 'month' ? from : addMonths(from, 2)) }
}

export function periodLabel(key: string): string {
  const { year, rhythm, number } = parsePeriod(key)
  return rhythm === 'month' ? formatMonth(key) : rhythm === 'quarter' ? `${number}. Quartal ${year}` : String(year)
}

export const periodsOf = (year: number, rhythm: Rhythm): string[] => Array.from({ length: { month: 12, quarter: 4, year: 1 }[rhythm] }, (_, i) => periodKey({ year, rhythm, number: i + 1 }))

export const periodAt = (date: string, rhythm: Rhythm): string => {
  const month = Number(date.slice(5, 7))
  return periodKey({ year: Number(date.slice(0, 4)), rhythm, number: rhythm === 'month' ? month : Math.ceil(month / 3) })
}

export const previousPeriod = (key: string): string => periodAt(addDays(periodRange(key).from, -1), parsePeriod(key).rhythm)

/** Zeitraum in ELSTER messages: 01 to 12, 41 to 44. */
export const elsterPeriod = (key: string): string => {
  const { rhythm, number = 1 } = parsePeriod(key)
  return rhythm === 'month' ? pad(number) : rhythm === 'quarter' ? `4${number}` : '19'
}
