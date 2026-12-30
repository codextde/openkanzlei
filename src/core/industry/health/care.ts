import { round } from '../../money.ts'

export const careTypes = { ambulant: 'Ambulante Pflege', teil: 'Tages- und Nachtpflege', voll: 'Vollstationäre Pflege', kurz: 'Kurzzeitpflege' } as const
export type CareType = keyof typeof careTypes
export const careTypeIds = Object.keys(careTypes) as CareType[]
export const grades = [1, 2, 3, 4, 5] as const

export interface CareMonth {
  month: string
  places: number
  /** Occupied days per care grade 1 to 5. */
  days: number[]
}

/** Occupied days against places times days of the period, in percent. */
export function occupancy(months: CareMonth[], daysIn: (month: string) => number): { occupied: number; possible: number; rate: number | null; perGrade: number[]; averageGrade: number | null } {
  const perGrade = grades.map((_, i) => months.reduce((n, m) => n + (m.days[i] ?? 0), 0))
  const occupied = perGrade.reduce((a, b) => a + b, 0)
  const possible = months.reduce((n, m) => n + m.places * daysIn(m.month), 0)
  return {
    occupied, possible, perGrade,
    rate: possible ? round((occupied / possible) * 100, 1) : null,
    averageGrade: occupied ? round(perGrade.reduce((n, d, i) => n + d * (i + 1), 0) / occupied, 2) : null,
  }
}

export type PbvDuty = 'full' | 'request' | 'free'
export interface PbvLimits { free: number; request: number; turnover: number }
/** § 9 PBV. Day, night and short-term care are nursing homes (§ 1 Abs. 2 Nr. 2), so the higher turnover counts for them too. */
export const pbvLimits = (care: CareType, rate: (key: string) => number): PbvLimits =>
  care === 'ambulant' ? { free: rate('pbvStaff'), request: rate('pbvStaffRequest'), turnover: rate('pbvServiceTurnover') }
  : care === 'voll' ? { free: rate('pbvHomePlaces'), request: rate('pbvHomePlacesRequest'), turnover: rate('pbvHomeTurnover') }
  : { free: rate('pbvDayPlaces'), request: rate('pbvDayPlacesRequest'), turnover: rate('pbvHomeTurnover') }
/** § 9 PBV: small homes and services keep simple records only, medium ones on request. The turnover limit counts only for the exemption by law. null: the turnover decides and nobody knows it. */
export function pbvDuty(size: number, turnover: number | null, limits: PbvLimits): PbvDuty | null {
  if (size <= limits.free && turnover === null) return null
  if (size <= limits.free && turnover! <= limits.turnover) return 'free'
  return size > limits.free && size <= limits.request ? 'request' : 'full'
}
