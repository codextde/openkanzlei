import { isDate, makeDate } from '../../dates.ts'
import { readMoney } from '../../exchange/csvTable.ts'
import type { Cents } from '../../money.ts'

/** "1.234,56", "1,234.56", "−5.40"; "--" and blank mean nothing. */
export const moneyOf = (raw: string | undefined): Cents | null => readMoney((raw ?? '').replace(/[−–]/g, '-').replace(/^-+$/, ''))

/** An exchange rate: "0,85", "1.0823"; null when there is none. */
export function rateValue(raw: string): number | null {
  const rate = Number(raw.replace(/\s/g, '').replace(',', '.'))
  return raw && Number.isFinite(rate) && rate > 0 ? rate : null
}

const months: Record<string, number> = { jan: 1, feb: 2, mär: 3, mrz: 3, mar: 3, apr: 4, mai: 5, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, dez: 12, dec: 12 }
const year = (text: string) => (text.length === 2 ? 2000 + Number(text) : Number(text))
const valid = (y: number, m: number, d: number) => {
  const iso = m >= 1 && m <= 12 ? makeDate(y, m, d) : ''
  return isDate(iso) ? iso : null
}

function named(text: string): string | null {
  const day = text.match(/^(\d{1,2})[. -]+([a-zä]{3})[a-zä]*[. -]+(\d{4}|\d{2})\b/i)
  if (day) return valid(year(day[3]!), months[day[2]!.toLowerCase()] ?? 0, Number(day[1]))
  const month = text.match(/^([a-zä]{3})[a-zä]*[. -]+(\d{1,2}),? +(\d{4})/i)
  return month ? valid(Number(month[3]), months[month[1]!.toLowerCase()] ?? 0, Number(month[2])) : null
}
const slashed = (text: string) => text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/)

/**
 * Reads the dates of a column. "03/02/2026" is the 2nd of March or the 3rd of February: a part above 12 decides,
 * otherwise the reading that gives the shorter period, because a file covers days in a row.
 */
export function dateReader(values: string[]): (raw: string | undefined) => string | null {
  const pairs = values.map(slashed).filter((m) => m !== null)
  const read = (m: RegExpMatchArray, monthFirst: boolean) => valid(year(m[3]!), Number(m[monthFirst ? 1 : 2]), Number(m[monthFirst ? 2 : 1]))
  const span = (monthFirst: boolean) => {
    const days = pairs.map((m) => read(m, monthFirst))
    if (days.some((d) => d === null)) return Infinity
    const sorted = (days as string[]).sort()
    return Date.parse(sorted.at(-1)!) - Date.parse(sorted[0]!)
  }
  const monthFirst = pairs.length > 0 && span(true) < span(false)
  return (raw) => {
    const text = (raw ?? '').trim()
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/)
    if (iso) return valid(Number(iso[1]), Number(iso[2]), Number(iso[3]))
    const dotted = text.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})\b/)
    if (dotted) return valid(year(dotted[3]!), Number(dotted[2]), Number(dotted[1]))
    const pair = slashed(text)
    return pair ? read(pair, monthFirst) : named(text)
  }
}
