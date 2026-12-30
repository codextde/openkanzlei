import { addDays, type IsoDate } from '../dates.ts'

/** What the data are delivered for, and the days it follows from (§ 28p Abs. 6a and 6b SGB IV). */
export interface AuditCase {
  /** 1: audit announced, 2: change of the program, 3: change of the service provider; null: not said yet. */
  reason: 1 | 2 | 3 | null
  /** Date of the letter that announces the audit. */
  announced: IsoDate | null
  /** The audited time as the letter names it. */
  from: IsoDate | null
  to: IsoDate | null
  /** Last day with the old program or service provider. */
  changed: IsoDate | null
}
export interface Span {
  from: IsoDate
  to: IsoDate
}
const january = (day: IsoDate, before: number): IsoDate => `${Number(day.slice(0, 4)) - before}-01-01`

/** Payroll data begin a year before the audited time, and end with the last month paid; without a letter five years count (Grundsätze 2.4.1 and 2.4.3). */
export function wagesSpan(c: AuditCase, last: IsoDate, today: IsoDate): Span {
  if (c.reason === 2 || c.reason === 3) return { from: january(c.changed ?? today, 5), to: c.changed && c.changed < last ? c.changed : last }
  return { from: c.from ? january(c.from, 1) : january(c.announced ?? today, 5), to: last }
}
/** The books cover the audited time itself; without one, up to the month before the letter (Grundsätze 2.4.2). */
export function booksSpan(c: AuditCase, today: IsoDate): Span {
  if (c.reason === 2 || c.reason === 3) return { from: january(c.changed ?? today, 5), to: c.changed ?? today }
  const letter = c.announced ?? today
  return { from: c.from ?? january(letter, 5), to: c.to ?? addDays(`${letter.slice(0, 7)}-01`, -1) }
}
