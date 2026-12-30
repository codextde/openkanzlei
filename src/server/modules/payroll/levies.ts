import { endOfMonth } from '../../../core/dates.ts'
import { type Claim, type ClaimKind, claimsOf, unlevied } from '../../../core/payroll/aag.ts'
import { insurerName, MINIJOB_CENTER } from '../../../core/payroll/params.ts'
import { retirementPhase } from '../../../core/payroll/partialRetirement.ts'
import { creditPhase } from '../../../core/payroll/timeCredit.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { Case, shared } from './compute.ts'
import { effective } from './effective.ts'
import { nameOf } from './run.ts'
import { absences, employees, recordAt } from './service.ts'
import { levyOffice, levyRates, payrollSettings, payTo, settingsAt } from './settings.ts'
import { readStored, zNote } from './stored.ts'

/** Refund claim against the insurer under the AAG. */
export interface LevyClaim extends Claim {
  employeeId: number
  name: string
  insurer: string
  insurerId: string
  month: string
  kind: 'U1' | 'U2'
  reason: string
}
export const claimReasons: Record<ClaimKind, string> = { sick: 'Entgeltfortzahlung bei Krankheit', ban: 'Mutterschutzlohn bei Beschäftigungsverbot', maternity: 'Zuschuss zum Mutterschaftsgeld' }

/** What the user has entered about a claim: by its first day, older ones by the month. */
function notesOf(db: Db, clientId: number) {
  const rows = new Map(db.all<{ employeeId: number; kind: string; month: string; start: string; data: string }>('SELECT employeeId, kind, month, start, data FROM payClaimNotes WHERE clientId = ?', [clientId]).map((r) => [[r.employeeId, r.kind, r.start || r.month].join(' '), r.data]))
  return (employeeId: number, kind: ClaimKind, start: string, month: string) => {
    const data = rows.get([employeeId, kind, start].join(' ')) ?? rows.get([employeeId, kind, month].join(' '))
    return data === undefined ? undefined : readStored(zNote, data)
  }
}

/** Continued pay during sickness (U1) and costs of maternity (U2) of a year, for each illness, ban and protection in every month. */
export function levyClaims(db: Db, client: Client, year: number): LevyClaim[] {
  const settings = payrollSettings(client)
  const slips = effective(db, client.id, `${year}-01`, `${year}-12`)
  const note = notesOf(db, client.id)
  const all = shared(db, client)
  const list: LevyClaim[] = []
  for (const e of employees(db, client.id, { who: 'active', date: `${year}-12-31` })) {
    const own = absences(db, client.id, { employeeId: e.id })
    // Nobody ill, expecting or banned from work: nothing to claim.
    if (!own.some((a) => a.kind === 'sick' || a.kind === 'ban' || a.kind === 'maternity') && ![...(slips.get(e.id)?.values() ?? [])].some((s) => s.lines.some((l) => l.nr === '1083' || l.nr === '6020'))) continue
    const { history } = new Case(all, e)
    for (const [month, slip] of slips.get(e.id) ?? []) {
      const then = settingsAt(settings, month)
      const job = recordAt(history, endOfMonth(`${month}-01`))
      const claims = claimsOf({ slip, job, absences: own, partial: then.partial, note: (kind, start) => note(e.id, kind, start, month) }, (p) => {
        const rates = levyOffice(then, p, month)
        const levied = Boolean(rates && (rates.u1.length || rates.u2))
        // In a full leave paid from a credit nobody is kept from work by an illness (§ 3 EFZG).
        const leave = creditPhase(job, month) === 'leave' || retirementPhase(job, month) === 'leave'
        return { u1: leave || unlevied(job, 'u1') || !levied ? null : levyRates(then, rates), u2: unlevied(job, 'u2') || then.levyFund?.u2 || !levied ? null : rates }
      })
      for (const { period, ...c } of claims) {
        const id = levyOffice(then, period, month)?.id || MINIJOB_CENTER
        list.push({ ...c, employeeId: e.id, name: nameOf(e), insurer: id === MINIJOB_CENTER && payTo(period) === MINIJOB_CENTER ? 'Minijob-Zentrale' : insurerName(id), insurerId: id, month, kind: c.type === 'sick' ? 'U1' : 'U2', reason: claimReasons[c.type] })
      }
    }
  }
  return list.sort((a, b) => b.month.localeCompare(a.month) || a.name.localeCompare(b.name, 'de') || a.from.localeCompare(b.from))
}
