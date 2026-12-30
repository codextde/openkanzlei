import { addDays, addMonths, endOfMonth, formatDate, formatMonth, today } from '../../../core/dates.ts'
import { hasSickPay, illnessStart, paidThrough } from '../../../core/payroll/gaps.ts'
import type { SickCause } from '../../../core/payroll/kinds.ts'
import { type MonthAbsence, sickEnds } from '../../../core/payroll/month.ts'
import { type EmployeeRecord, fullName, weekHours } from '../../../core/payroll/record.ts'
import type { Answers, RequestKindName } from '../../../core/payroll/requestKinds.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { Case, shared } from './compute.ts'
import { type Absence, absences, type Employee, employees } from './service.ts'
import { illnessesBefore, leastDays } from './requestBenefits.ts'
import { payrollSettings } from './settings.ts'

/** Absences that lead to a certificate and have none yet. */
export interface Suggestion {
  employeeId: number
  name: string
  kind: RequestKindName
  start: string
  end: string
  reason: string
  /** What the absence says about the questions already. */
  data?: Answers
}
type Found = Pick<Suggestion, 'kind' | 'start' | 'reason' | 'data'>

/** Whose illness it is decides who pays after the employer (§§ 44, 45 SGB V, § 45 SGB VII, § 20 SGB VI); a donor's pay is refunded in full. */
const benefits: Record<SickCause, RequestKindName | null> = { illness: 'sick', shortTime: 'sick', accident: 'injury', cure: 'rehab', donation: null, settled: 'sick' }

/** Notes in a row need one certificate: for the first day, as soon as the pay ends. */
function sickNote(e: EmployeeRecord, own: MonthAbsence[], a: MonthAbsence): Found | null {
  const cause = a.cause ?? 'illness'
  const kind = benefits[cause]
  const first = illnessStart(e, cause === 'cure' ? own.filter((x) => x.cause === 'cure') : own, a)
  const until = paidThrough(e, a, sickEnds(e, own).get(a.id)!)
  // On the first day of a job nobody has earned the pay yet: only when the insurer asks (Verfahrensbeschreibung EEL 3.5.3).
  if (!kind || a.end <= until || first.start === e.start) return null
  if (kind === 'sick' && (e.contributionGroup[0] === '0' || !hasSickPay(e))) return null
  if (kind === 'rehab' && e.contributionGroup[1] !== '1') return null
  return { kind, start: first.start, reason: `${{ sick: 'Krank', injury: 'Nach einem Arbeitsunfall krank', rehab: 'Kur' }[kind as 'sick']} seit ${formatDate(first.start)}, Entgelt bis ${formatDate(until)}` }
}

/** An earlier illness with the same cause shortens the continued pay (§ 3 Abs. 1 Satz 2 EFZG); only the insurer knows. */
function prior(db: Db, e: Employee, own: Absence[], a: Absence): Found | null {
  if (!['illness', 'cure'].includes(a.cause ?? 'illness')) return null
  const first = illnessStart(e, own, a)
  const { proven, list, days } = illnessesBefore(db, e.id, own, first.start)
  const before = list.findLast((x) => !x.sameRef || x.sameRef !== a.sameRef)
  if (!proven || !before || days < leastDays) return null
  return { kind: 'prior', start: first.start, reason: `Krank seit ${formatDate(first.start)}. Frühere Krankheit vom ${formatDate(before.start)} bis ${formatDate(before.end)}: dieselbe Ursache würde die sechs Wochen verkürzen` }
}

