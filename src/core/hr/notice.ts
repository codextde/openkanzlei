import { addDays, addMonths, day, endOfMonth, makeDate, month, year, type IsoDate } from '../dates.ts'

/** § 622 BGB. Months of notice to the end of a month by years of employment, for the employer. */
const steps: [years: number, months: number][] = [[20, 7], [15, 6], [12, 5], [10, 4], [8, 3], [5, 2], [2, 1]]

export interface NoticeEnd {
  end: IsoDate
  rule: string
}
/** Last day of an employment after a notice that arrives on `received`. */
export function noticeEnd(o: { start: IsoDate; received: IsoDate; by: 'employer' | 'employee'; probationUntil?: IsoDate | null; sameForEmployee?: boolean }): NoticeEnd {
  const sixMonths = addDays(addMonths(o.start, 6), -1)
  const probation = o.probationUntil && (o.probationUntil < sixMonths ? o.probationUntil : sixMonths)
  if (probation && o.received <= probation) return { end: addDays(o.received, 14), rule: 'Zwei Wochen in der Probezeit (§ 622 Abs. 3 BGB)' }
  if (o.by === 'employer' || o.sameForEmployee) {
    const step = steps.find(([years]) => addMonths(o.start, years * 12) <= o.received)
    if (step) return { end: monthsToEnd(o.received, step[1]), rule: `${step[1]} ${step[1] === 1 ? 'Monat' : 'Monate'} zum Monatsende nach ${step[0]} Jahren (§ 622 Abs. 2 BGB)` }
  }
  const earliest = addDays(o.received, 28)
  const fifteenth = makeDate(year(earliest), month(earliest), 15)
  return { end: day(earliest) <= 15 ? fifteenth : endOfMonth(earliest), rule: 'Vier Wochen zum 15. oder zum Monatsende (§ 622 Abs. 1 BGB)' }
}
/** First end of a month that lies at least so many months after a day. */
function monthsToEnd(received: IsoDate, months: number): IsoDate {
  // A notice on the last day of a month still counts for the next month as a whole.
  const base = received === endOfMonth(received) ? received : addDays(`${received.slice(0, 7)}-01`, -1)
  const candidate = endOfMonth(addMonths(`${base.slice(0, 7)}-01`, months))
  return addMonths(received, months) <= candidate ? candidate : endOfMonth(addMonths(`${candidate.slice(0, 7)}-01`, 1))
}
