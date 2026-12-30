import type { IsoDate } from '../dates.ts'
import { nextWorkday, type Place } from '../tax/deadlines.ts'

/** `moved`: the day the law names, when the last day is a later one. */
export interface Due {
  due: IsoDate
  moved: IsoDate | null
}
/**
 * Notices and returns: a last day on a Saturday, Sunday or holiday moves to the next working day (§ 108 Abs. 3 AO, § 26 Abs. 3 SGB X, § 193 BGB).
 * Not for contributions and their statements, which count bank days back from the end of the month (§ 23 Abs. 1, § 28f Abs. 3 SGB IV), nor for the Sofortmeldung.
 */
export function dueBy(day: IsoDate, place: Place): Due {
  const due = nextWorkday(day, place)
  return { due, moved: due === day ? null : day }
}
