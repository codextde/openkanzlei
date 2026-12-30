import { addDays, type IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'
import { percentOf } from '../money.ts'
import type { MonthAbsence } from './gaps.ts'
import { absenceRules } from './kinds.ts'
import type { EmployeeRecord } from './record.ts'
import type { SvLineYear } from './slip.ts'
import type { ByBranch, SvBranch, SvParams } from './sv.ts'

/** Days off under the Infektionsschutzgesetz: the employer pays the net pay for the authority and gets it back (§ 56 Abs. 5 IfSG). */
export interface Compensation {
  /** Lost gross pay: what contributions are due on (§ 57 Abs. 1 Satz 2 IfSG). */
  gross: Cents
  /** Levies are due for a quarantine, not for a ban on work (§ 57 Abs. 2 Satz 1 IfSG). */
  levies: boolean
}
/** After six weeks the authority pays itself, and the insurance here ends. */
export const byAuthority = (a: Pick<MonthAbsence, 'start'>): IsoDate => addDays(a.start, 42)
export const isCompensated = (a: MonthAbsence, day: IsoDate): boolean => absenceRules[a.kind] === 'state' && a.start <= day && a.end >= day && day < byAuthority(a)

const banned = (absences: MonthAbsence[]) => absences.filter((a) => a.kind === 'workBan')
/** During a ban on work only the pension insurance goes on (§ 57 Abs. 1 IfSG). */
export const duringBan = (e: EmployeeRecord, absences: MonthAbsence[], day: IsoDate): EmployeeRecord =>
  e.personGroup && banned(absences).some((a) => a.start <= day && a.end >= day) ? { ...e, contributionGroup: `0${e.contributionGroup[1]}00` } : e
/** Days on which that begins and ends; after six weeks the insurance has ended by itself. */
export const banChanges = (absences: MonthAbsence[]): IsoDate[] => banned(absences).flatMap((a) => [a.start, ...(a.end < byAuthority(a) ? [addDays(a.end, 1)] : [])])

interface Rates {
  group: string
  year: number
  params: SvParams
  /** Supplement of the insurer, surcharge of a member without children, and the levies due for this person. */
  supplement: number
  childless: boolean
  levies: false | { u1?: number; u2?: number; insolvenzgeldumlage: boolean }
}
/** Contributions the employer bears alone for the state, as for pay, without the discounts for children (§ 57 IfSG, § 59a SGB XI). */
export function stateLines(base: ByBranch, { group, year, params: p, supplement, childless, levies }: Rates): SvLineYear[] {
  const [kv, rv, alv, pv] = group as unknown as string[]
  const line = (branch: SvBranch, gruppe: string, basis: Cents, amount: Cents): SvLineYear[] => (amount ? [{ year, branch, gruppe, basis, basisArbeitnehmer: 0, arbeitnehmer: 0, arbeitgeber: amount, gesamt: amount, alone: true, borne: true }] : [])
  const both = (basis: Cents, rate: number) => 2 * percentOf(basis, rate / 2)
  const half = (basis: Cents, rate: number) => percentOf(basis, rate / 2)
  const pension = base.rvAlv
  const unemployment = base.alv ?? base.rvAlv
  return [
    ...(kv === '1' || kv === '3' ? [...line('kv', `${kv}000`, base.kv, both(base.kv, kv === '3' ? p.kvErmaessigt : p.kvAllgemein)), ...line('kvZusatz', 'ZBP', base.kv, both(base.kv, supplement))] : []),
    ...(kv === '5' ? line('kv', '1000', base.kv, half(base.kv, p.kvAllgemein)) : []),
    ...(kv === '6' ? line('kv', '6000', base.kv, percentOf(base.kv, p.minijob.kv)) : []),
    ...(rv === '1' ? line('rv', '0100', pension, both(pension, p.rv)) : rv === '3' ? line('rv', '0300', pension, half(pension, p.rv)) : rv === '5' ? line('rv', '0500', pension, percentOf(pension, p.minijob.rv)) : []),
    ...(alv === '1' ? line('alv', '0010', unemployment, both(unemployment, p.alv)) : alv === '2' ? line('alv', '0020', unemployment, half(unemployment, p.alv)) : []),
    ...(pv === '1' && kv !== '9' && kv !== '4' ? line('pv', '0001', base.pv, both(base.pv, p.pv) + (childless ? percentOf(base.pv, p.pvKinderlos) : 0)) : []),
    ...(levies && levies.u1 ? line('u1', 'U1', pension, percentOf(pension, levies.u1)) : []),
    ...(levies && levies.u2 ? line('u2', 'U2', pension, percentOf(pension, levies.u2)) : []),
    ...(levies && levies.insolvenzgeldumlage ? line('insolvenzgeld', '0050', pension, percentOf(pension, p.insolvenzgeldumlage)) : []),
  ]
}
