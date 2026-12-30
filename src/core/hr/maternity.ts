import { addDays, addMonths, diffDays, type IsoDate } from '../dates.ts'

export interface MaternityInput {
  /** Expected day of birth. */
  expected: IsoDate
  born?: IsoDate | null
  /** Premature birth, more than one child, or a disability of the child found within eight weeks. */
  twelveWeeks?: boolean
}
export interface Maternity {
  from: IsoDate
  to: IsoDate
  /** Days added because the child came early. */
  addedDays: number
  /** § 17 MuSchG */
  dismissalUntil: IsoDate
}

/** Protection periods after § 3 MuSchG: six weeks before the expected day, eight or twelve weeks after the birth. */
export function maternity({ expected, born, twelveWeeks }: MaternityInput): Maternity {
  const from = addDays(expected, -42)
  const birth = born ?? expected
  const lost = born && born < expected ? Math.min(42, diffDays(born, expected)) : 0
  const to = addDays(birth, (twelveWeeks ? 84 : 56) + lost)
  const fourMonths = addMonths(birth, 4)
  return { from: birth < from ? birth : from, to, addedDays: lost, dismissalUntil: fourMonths > to ? fourMonths : to }
}

/** § 3 Abs. 5 MuSchG, from the 13th week of pregnancy. */
export const miscarriageWeeks = (pregnancyWeek: number): number => (pregnancyWeek >= 20 ? 8 : pregnancyWeek >= 17 ? 6 : pregnancyWeek >= 13 ? 2 : 0)
export function miscarriage(date: IsoDate, pregnancyWeek: number): Maternity | null {
  const weeks = miscarriageWeeks(pregnancyWeek)
  return weeks ? { from: addDays(date, 1), to: addDays(date, weeks * 7), addedDays: 0, dismissalUntil: addMonths(date, 4) } : null
}

export interface ParentalCheck {
  /** Latest day the employee has to ask. */
  askBy: IsoDate
  weeks: 7 | 13
  problems: string[]
}
/** §§ 15, 16 BEEG */
export function parentalLeave(childBorn: IsoDate, from: IsoDate, to: IsoDate, asked: IsoDate): ParentalCheck {
  const third = addMonths(childBorn, 36)
  const eighth = addMonths(childBorn, 96)
  const weeks = from < third ? 7 : 13
  const askBy = addDays(from, -7 * weeks)
  const problems: string[] = []
  if (from < childBorn) problems.push('Die Elternzeit beginnt frühestens mit der Geburt.')
  if (to >= eighth) problems.push('Elternzeit gibt es nur bis zum achten Geburtstag des Kindes.')
  else if (to >= addMonths(third, 0) && addMonths(from > third ? from : third, 24) <= to) problems.push('Nach dem dritten Geburtstag sind höchstens 24 Monate möglich.')
  if (addMonths(from, 36) <= to) problems.push('Elternzeit dauert je Kind höchstens drei Jahre.')
  if (asked > askBy) problems.push(`Die Frist von ${weeks} Wochen ist nicht eingehalten (§ 16 BEEG). Mit Ihrem Einverständnis geht es trotzdem.`)
  return { askBy, weeks, problems }
}

/** Whole calendar months inside a parental leave, for the cut of the leave (§ 17 BEEG). */
export function wholeCalendarMonths(from: IsoDate, to: IsoDate, year: number): number {
  let n = 0
  for (let m = 1; m <= 12; m++) {
    const first = `${year}-${String(m).padStart(2, '0')}-01`
    const last = addDays(addMonths(first, 1), -1)
    if (from <= first && to >= last) n++
  }
  return n
}
