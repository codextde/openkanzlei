import insurers from '../../data/lohn/kassen.json' with { type: 'json' }
import data from '../../data/lohn/params.json' with { type: 'json' }
import type { SvYear } from './sv.ts'

export type YearParams = (typeof data.jahre)['2026'] & { pap: { status: string }; sv: { pv: { status?: string; hinweis?: string } }; grenzen: { hinweis?: string } }
export const payrollYears = Object.keys(data.jahre).map(Number) as SvYear[]
export const hasRates = (month: string): boolean => (payrollYears as number[]).includes(Number(month.slice(0, 4)))

/** Rates and limits of a year; amounts in cents, rates in percent. */
export function yearParams(year: number): YearParams {
  const found = data.jahre[String(year) as keyof typeof data.jahre]
  if (!found) throw new RangeError(`Für ${year} liegen noch keine Lohnsteuer- und Beitragswerte vor.`)
  return found as unknown as YearParams
}

export const churchTax = (state: string): { satz: number; pauschal: number } => data.kirchensteuer.laender[state as keyof typeof data.kirchensteuer.laender] ?? { satz: 9, pauschal: 7 }

export const MINIJOB_CENTER = '98000006'
export interface InsurerRates {
  id: string
  name: string
  /** Zusatzbeitragssatz, full rate in percent. */
  supplement: number
  /** All U1 rates of the insurer: contribution and refund in percent, the general one first. */
  u1: { satz: number; erstattung: number }[]
  u2: number
}
interface Dated {
  ab: string
}
type Insurer = { betriebsnummer: string; name: string; annahmestelle?: string; zusatzbeitrag: Record<string, (Dated & { satz: number })[]>; umlagen: Record<string, (Dated & { u1: { satz: number; erstattung: number }[]; u2: number })[]> }
const byNumber = new Map((insurers.kassen as unknown as Insurer[]).map((k) => [k.betriebsnummer, k]))
export const insurerList = (insurers.kassen as unknown as Insurer[]).map((k) => ({ id: k.betriebsnummer, name: k.name }))

/** Rates of a health insurer on a day, or null when the number is unknown. */
export function insurerRates(id: string | null, date: string): InsurerRates | null {
  const found = id ? byNumber.get(id) : undefined
  if (!found) return null
  const at = <T extends Dated>(years: Record<string, T[]>): T | undefined => (years[date.slice(0, 4)] ?? []).filter((r) => r.ab <= date).at(-1)
  const levies = at(found.umlagen)
  return { id: found.betriebsnummer, name: id === MINIJOB_CENTER ? 'Minijob-Zentrale' : found.name, supplement: at(found.zusatzbeitrag)?.satz ?? 0, u1: levies?.u1 ?? [], u2: levies?.u2 ?? 0 }
}
/** Where files for an insurer go (Annahmestelle). */
export const receivingOffice = (id: string): string => byNumber.get(id)?.annahmestelle ?? id
export const insurerName = (id: string | null): string => (id === MINIJOB_CENTER ? 'Minijob-Zentrale' : ((id && byNumber.get(id)?.name) ?? (id ? `Krankenkasse ${id}` : 'Ohne Krankenkasse')))
