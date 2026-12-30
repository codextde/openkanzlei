import base from '../../../data/steuer/erbschaft.json'
import land from '../../../data/steuer/erbschaft-bewertung.json'
import { type CapitalValue, ageAt, beforeTables, capitalValue, type Reserved, termMultiplier } from '../../advisory/capital.ts'
import { type IsoDate, year } from '../../dates.ts'
import { type Cents, round } from '../../money.ts'

/** Older cases follow other rules (JStG 2022) and are refused. */
export const firstDate: IsoDate = base.from

/** One line of a calculation that is shown and printed as it was made. */
export interface Step {
  label: string
  law?: string
  amount?: Cents
  /** Shown instead of an amount: a factor, a number of years. */
  text?: string
  strong?: boolean
}

/** Whole euros, always in favour of the taxpayer: values down, deductions up (R E 10.1 ErbStH, H B 177). */
export const down = (cents: number): Cents => Math.floor(round(cents, 4) / 100 + 1e-9) * 100
export const up = (cents: number): Cents => (Math.ceil(round(cents, 4) / 100 - 1e-9) || 0) * 100
export const positive = (n: number): number => Math.max(0, n)
export const german = (n: number, digits = 0, most = Math.max(digits, 4)): string => n.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: most })

interface Known {
  value: [number, number]
  /** The year the figure belongs to when the right one is not published yet. */
  from: number | null
}
function byYear(years: Record<string, number[]>, date: IsoDate): Known {
  const wanted = year(date)
  const known = Object.keys(years).map(Number).sort((a, b) => a - b)
  const at = known.findLast((y) => y <= wanted) ?? known[0]!
  return { value: years[String(at)] as [number, number], from: at === wanted ? null : at }
}
/** § 190 Abs. 4 BewG: [homes, other buildings], 2010 = 100. */
export const priceIndex = (date: IsoDate): Known => byYear(land.priceIndex.years, date)
/** § 187 Abs. 3 BewG: [October before the valuation date, October 2001]. */
export const consumerIndex = (date: IsoDate): Known => byYear(land.consumerIndex.years, date)

/** § 10 Abs. 5 Nr. 3 ErbStG, one lump sum for each estate. */
export const estateCostsLumpSum = (date: IsoDate): Cents => (base.estateCosts.findLast(([from]) => (from as string) <= date)![1] as number) * 100

/** Capital value of a right (§§ 13 to 16 BewG); deaths and gifts of 2024 and 2025 use the life tables of their year. */
export function rightValue(r: Reserved, date: IsoDate, assetValue?: Cents): CapitalValue {
  const table = base.life.findLast((t) => t.from <= date)
  if (!beforeTables(date) || !table || !r.birthDate || r.until === 'forever') return capitalValue(r, date, assetValue)
  const { yearly, capped } = capitalValue({ yearly: r.yearly, until: 'forever' }, date, assetValue)
  const factorOf = (birth: IsoDate, sex: 'm' | 'f') => table[sex][Math.min(100, Math.max(0, ageAt(birth, date)))]!
  const life = Math.max(factorOf(r.birthDate, r.sex ?? 'f'), r.secondBirthDate ? factorOf(r.secondBirthDate, r.secondSex ?? 'm') : 0)
  const term = r.until === 'years' ? termMultiplier(r.years ?? 0) : Infinity
  const factor = Math.min(life, term)
  return { yearly, capped, factor, source: term < life ? 'Anlage 9a zu § 13 BewG' : table.source, value: round(yearly * factor) }
}
/** No official table is kept for this date. */
export const noLifeTable = (date: IsoDate): boolean => date < base.life[0]!.from

/** Anlage 21 BewG: present value of 1 a year; two decimals until 2024, four from 2025 (§ 265 Abs. 16 BewG). */
export function multiplier(rate: number, years: number | null, date: IsoDate): number {
  const digits = year(date) < 2025 ? 2 : 4
  const i = rate / 100
  if (years === null) return round(1 / i, digits)
  if (years < 1) return 0
  const q = (1 + i) ** years
  return round((q - 1) / (q * i), digits)
}
/** Anlage 26 BewG; a right without end has 0. */
export const discount = (rate: number, years: number | null): number => (years === null ? 0 : round((1 + rate / 100) ** -years, 4))
