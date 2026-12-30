import { addDays, addMonths, diffDays, formatDate, type IsoDate, parseDate } from '../dates.ts'
import { amountProblem, type Reading } from '../input.ts'
import { type Cents, parseCents } from '../money.ts'

export interface Turnover {
  cents: Cents
  /** What was typed; null keeps the side of the line. */
  side: 'S' | 'H' | null
  currency: string | null
}

/** Reads "1190", "1.190,00 H", "-1190", "1190+", "S 119+38,50", "250 USD". + is debit, - is credit of the account. */
export function parseTurnover(text: string): Turnover | null {
  const match = text.trim().toUpperCase().match(/^([SH])?\s*([^A-Z]+?)\s*(?:€|([A-Z]{3}))?\s*([SH])?$/)
  if (!match) return null
  const letter = (match[4] ?? match[1] ?? null) as 'S' | 'H' | null
  const sum = match[2]!
  const tail = sum.match(/^(.*[\d.,])\s*([+-])$/)
  const sign = tail?.[2] ?? sum.match(/^[+-]/)?.[0]
  const total = parseCents((tail?.[1] ?? sum).replace(/^\+/, ''))
  if (total === null) return null
  const side = letter ?? (total < 0 || sign === '-' ? 'H' : sign === '+' ? 'S' : null)
  return { cents: Math.abs(total), side, currency: match[3] && match[3] !== 'EUR' ? match[3] : null }
}

export function readTurnover(text: string): Reading<Turnover> {
  const value = parseTurnover(text)
  const problem = amountProblem(text, value !== null)
  return value && !problem ? { value } : { problem: problem! }
}

/** "RE-0099" -> "RE-0100"; text without a number at the end stays. */
export function nextNumber(text: string): string {
  const digits = text.match(/\d+$/)?.[0]
  if (!digits) return text
  return text.slice(0, -digits.length) + String(BigInt(digits) + 1n).padStart(digits.length, '0')
}

export interface SecondField {
  doc2: string | null
  dueDate: IsoDate | null
}
/** Belegfeld 2 holds a due date ("1504", "15.04.26", "+30" for days after the document) or any other reference. */
export function readSecondField(text: string, date: IsoDate): SecondField {
  const input = text.trim()
  if (!input) return { doc2: null, dueDate: null }
  const days = input.match(/^\+(\d{1,3})$/)?.[1]
  if (days) return { doc2: null, dueDate: addDays(date, Number(days)) }
  if (!/^(\d{4}|\d{6}|\d{8}|\d{1,2}\.\d{1,2}\.(\d{2}|\d{4})?)$/.test(input)) return { doc2: input, dueDate: null }
  const due = parseDate(input, date)
  if (!due) return { doc2: input, dueDate: null }
  const noYear = input.replace(/\D/g, '').length <= 4
  return { doc2: null, dueDate: noYear && diffDays(date, due) < -180 ? addMonths(due, 12) : due }
}

export const showSecondField = (field: SecondField): string => (field.dueDate ? formatDate(field.dueDate) : (field.doc2 ?? ''))
