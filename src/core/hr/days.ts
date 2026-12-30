import { addDays, weekday, year, type IsoDate } from '../dates.ts'
import { holidays, type Place } from '../tax/deadlines.ts'

/** Agreed hours for Monday to Sunday. */
export type Week = number[]

/** What decides whether a day is a working day. */
export interface Calendar {
  place: Place
  weekAt: (date: IsoDate) => Week
  /** Share of a normal day worked on 24 and 31 December: 1, 0.5 or 0. */
  eve?: number
}

export const holidayName = (date: IsoDate, place: Place): string | null => holidays(year(date), place).find((h) => h.date === date)?.name ?? null
const eveShare = (date: IsoDate, eve = 1) => (date.endsWith('-12-24') || date.endsWith('-12-31') ? eve : 1)

/** Agreed hours on a day: nothing on public holidays. */
export const plannedHours = (date: IsoDate, c: Calendar): number => (holidayName(date, c.place) ? 0 : c.weekAt(date)[weekday(date) - 1]! * eveShare(date, c.eve))
/** 1, 0.5 or 0 working days. */
export const dayValue = (date: IsoDate, c: Calendar): number => (plannedHours(date, c) > 0 ? eveShare(date, c.eve) : 0)

export function* eachDay(from: IsoDate, to: IsoDate): Generator<IsoDate> {
  for (let d = from; d <= to; d = addDays(d, 1)) yield d
}

export interface Span {
  from: IsoDate
  to: IsoDate
  /** The first or last day is only half a day. */
  halfStart?: boolean
  halfEnd?: boolean
}
export const shareOf = (span: Span, date: IsoDate): number => ((span.halfStart && date === span.from) || (span.halfEnd && date === span.to) ? 0.5 : 1)

/** Working days a time off costs: only days on which the person would have worked. */
export function workingDays(span: Span, c: Calendar): number {
  let days = 0
  for (const d of eachDay(span.from, span.to)) days += dayValue(d, c) * shareOf(span, d)
  return days
}

export const daysPerWeek = (week: Week): number => week.filter((h) => h > 0).length
