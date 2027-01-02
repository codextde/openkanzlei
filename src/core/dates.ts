/** Dates are ISO strings "YYYY-MM-DD"; months are "YYYY-MM". */
export type IsoDate = string

const toUtc = (d: IsoDate) => new Date(`${d}T00:00:00Z`)
const fromUtc = (d: Date): IsoDate => d.toISOString().slice(0, 10)

export const isDate = (text: string): boolean => /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(toUtc(text).getTime()) && fromUtc(toUtc(text)) === text
/** Has the form of a day, but may be one the month does not have, such as 31 February. */
export const isDayForm = (text: string): boolean => /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(text)
export const year = (d: IsoDate): number => Number(d.slice(0, 4))
export const month = (d: IsoDate): number => Number(d.slice(5, 7))
export const day = (d: IsoDate): number => Number(d.slice(8, 10))
export const pad = (n: number, width = 2): string => String(n).padStart(width, '0')
export const makeDate = (y: number, m: number, d: number): IsoDate => `${pad(y, 4)}-${pad(m)}-${pad(d)}`

export const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate()
export const endOfMonth = (d: IsoDate): IsoDate => makeDate(year(d), month(d), daysInMonth(year(d), month(d)))
export const startOfMonth = (d: IsoDate): IsoDate => `${d.slice(0, 7)}-01`

export function addDays(d: IsoDate, days: number): IsoDate {
  const date = toUtc(d)
  date.setUTCDate(date.getUTCDate() + days)
  return fromUtc(date)
}

/** Keeps the day where the month has it, otherwise the last day of the month. */
export function addMonths(d: IsoDate, months: number): IsoDate {
  const index = year(d) * 12 + (month(d) - 1) + months
  const y = Math.floor(index / 12)
  const m = (index % 12) + 1
  return makeDate(y, m, Math.min(day(d), daysInMonth(y, m)))
}

export const diffDays = (from: IsoDate, to: IsoDate): number => Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / 86_400_000)
export const monthsBetween = (from: IsoDate, to: IsoDate): number => (year(to) - year(from)) * 12 + month(to) - month(from)
/** 1 = Monday … 7 = Sunday */
export const weekday = (d: IsoDate): number => toUtc(d).getUTCDay() || 7

// Building the formatter costs far more than using it.
const berlin = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' })
/** Today in Germany. */
export const today = (): IsoDate => berlin.format(new Date())
const berlinClock = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'medium' })
/** A stored moment by the clock in Germany, for files that name the time without a zone. */
export const localTime = (at: Date | string = new Date()): string => berlinClock.format(typeof at === 'string' ? new Date(at) : at).replace(' ', 'T')
/** The day a stored moment falls on in Germany. A day, or a time without a zone, already is one. */
export function localDay(at: string): IsoDate
export function localDay(at: string | null | undefined): IsoDate | undefined
export function localDay(at: string | null | undefined): IsoDate | undefined {
  if (!at) return undefined
  // Stored moments are in UTC, one or two hours behind; until ten in the evening both have the same day.
  const moment = /T(2[2-9][\d:.]*Z|[\d:.]+[+-]\d\d:?\d\d)$/.test(at) ? new Date(at) : null
  return moment && !Number.isNaN(moment.getTime()) ? berlin.format(moment) : at.slice(0, 10)
}

/** Takes a day or a stored moment. */
export function formatDate(at: IsoDate | null | undefined): string {
  const d = localDay(at)
  return d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : ''
}
export const monthNames = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'] as const
export const formatMonth = (d: string): string => `${monthNames[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`

/** Day, month and year as typed; what is missing comes from the reference date. Null when it does not read like a date. */
export function splitDate(text: string, reference: IsoDate): [day: number, month: number, year: number] | null {
  const input = text.trim()
  const parts = input.match(/^(\d{1,2})(?:[.,\-/ ]+(\d{1,2})(?:[.,\-/ ]+(\d{4}|\d{2}))?)?\.?$/) ?? input.match(/^(\d)(\d\d)$/) ?? input.match(/^(\d\d)(\d\d)(\d{4}|\d{2})?$/)
  if (!parts) return null
  const [, d, m, y] = parts
  // Two digits: up to 30 years ahead, the rest is past, such as a date of birth.
  const y4 = !y ? year(reference) : y.length === 4 ? Number(y) : Number(y) + (2000 + Number(y) > year(reference) + 30 ? 1900 : 2000)
  return [Number(d), m ? Number(m) : month(reference), y4]
}

/** "7", "1503", "15.3.", "15.03.26", "150326", "15.03.2026" -> ISO; missing parts come from the reference date. */
export function parseDate(text: string, reference: IsoDate): IsoDate | null {
  if (isDate(text.trim())) return text.trim()
  const parts = splitDate(text, reference)
  const result = parts && makeDate(parts[2], parts[1], parts[0])
  return result && isDate(result) ? result : null
}
