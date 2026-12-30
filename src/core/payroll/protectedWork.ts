import { type Cents, formatEuro, percentOf, round } from '../money.ts'
import type { MonthDays } from './month.ts'
import { yearParams } from './params.ts'
import type { EmployeeRecord } from './record.ts'
import type { SvLineYear } from './slip.ts'
import type { ByBranch, SvInput, SvParams } from './sv.ts'

/**
 * People with disabilities in a recognised workshop (person group 107), in facilities that prepare for work (111), and in an
 * Inklusionsbetrieb after a workshop (127). Least bases: § 162 Nr. 2, 2a and 3 SGB VI, § 235 SGB V, § 57 SGB XI, § 345 Nr. 1 SGB III.
 * Who bears the contributions: § 168 Abs. 1 Nr. 2, 2a, 3 and Abs. 2 SGB VI, § 251 Abs. 2 SGB V, § 59 SGB XI, § 347 Nr. 1 SGB III.
 */
export const isProtected = (e: Pick<EmployeeRecord, 'personGroup'>): boolean => ['107', '111', '127'].includes(e.personGroup)

/** Days the least base counts for: not those somebody stayed away without an excuse. */
const daysOf = (d: Pick<MonthDays, 'svDays' | 'states'>): number => Math.max(0, d.svDays - (d.states.unexcused?.calendar ?? 0))
const least = (year: number, percent: number, days: number): Cents => round((yearParams(year).grenzen.bezugsgroesseMonat * percent * days) / 3000)

/** Input of the general rules: up to 20 percent of the Bezugsgröße the institution bears everything, as for trainees with little pay. */
export function protectedInput(e: EmployeeRecord, d: MonthDays, x: { params: SvParams; year: number; regular: Cents; once: ByBranch }): Partial<SvInput> {
  if (e.personGroup === '127') return { personengruppe: '101' }
  const limit = least(x.year, 20, daysOf(d))
  const alone = e.personGroup === '111' || x.regular <= limit
  // One-time pay fills the least base first; what lies above it is shared.
  const above = (n: Cents) => (e.personGroup === '111' ? 0 : alone ? Math.max(0, x.regular + n - limit) : n)
  return {
    personengruppe: '121', laufend: alone ? limit : x.regular, uebergangsbereich: false,
    params: { ...x.params, geringverdiener: least(x.year, 20, d.svDays ? (daysOf(d) * 30) / d.svDays : 0) },
    einmal: { kv: above(x.once.kv), pv: above(x.once.pv), rvAlv: above(x.once.rvAlv) },
  }
}

/** One-time pay of the new year in the December it belongs to: what it adds to the bases that month had already. */
export function protectedDecember(group: string, year: number, { pay, regular, days }: { pay: Cents; regular: Cents; days: number }, once: ByBranch, average: number): Partial<SvInput> {
  const [limit, floor] = [least(year, 20, days), least(year, 80, days)]
  const above = (n: Cents, base: Cents) => (group === '111' ? 0 : Math.max(0, pay + n - Math.max(pay, base)))
  const alone = group !== '127' && regular <= limit
  const health = (n: Cents) => above(n, alone ? limit : 0)
  return { einmal: { kv: health(once.kv), pv: health(once.pv), rvAlv: above(once.rvAlv, floor), alv: health(once.alv ?? once.rvAlv) }, ...(alone ? { zusatzbeitrag: average } : {}) }
}

/** The lines of a month with the least base of the pension insurance and what only the institution bears. */
export function protectedLines(e: EmployeeRecord, d: MonthDays, lines: SvLineYear[], x: { params: SvParams; year: number; regular: Cents; once: Cents; childless: boolean; rates: Pick<SvInput, 'u1' | 'u2'> }): { lines: SvLineYear[]; how: string[] } {
  const { params: p, year } = x
  const days = daysOf(d)
  const limit = least(year, 20, days)
  const small = e.personGroup === '111' || (e.personGroup === '107' && x.regular <= limit)
  const pay = e.personGroup === '111' ? 0 : x.regular + x.once
  const base = e.personGroup === '111' ? limit : Math.max(pay, least(year, 80, days))
  const shared = small ? Math.max(0, pay - limit) : pay
  const double = (basis: Cents, rate: number) => 2 * percentOf(basis, rate / 2)
  const line = (branch: SvLineYear['branch'], gruppe: string, basis: Cents, own: Cents, amount: Cents): SvLineYear => ({ year, branch, gruppe, basis, basisArbeitnehmer: own ? basis : 0, arbeitnehmer: own, arbeitgeber: amount - own, gesamt: amount, ...(own ? {} : { alone: true as const }) })
  const pension = (): SvLineYear[] => {
    // A pension insurer that pays for the measure itself gets no contributions, but the report (§ 176 Abs. 3 SGB VI).
    if (e.workshop?.pensionCarrier) return [line('rv', '0100', base, 0, 0)]
    return [...(shared ? [line('rv', '0100', shared, percentOf(shared, p.rv / 2), double(shared, p.rv))] : []), ...(base > shared ? [line('rv', '0100', base - shared, 0, double(base - shared, p.rv))] : [])]
  }
  const result = lines.flatMap((l): SvLineYear[] => {
    if (l.branch === 'rv') return pension()
    if (l.branch === 'insolvenzgeld') {
      const levy = percentOf(pay, p.insolvenzgeldumlage)
      return pay ? [{ ...l, basis: pay, basisArbeitnehmer: pay, arbeitnehmer: 0, arbeitgeber: levy, gesamt: levy }] : []
    }
    // The levies follow the pension insurance, which knows no lower base in the Übergangsbereich (§ 7 Abs. 2 AAG).
    if (e.personGroup === '127' && (l.branch === 'u1' || l.branch === 'u2')) {
      const levy = percentOf(x.regular, x.rates[l.branch] ?? 0)
      return [{ ...l, basis: x.regular, basisArbeitnehmer: x.regular, arbeitgeber: levy, gesamt: levy }]
    }
    if (l.branch === 'alv' && e.personGroup === '111' && e.workshop?.training) {
      const one = least(year, 1, days)
      return [line('alv', l.gruppe, one, 0, double(one, p.alv))]
    }
    if (l.branch === 'pv' && small && x.childless && !e.workshop?.surcharge) {
      // The member bears the surcharge (§ 59 Abs. 5 SGB XI), unless the institution takes it over.
      const extra = percentOf(limit, p.pvKinderlos)
      return [{ ...l, arbeitnehmer: l.arbeitnehmer + extra, arbeitgeber: l.arbeitgeber - extra }]
    }
    return [l]
  })
  const how = e.personGroup === '111' ? [`Einrichtung: Beiträge aus 20 % der Bezugsgröße, ${formatEuro(limit)}, sie trägt sie allein (§ 162 Nr. 3, § 168 Abs. 1 Nr. 3 SGB VI)`]
    : [`${e.personGroup === '107' ? 'Werkstatt' : 'Inklusionsbetrieb'}: Die Rentenversicherung zählt mindestens 80 % der Bezugsgröße, ${formatEuro(least(year, 80, days))}. Den Teil über dem Entgelt trägt ${e.personGroup === '107' ? 'die Einrichtung' : 'der Betrieb'} allein (§ 162 Nr. ${e.personGroup === '107' ? '2' : '2a'} SGB VI)`]
  if (e.workshop?.pensionCarrier) how.push('Die Rentenversicherung trägt die Maßnahme selbst: Die Beiträge gelten als gezahlt, gemeldet wird das Entgelt trotzdem (§ 176 Abs. 3 SGB VI)')
  return { lines: result, how }
}