/** Free of being set off against the unemployment benefit (§ 155 Abs. 1 SGB III). */
const free = 165_00
/** The agency goes on with what a certificate about a side income said until the next one comes (Verfahrensbeschreibung BEA, DBNE: BVUNFORT, BVUNFORTU). */
function sideIncomes(db: Db, client: Client, people: Map<number, Employee>, since: string): Suggestion[] {
  const last = new Map(db.all<{ employeeId: number; start: string; data: string; state: string }>("SELECT employeeId, start, data, state FROM payRequests WHERE clientId = ? AND kind = 'sideIncome' AND cancels IS NULL ORDER BY start, id", [client.id]).map((r) => [r.employeeId, r]))
  const all = last.size ? shared(db, client) : null
  return [...last].flatMap(([id, r]): Suggestion[] => {
    const e = people.get(id)
    if (!e || !all || r.state !== 'submitted') return []
    const person = new Case(all, e)
    const [said, before] = [JSON.parse(r.data) as Answers, r.start.slice(0, 7)]
    const of = (month: string) => ({ pay: person.known.get(month)?.slip.net ?? 0, hours: weekHours(person.record(month)) })
    const month = [...person.known.keys()].sort().find((m) => {
      if (m <= before) return false
      const [then, now] = [of(before), of(m)]
      return said.same === true ? then.pay !== now.pay || then.hours !== now.hours : said.low === true ? now.pay > free || now.hours >= 15 : true
    })
    if (!month || `${month}-31` < since) return []
    const reason = `Nebeneinkommen im ${formatMonth(month)}${said.same === true ? ' geändert' : said.low === true ? ' über 165 € oder ab 15 Stunden in der Woche' : ''}, solange Arbeitslosengeld läuft`
    return [{ employeeId: id, name: fullName(e), kind: 'sideIncome', start: `${month}-01`, end: endOfMonth(`${month}-01`), reason, data: { voluntary: said.voluntary ?? false, helper: said.helper ?? false } }]
  })
}

export function suggestions(db: Db, client: Client): Suggestion[] {
  const since = addMonths(today(), -6)
  const began = payrollSettings(client).since && `${payrollSettings(client).since}-01`
  const have = db.all<{ employeeId: number; kind: string; start: string }>('SELECT employeeId, kind, start FROM payRequests WHERE clientId = ? AND cancels IS NULL', [client.id])
  const people = new Map(employees(db, client.id, { who: 'staff' }).map((e) => [e.id, e]))
  const locked = db.value<string>("SELECT MAX(month) FROM payRuns WHERE clientId = ? AND status = 'locked'", [client.id]) ?? ''
  const list = absences(db, client.id).filter((a) => people.has(a.employeeId))
  const found = (a: Absence, e: Employee, own: Absence[]): Found | null => {
    const statutory = /^[1-59]/.test(e.contributionGroup)
    if (a.kind === 'sick') {
      const note = sickNote(e, own, a)
      // Running at the change of program: the insurers have to know where their answers go from now on.
      const running = began && note && note.start < began && a.end >= began && addMonths(began, 3) > today()
      return running ? { kind: 'changeover', start: note.start, data: { payer: { injury: 'accident', rehab: 'pension' }[note.kind as string] ?? 'insurer' }, reason: `Leistung läuft seit dem Wechsel des Lohnprogramms im ${formatDate(began)}` } : note ?? (statutory ? prior(db, e, own, a) : null)
    }
    if (a.kind === 'childSick') {
      if (a.end.slice(0, 7) > locked || a.start === e.start || (a.cause !== 'accident' && !(statutory && hasSickPay(e)))) return null
      const days = `vom ${formatDate(a.start)} bis ${formatDate(a.end)}`
      return a.cause === 'accident' ? { kind: 'childInjury', start: a.start, reason: `Kind in Kita oder Schule verletzt, ${days}` } : { kind: 'childSick', start: a.start, reason: `Kind krank ${days}` }
    }
    if (a.kind === 'escort') return statutory && a.start <= today() ? { kind: 'companion', start: a.start, reason: `Begleitung im Krankenhaus ab ${formatDate(a.start)}` } : null
    return a.kind === 'maternity' && statutory && a.start <= addDays(today(), 14) ? { kind: 'maternity', start: a.start, reason: `Schutzfrist ab ${formatDate(a.start)}` } : null
  }
  const seen = new Set<string>()
  return [...sideIncomes(db, client, people, since), ...list.flatMap((a) => {
    if (a.end < since) return []
    const e = people.get(a.employeeId)!
    const f = found(a, e, list.filter((x) => x.employeeId === e.id))
    const key = f && `${e.id}|${f.kind}|${f.start}`
    if (!f || seen.has(key!) || have.some((h) => h.employeeId === e.id && (h.kind === f.kind || h.kind === 'changeover') && h.start >= f.start && h.start <= a.end)) return []
    seen.add(key!)
    return [{ employeeId: e.id, name: fullName(e), end: a.end, ...f }]
  })]
}
