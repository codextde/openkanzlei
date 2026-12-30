import seed from '../../data/lohn/kassen.json' with { type: 'json' }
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
/** BKK-Landesverband Mitte: its insurers refund together, a firm chooses one U1 rate for all of them. */
export const LEVY_POOL = '01029094'
/** How an insurer refunds the employer's contributions, field Erstattung_Beitrag_Tp of the Stammdatendatei: real = percent of the real ones, flat = percent of the pay, capped = of the pay up to the ceiling, least = of the pay, at most the real ones. */
export interface SharesRefund {
  kind: 'real' | 'flat' | 'capped' | 'least'
  percent: number
}
/** A U1 rate: contribution and refund in percent. `shares`: contributions are refunded beside the pay, most insurers do not. `whole`: the pay counts beyond the ceiling as well. */
export interface LevyRate {
  satz: number
  erstattung: number
  shares?: SharesRefund
  whole?: true
}
export interface InsurerRates {
  id: string
  name: string
  /** Zusatzbeitragssatz, full rate in percent. */
  supplement: number
  /** All U1 rates of the insurer: contribution and refund in percent, the general one first. */
  u1: LevyRate[]
  u2: number
  /** Refund for a ban on work: contributions, and whether the pay counts only up to the ceiling. */
  ban?: SharesRefund & { limited?: true }
  /** Insurers that refund together share the chosen rate. */
  pool?: string
  /** Agricultural fund: no rates of its own, and it takes no levies. */
  farm?: true
  /** Its members: the insurer that takes U1 and U2 instead. */
  levies?: string
}
interface Dated {
  ab: string
}
/** An insurer as in the Stammdatendatei; `bis` and `nachfolge`: it was taken over by another one. */
export type Insurer = { betriebsnummer: string; name: string; art?: string; annahmestelle?: string; bis?: string; nachfolge?: string; zusatzbeitrag: Record<string, (Dated & { satz: number })[]>; umlagen: Record<string, (Dated & { pool?: string; u1: LevyRate[]; u2: number; ban?: InsurerRates['ban'] })[]> }
/** Agricultural funds take the average additional rate on pensions (KVLG 1989; field Kv_Lkk_Versorgungsbezug of the Stammdatendatei). */
const isFarmFund = (k: Insurer | undefined): boolean => k?.art === 'LKK'

const seeds = seed.kassen as unknown as Insurer[]
let byNumber = new Map(seeds.map((k) => [k.betriebsnummer, k]))
export let insurerList: { id: string; name: string }[] = []
/** Takes over the insurers of a newer Stammdatendatei; without one those the program came with. The names stay the ones people know. */
export function useInsurers(list: Insurer[] = []): void {
  const names = new Map(seeds.map((k) => [k.betriebsnummer, k.name]))
  byNumber = new Map([...seeds, ...list].map((k) => [k.betriebsnummer, { ...k, name: names.get(k.betriebsnummer) ?? k.name }]))
  insurerList = [...byNumber.values()].filter((k) => !k.bis).map((k) => ({ id: k.betriebsnummer, name: k.name }))
}
useInsurers()

