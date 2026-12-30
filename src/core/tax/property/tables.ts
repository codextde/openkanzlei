import raw from '../../../data/steuer/grundsteuer.json'
import { formatEuro } from '../../money.ts'
import type { State } from '../est.ts'
import { isHousing, type Kind } from './types.ts'

export const T = raw
/** Values follow the last general valuation (§ 221 BewG); the next one is 1 January 2029. */
export const KEY_YEAR = 2022
export const FIRST_YEAR = 2025

const inYear = <R extends { from: number; to: number | null }>(rows: R[], year: number): R | undefined => rows.find((r) => year >= r.from && (r.to === null || year <= r.to))

/** Steuermesszahl in 1/100 per mille (§ 15 Abs. 1 GrStG or state law). */
export function federalRate(state: State, kind: Kind, year: number): { rate: number; source: string } {
  if (kind === 'farm') return { rate: T.farmRate.value, source: '§ 14 GrStG' }
  const row = inYear(T.rates.filter((r) => r.states.includes(state)), year)
  if (!row) throw new RangeError(`No rate for ${state} ${year}`)
  return { rate: kind === 'vacant' ? row.vacant : isHousing(kind) ? row.housing : row.other, source: row.source }
}
export const usefulRate = (state: State, year: number): number => (state === 'HH' ? inYear(T.area.useful.HH, year)?.value : undefined) ?? T.area.useful.other
/** The rate of Hamburg is set by the state, so it is known here. */
export const hamburgRate = (letter: 'A' | 'B' | 'C', year: number): number | null => inYear(T.hamburg, year)?.[letter] ?? null

type Rents = Record<'single' | 'double' | 'rental', number[][]>
export const rents = (state: State): Rents => (T.rents as Record<State, Rents>)[state]
/** Column of Anlage 39 */
export const yearClass = (year: number): number => [1948, 1978, 1990, 2000].filter((limit) => year > limit).length
export const sizeClass = (area: number): number => (area < 60 ? 0 : area < 100 ? 1 : 2)
/** Anlage 36, in 1/100 */
export const landSizeFactor = (area: number): number => T.landSize.filter(([from]) => area >= from!).at(-1)![1]!
export const buildingType = (key: string) => T.buildings.find((b) => b.key === key)
export const animals = T.animals
export const forests = T.forest
export const farmUses = T.farm

/** Anlage 37 follows the usual annuity formula, rate in 1/10 percent; result in 1/100. */
export function multiplier(years: number, rate: number): number {
  const q = 1 + rate / 1000
  return Math.round(((q ** years - 1) / (q ** years * (q - 1))) * 100 + 1e-9)
}
/** Anlage 41, result in 1/10000 */
export const discount = (years: number, rate: number): number => Math.round((1 / (1 + rate / 1000) ** years) * 10_000 + 1e-9)

const plain = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 4 })
export const number = (value: number): string => plain.format(value)
const fixed = (digits: number) => new Intl.NumberFormat('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits })
export const decimals = (value: number, digits: number): string => fixed(digits).format(value)
export const euro = formatEuro
export const metres = (area: number): string => `${number(area)} m²`
export const permille = (rate: number): string => `${number(rate / 100)} ‰`
