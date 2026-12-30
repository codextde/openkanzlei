import { addMonths, endOfMonth, type IsoDate } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { creditState, type CreditStep, creditSteps, provision, type Provision, retirementPhase } from '../../../core/payroll/partialRetirement.ts'
import { needsSecurity } from '../../../core/payroll/partialRetirementChecks.ts'
import type { PartialRetirement, RetirementPhase } from '../../../core/payroll/partialRetirementKinds.ts'
import type { EmployeeRecord } from '../../../core/payroll/record.ts'
import type { RetirementPay, Slip } from '../../../core/payroll/slip.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { Case, shared } from './compute.ts'
import { effective } from './effective.ts'
import { lastLocked, nameOf } from './run.ts'
import { addMovement, changeEmployee, employee, employees, removeMovement } from './service.ts'

export interface RetirementCase {
  id: number
  number: number
  name: string
  agreement: PartialRetirement
  phase: RetirementPhase | null
  steps: CreditStep[]
  /** Credit at the end of the month and the employer's share of the contributions on it. */
  credit: Cents
  share: Cents
  /** Up to these amounts a credit paid out early is subject to contributions. */
  room: { health: Cents; unemployment: Cents; pension: Cents }
  provision: Provision
  /** Pay, top-up and employer's contributions of one month, the base of the provision. */
  monthly: Cents
  unsecured: boolean
  proofDue: IsoDate | null
}

/** What one month of the leave phase costs: from the last month without one-time pay. */
function monthlyCost(slips: Slip[]): Cents {
  const s = slips.filter((x) => x.partialRetirement && !x.sv.once.total && !x.partialRetirement.paidOut).at(-1) ?? slips.at(-1)
  const p = s?.partialRetirement
  return s && p ? p.half + p.topUp + p.taxed + s.sv.employer : 0
}

/** Everybody in partial retirement in the year of a month, with the credit of the locked months up to it. */
export function retirementCases(db: Db, client: Client, month: string, employeeId: number | null = null): RetirementCase[] {
  const last = endOfMonth(`${month}-01`)
  const people = employees(db, client.id, { who: 'active', date: last }).filter((e) => (employeeId === null || e.id === employeeId) && e.partialRetirement && e.partialRetirement.start <= last && e.partialRetirement.end >= `${month.slice(0, 4)}-01-01`)
  if (!people.length) return []
  const slips = effective(db, client.id, people.map((e) => e.partialRetirement!.start.slice(0, 7)).sort()[0]!, month, employeeId)
  return people.map((e) => {
    const p = e.partialRetirement!
    const own = [...(slips.get(e.id) ?? [])].sort(([a], [b]) => a.localeCompare(b)).filter(([, s]) => s.partialRetirement)
    const list = own.map(([m, s]) => ({ month: m, pay: s.partialRetirement! }))
    const steps = p.model === 'block' ? creditSteps(list, p) : []
    const { credit: _, ...room } = creditState(list, p.carried)
    const monthly = monthlyCost(own.map(([, s]) => s))
    const credit = steps.at(-1)?.balance ?? p.carried?.credit ?? 0
    return {
      id: e.id, number: e.number, name: nameOf(e), agreement: p, phase: retirementPhase(e, month), steps, credit, share: steps.at(-1)?.share ?? 0, room, monthly,
      provision: provision(e.end && e.end < p.end ? { ...p, end: e.end } : p, monthly, last),
      unsecured: needsSecurity(p) && credit > 0 && !p.security, proofDue: needsSecurity(p) && credit > 0 && p.security ? (p.shown ? addMonths(p.shown, 6) : p.start) : null,
    }
  })
}

export interface EarlyEnd {
  employeeId: number
  /** Last day of the employment; the credit is paid out with this month. */
  end: IsoDate
  reason: NonNullable<EmployeeRecord['endReason']>
  /** Missing: the whole credit. */
  amount: Cents | null
}
/** Störfall: the employment ends before the leave phase is over, and what was worked in advance is paid out. */
export function earlyEnd(db: Db, client: Client, i: Pick<EarlyEnd, 'employeeId' | 'end'>): { month: string; credit: Cents; room: RetirementPay['room'] } {
  const month = i.end.slice(0, 7)
  const e = employee(db, client.id, i.employeeId, i.end)
  const p = e.partialRetirement
  if (p?.model !== 'block' || !retirementPhase(e, month)) throw new AppError('An diesem Tag läuft keine Altersteilzeit im Blockmodell.', 'end')
  if (i.end >= p.end) throw new AppError('Die Altersteilzeit endet an diesem Tag wie vereinbart.', 'end')
  const last = lastLocked(db, client.id)
  if (last && month <= last) throw new AppError('Dieser Monat ist schon festgeschrieben. Bitte den Monat der nächsten Abrechnung wählen.', 'end')
  const person = new Case(shared(db, client), e)
  person.history.push({ id: 0, employeeId: e.id, validFrom: `${month}-01`, patch: { end: i.end }, note: null, createdAt: '', createdBy: null })
  const list: { month: string; pay: RetirementPay }[] = []
  for (let m = p.start.slice(0, 7); m <= month; m = addMonths(`${m}-01`, 1).slice(0, 7)) {
    const pay = (person.known.get(m)?.slip ?? (m > (last ?? '') ? person.slip(m) : null))?.partialRetirement
    if (pay) list.push({ month: m, pay: m === month ? { ...pay, paidOut: 0 } : pay })
  }
  const { credit: _, ...room } = creditState(list, p.carried)
  return { month, credit: creditSteps(list, p).at(-1)?.balance ?? p.carried?.credit ?? 0, room }
}
export function endEarly(db: Db, client: Client, i: EarlyEnd, userId: number | null): { month: string; amount: Cents } {
  const { month, credit } = earlyEnd(db, client, i)
  const amount = i.amount ?? credit
  if (amount <= 0) throw new AppError('Es ist kein Wertguthaben da.', 'amount')
  db.tx(() => {
    changeEmployee(db, client.id, i.employeeId, { end: i.end, endReason: i.reason }, { validFrom: `${month}-01`, note: 'Altersteilzeit vorzeitig beendet', userId })
    // Another day of the end takes the payout along, as long as it is not paid.
    const waiting = db.all<{ id: number }>("SELECT id FROM payMovements WHERE clientId = ? AND employeeId = ? AND ref LIKE 'retirement:%' AND month > ?", [client.id, i.employeeId, lastLocked(db, client.id) ?? ''])
    for (const { id } of waiting) removeMovement(db, client.id, { id })
    addMovement(db, client.id, { employeeId: i.employeeId, month, nr: '6052', amount, ref: `retirement:${i.employeeId}:${month}`, userId })
  })
  return { month, amount }
}
