import data from '../../data/beratung/bewg.json'
import { type IsoDate, month, day, year } from '../dates.ts'
import { type Cents, round } from '../money.ts'

export type Sex = 'm' | 'f'
/** Completed years on a day. */
export const ageAt = (birth: IsoDate, on: IsoDate): number => year(on) - year(birth) - (month(on) * 100 + day(on) < month(birth) * 100 + day(birth) ? 1 : 0)

const tableFor = (date: IsoDate) => data.life.findLast((t) => t.from <= date) ?? data.life[0]!
/** true when the settlement date lies before the oldest table kept here. */
export const beforeTables = (date: IsoDate): boolean => date < data.life[0]!.from

/** § 14 Abs. 1 BewG: multiplier for a payment for life. */
export function lifeMultiplier(age: number, sex: Sex, date: IsoDate): { factor: number; source: string } {
  const t = tableFor(date)
  return { factor: t[sex][Math.min(100, Math.max(0, age))]!, source: t.source }
}
export const lifeExpectancy = (age: number, sex: Sex, date: IsoDate): number => tableFor(date)[sex === 'm' ? 'lifeM' : 'lifeF'][Math.min(100, Math.max(0, age))]!

/** § 13 Abs. 1 BewG with Anlage 9a. */
export const termMultiplier = (years: number): number => (years <= 0 ? 0 : years > data.fixedTerm.length ? data.fixedTermMax : data.fixedTerm[Math.floor(years) - 1]!)

export interface Reserved {
  /** Value of the yearly benefit. */
  yearly: Cents
  until: 'life' | 'years' | 'forever'
  years?: number
  birthDate?: IsoDate
  sex?: Sex
  /** Second entitled person, the right ends with the last death (§ 14 Abs. 3 BewG). */
  secondBirthDate?: IsoDate
  secondSex?: Sex
}
export interface CapitalValue {
  yearly: Cents
  /** The yearly value was cut to a 18.6th of the asset (§ 16 BewG). */
  capped: boolean
  factor: number
  source: string
  value: Cents
}
/** Capital value of a usufruct, a right of residence or an annuity; `assetValue` for the ceiling of § 16 BewG. */
export function capitalValue(r: Reserved, date: IsoDate, assetValue?: Cents): CapitalValue {
  const limit = assetValue === undefined ? Infinity : round(assetValue / data.annualValueDivisor)
  const yearly = Math.min(r.yearly, limit)
  let factor = data.perpetual
  let source = '§ 13 Abs. 2 BewG'
  const life = () => {
    const first = lifeMultiplier(ageAt(r.birthDate!, date), r.sex ?? 'f', date)
    const second = r.secondBirthDate ? lifeMultiplier(ageAt(r.secondBirthDate, date), r.secondSex ?? 'm', date) : null
    return second && second.factor > first.factor ? second : first
  }
  if (r.until === 'years') {
    factor = termMultiplier(r.years ?? 0)
    source = data.fixedTermSource
    if (r.birthDate && life().factor < factor) ({ factor, source } = life())
  } else if (r.until === 'life' && r.birthDate) ({ factor, source } = life())
  return { yearly, capped: r.yearly > limit, factor, source, value: round(yearly * factor) }
}
