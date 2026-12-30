import { addDays, type IsoDate, weekday, year } from '../dates.ts'
import { easter } from '../tax/deadlines.ts'

/** Days on which the TARGET system of the ECB is closed; no SEPA payment is carried out then. */
export function isBankDay(date: IsoDate): boolean {
  if (weekday(date) > 5) return false
  const day = date.slice(5)
  if (['01-01', '05-01', '12-25', '12-26'].includes(day)) return false
  const sunday = easter(year(date))
  return date !== addDays(sunday, -2) && date !== addDays(sunday, 1)
}

/** The day itself or the next bank day. */
export function bankDay(date: IsoDate): IsoDate {
  let day = date
  while (!isBankDay(day)) day = addDays(day, 1)
  return day
}

/** `count` bank days after a date. */
export function addBankDays(date: IsoDate, count: number): IsoDate {
  let day = bankDay(date)
  for (let i = 0; i < count; i++) day = bankDay(addDays(day, 1))
  return day
}
