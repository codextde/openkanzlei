import type { z } from 'zod'
import { addDays, addMonths, endOfMonth, type IsoDate } from '../dates.ts'
import type { zPartialRetirement } from './record.ts'

export type PartialRetirement = z.output<typeof zPartialRetirement>

export const retirementModels = { block: 'Blockmodell: erst arbeiten, dann frei', continuous: 'Gleichmäßig halbe Arbeitszeit' } as const
export type RetirementPhase = 'work' | 'leave' | 'continuous'
export const retirementPhases: Record<RetirementPhase, string> = { work: 'Arbeitsphase', leave: 'Freistellungsphase', continuous: 'Altersteilzeit' }

/** The usual agreement: three years, half of them free, the top-up the law asks for (§ 3 Abs. 1 Nr. 1 AltTZG). */
export const newPartialRetirement = (start: string, leave: string, end: string, hours: number): PartialRetirement => ({ model: 'block', start, leave, end, hours, topUp: 20, net: null, pension: 80, all: false, moreCredit: 0, further: false, carried: null, security: null, shown: null })

/** First day after the month in which the Regelaltersgrenze is reached (§§ 35, 235 SGB VI). */
export function pensionStart(birthDate: IsoDate): IsoDate {
  const year = Number(birthDate.slice(0, 4))
  const months = year <= 1946 ? 780 : year <= 1958 ? 780 + year - 1946 : year <= 1963 ? 792 + 2 * (year - 1958) : 804
  // An age is completed on the day before the birthday (§ 187 Abs. 2 BGB).
  return addDays(endOfMonth(addDays(addMonths(birthDate, months), -1)), 1)
}