function ratesIn(all: Map<string, Insurer>, id: string | null, date: string): InsurerRates | null {
  const first = id ? all.get(id) : undefined
  const found = first?.bis && date > first.bis ? (all.get(first.nachfolge ?? '') ?? first) : first
  if (!found) return null
  const at = <T extends Dated>(years: Record<string, T[]>): T | undefined => (years[date.slice(0, 4)] ?? []).filter((r) => r.ab <= date).at(-1)
  const levies = at(found.umlagen)
  const supplement = isFarmFund(found) ? (hasRates(date) ? yearParams(Number(date.slice(0, 4))).sv.kv.zusatzbeitragDurchschnitt : 0) : (at(found.zusatzbeitrag)?.satz ?? 0)
  return { id: found.betriebsnummer, name: id === MINIJOB_CENTER ? 'Minijob-Zentrale' : found.name, supplement, u1: levies?.u1 ?? [], u2: levies?.u2 ?? 0, ...(levies?.ban ? { ban: levies.ban } : {}), ...(levies?.pool ? { pool: levies.pool } : {}), ...(isFarmFund(found) ? { farm: true as const } : {}) }
}
/** Rates of a health insurer on a day, or null when the number is unknown. */
export const insurerRates = (id: string | null, date: string): InsurerRates | null => ratesIn(byNumber, id, date)
/** The first month in which a newer list says something else than the one in use; null when it is the same. */
export function firstChange(list: Insurer[]): string | null {
  const next = new Map(list.map((k) => [k.betriebsnummer, k]))
  const facts = (r: InsurerRates | null) => r && JSON.stringify([r.supplement, r.u1.map((u) => [u.satz, u.erstattung]), r.u2])
  const months = payrollYears.flatMap((year) => Array.from({ length: 12 }, (_, m) => `${year}-${String(m + 1).padStart(2, '0')}`))
  return months.find((m) => list.some((k) => byNumber.has(k.betriebsnummer) && facts(insurerRates(k.betriebsnummer, `${m}-01`)) !== facts(ratesIn(next, k.betriebsnummer, `${m}-01`)))) ?? null
}
export interface RateChange {
  id: string
  name: string
  /** First month it holds for; null for the office that takes the files. */
  from: string | null
  label: string
  before: string
  after: string
}
/** What a list says differently from the one in use, for somebody who has to agree to it: each value of an insurer that differs, with the first month of every stretch. */
export function rateChanges(list: Insurer[]): RateChange[] {
  const next = new Map(list.map((k) => [k.betriebsnummer, k]))
  const percent = (n: number) => `${n.toLocaleString('de-DE')} %`
  const values: [string, (r: InsurerRates) => string][] = [['Zusatzbeitrag', (r) => percent(r.supplement)], ['Umlage U1', (r) => r.u1.map((u) => `${percent(u.satz)} für ${percent(u.erstattung)}`).join(', ')], ['Umlage U2', (r) => percent(r.u2)]]
  const months = payrollYears.flatMap((year) => Array.from({ length: 12 }, (_, m) => `${year}-${String(m + 1).padStart(2, '0')}`))
  return list.flatMap(({ betriebsnummer: id, name, annahmestelle }): RateChange[] => {
    const known = byNumber.get(id)
    const who = { id, name: known?.name ?? name }
    const pairs = months.map((from) => ({ from, old: insurerRates(id, `${from}-01`), now: ratesIn(next, id, `${from}-01`)! }))
    return [
      ...(known?.annahmestelle === annahmestelle ? [] : [{ ...who, from: null, label: 'Annahmestelle', before: known?.annahmestelle ?? '', after: annahmestelle ?? '' }]),
      ...values.flatMap(([label, say]) => {
        const said = pairs.map(({ from, old, now }) => ({ ...who, from, label, before: old ? say(old) : '', after: say(now) }))
        return said.filter((x, i) => x.before !== x.after && (x.before !== said[i - 1]?.before || x.after !== said[i - 1]?.after))
      }),
    ]
  })
}
/** The insurer that has taken over another one by a day (Kassenfusion): nobody has to be reported for that. */
export function successorOf(id: string, date: string): string {
  const k = byNumber.get(id)
  return k?.bis && k.nachfolge && date > k.bis ? successorOf(k.nachfolge, date) : id
}
export const farmFund = (id: string | null): boolean => isFarmFund(id ? byNumber.get(id) : undefined)
/** Where files for an insurer go (Annahmestelle). */
export const receivingOffice = (id: string): string => byNumber.get(id)?.annahmestelle ?? id
export const insurerName = (id: string | null): string => (id === MINIJOB_CENTER ? 'Minijob-Zentrale' : ((id && byNumber.get(id)?.name) ?? (id ? `Krankenkasse ${id}` : 'Ohne Krankenkasse')))
