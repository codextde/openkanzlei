import { type Cents, formatEuro, percentOf } from '../money.ts'
import { type PapInput, pap, type PapYear } from './pap2027.ts'
import { yearParams } from './params.ts'

/** Rechnerischer Leistungssatz (§§ 105, 106, 153 SGB III): 60 or 67 percent of the flat-rate net pay. */
export function kugRate(pay: Cents, year: number, taxClass: number, withChild: boolean, factor: number | null = null): Cents {
  const p = yearParams(year)
  const rounded = Math.min(Math.floor((pay + 1000) / 2000) * 2000, p.grenzen.rvAlvMonat)
  const { LSTLZZ, SOLZLZZ } = pap(year as PapYear, { LZZ: 2, STKL: taxClass as PapInput['STKL'], RE4: rounded, KVZ: p.sv.kv.zusatzbeitragDurchschnitt, ...(factor && taxClass === 4 ? { AF: 1 as const, F: factor } : {}) })
  return percentOf(rounded - percentOf(rounded, 20) - LSTLZZ - SOLZLZZ, withChild ? 67 : 60)
}

export interface Kug {
  /** Paid by the employer for the Bundesagentur. */
  amount: Cents
  /** 80 percent of the lost pay: base of the contributions the employer bears alone (§ 232a SGB V, § 163 Abs. 6 SGB VI). */
  fictive: Cents
  /** Leistungssätze for the pay without and with short-time work. */
  high: Cents
  low: Cents
  how: string[]
}
/** Kurzarbeitergeld of a month from the pay without and with short-time work, both without one-time pay. */
export function kug(target: Cents, actual: Cents, year: number, taxClass: number, withChild: boolean, factor: number | null = null): Kug {
  const high = kugRate(target, year, taxClass, withChild, factor)
  const low = kugRate(actual, year, taxClass, withChild, factor)
  const limit = yearParams(year).grenzen.rvAlvMonat
  const lost = Math.max(0, Math.min(target, limit) - Math.min(actual, limit))
  return {
    amount: Math.max(0, high - low),
    fictive: percentOf(lost, 80), high, low,
    how: [`Soll-Entgelt ${formatEuro(target)}: Leistungssatz ${formatEuro(high)}`, `Ist-Entgelt ${formatEuro(actual)}: Leistungssatz ${formatEuro(low)}`, `Leistungssatz ${withChild ? '67 % (mit Kind)' : '60 %'}, der Unterschied ist das Kurzarbeitergeld`],
  }
}
