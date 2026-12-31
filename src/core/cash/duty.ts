import data from '../../data/kasse.json' with { type: 'json' }
import { type IsoDate, makeDate } from '../dates.ts'
import type { Cents } from '../money.ts'

const rule = data.tillDuty
export const tillDutyLimits = { turnover: rule.turnoverEuro * 100, cash: rule.cashEuro * 100, firstYear: rule.firstYear }

/** Tills the program knows of. */
export const tillStates = { tse: 'Kasse mit TSE', till: 'Kasse, TSE nicht bekannt', none: 'keine Kasse bekannt' } as const

export interface TurnoverYear {
  year: number
  /** Gesamtumsatz, § 19 Abs. 2 UStG. */
  turnover: Cents
  /** Turnover paid in cash. */
  cash: Cents
}
export interface TillDuty {
  /** Year whose figures brought the duty. */
  cause: TurnoverYear
  from: IsoDate
  /** Last day, once two years in a row stayed below the limits (§ 146b Abs. 2 AO). */
  until: IsoDate | null
  /** The day it ends when the running year stays below them as well. */
  mayEnd: IsoDate | null
}

/** More than 100,000 euros in total and not less than 12,000 euros in cash (§ 146b Abs. 1 AO). */
export const overTillLimits = (y: TurnoverYear): boolean => y.turnover > tillDutyLimits.turnover && y.cash >= tillDutyLimits.cash

/**
 * The last duty that follows from the years, oldest first. `running` is a year that is not over: it can bring the duty, but not end it.
 * Years before 2028 do not count towards the end: Abs. 2 applies to periods after 31 December 2027 (Art. 101a Abs. 2 EGAO).
 */
export function tillDuty(years: TurnoverYear[], running: number): TillDuty | null {
  let duty = null as TillDuty | null
  let below = 0
  for (const y of years) {
    if (y.year < rule.firstYear) continue
    if (overTillLimits(y)) {
      below = 0
      if (!duty || duty.until) duty = { cause: y, from: y.year === rule.firstYear ? (rule.firstYearFrom as IsoDate) : makeDate(y.year + 1, rule.laterFromMonth, 1), until: null, mayEnd: null }
    } else if (y.year < running && y.year >= rule.endsCountFrom && duty && !duty.until && ++below === rule.endsAfterYears) duty = { ...duty, until: makeDate(y.year, 12, 31) }
  }
  return duty && { ...duty, mayEnd: !duty.until && below === rule.endsAfterYears - 1 ? makeDate(running, 12, 31) : null }
}
