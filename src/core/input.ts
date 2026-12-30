import { daysInMonth, type IsoDate, parseDate, splitDate } from './dates.ts'
import { type Cents, formatEuro, grouped, parseCents, parseDecimal } from './money.ts'

/** What a field makes of typed text: the value, or one sentence on why it cannot be read. */
export type Reading<T> = { value: T } | { problem: string }

const quote = (text: string) => `„${text.trim().length > 24 ? `${text.trim().slice(0, 24)}…` : text.trim()}“`
const inWords = ['keine', 'eine', 'zwei', 'drei', 'vier', 'fünf', 'sechs']
const atMost = (digits: number) => (digits === 0 ? 'Bitte eine ganze Zahl eingeben.' : `Höchstens ${inWords[digits] ?? digits} ${digits === 1 ? 'Stelle' : 'Stellen'} hinter dem Komma.`)
function decimals(number: string): number {
  if (number.includes(',')) return number.split(',')[1]!.length
  return grouped.test(number) ? 0 : (number.split('.')[1]?.length ?? 0)
}

export function readDate(text: string, reference: IsoDate): Reading<IsoDate> {
  const value = parseDate(text, reference)
  if (value) return { value }
  const parts = splitDate(text, reference)
  if (!parts) return { problem: `${quote(text)} ist kein Datum.` }
  const [d, m, y] = parts
  const leapDay = d === 29 && m === 2 && daysInMonth(y, 2) === 28
  return { problem: `Den ${d}.${m}.${leapDay ? y : ''} gibt es nicht.` }
}

/** Only the result of a sum is rounded; an amount with three digits behind the comma is a slip or an English one. */
export function amountProblem(text: string, readable: boolean): string | null {
  if (!readable) return `${quote(text)} ist kein Betrag.`
  const [first = '', ...more] = text.replace(/\s/g, '').match(/[\d.,]+/g) ?? []
  return more.length === 0 && decimals(first) > 2 ? atMost(2) : null
}

interface Range {
  min?: number
  max?: number
}
/** A page that corrected the value by itself would change what somebody typed. */
const within = (value: number, { min, max }: Range, show: (value: number) => string): Reading<number> =>
  min !== undefined && value < min ? { problem: `Mindestens ${show(min)}.` } : max !== undefined && value > max ? { problem: `Höchstens ${show(max)}.` } : { value }

export function readCents(text: string, range: Range = {}): Reading<Cents> {
  const value = parseCents(text)
  const problem = amountProblem(text, value !== null)
  return value === null || problem ? { problem: problem! } : within(value, range, formatEuro)
}

export interface Limits extends Range {
  digits?: number
}
/** More digits than a field shows would change behind the back of whoever typed them. */
export function readNumber(text: string, { digits = 4, ...range }: Limits): Reading<number> {
  const input = text.replace(/\s/g, '')
  const minus = input.startsWith('-')
  const size = parseDecimal(minus ? input.slice(1) : input)
  if (size === null) return { problem: `${quote(text)} ist keine Zahl.` }
  if (decimals(input) > digits) return { problem: atMost(digits) }
  return within(minus && size ? -size : size, range, (n) => n.toLocaleString('de-DE', { useGrouping: false }))
}
