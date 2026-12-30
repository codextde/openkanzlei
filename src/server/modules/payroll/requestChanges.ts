import { formatDate } from '../../../core/dates.ts'
import { illnessStart, paidThrough } from '../../../core/payroll/gaps.ts'
import { sickEnds } from '../../../core/payroll/month.ts'
import { type Answers, answered, isBenefit, requestKind, type RequestKindName } from '../../../core/payroll/requestKinds.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { monthOf } from './requestAmounts.ts'
import { cancelRequest, notInCharge, originalOf } from './requestCancel.ts'
import type { RequestSheet, SheetInput } from './requestParts.ts'
import type { About } from './svSent.ts'

/** Certificates that are out and would say something else today (Verfahrensbeschreibung EEL 2.2.2.7): the user decides about each. */

const withPay: RequestKindName[] = ['sick', 'childSick', 'companion', 'injury', 'childInjury', 'rehab', 'retraining', 'retrainingAccident', 'retrainingAgency', 'maternity', 'contributable', 'work', 'workAbroad', 'sideIncome', 'partialBenefit', 'voluntaryInsurance']
/** Whether a later change of its content counts; the others ask something or say what was known on a day. */
export const watched = (kind: RequestKindName): boolean => withPay.includes(kind)

/** Judged on the day of the certificate, or of no weight for the benefit: later changes stay without a new one (3.4.4, 3.4.7, 3.4.9 to 3.4.12). */
const settled = /^(Meldung|Betriebsnummer|Name des Arbeitgebers|Krankenkasse|Personalnummer|Empfänger|Beschäftigung endet|Beschäftigt bis|Grund des Endes|Gekündigt oder vereinbart|Beitragszuschlag|Arbeitszeitmodell|Kurzarbeit|Höhe des)/
const cells = (s: RequestSheet): Map<string, string> => new Map(s.tables.flatMap((t) => t.rows.flatMap(([label, ...values]) => values.map((v, n): [string, string] => [`${label}${t.columns[n + 1] ? `, ${t.columns[n + 1]}` : ''}`, v]))))
/** What both sheets name and name differently. */
function differences(before: RequestSheet, now: RequestSheet): string[] {
  const other = (a: Map<string, string>, b: Map<string, string>) => [...a].filter(([label, v]) => b.has(label) && b.get(label) !== v && !settled.test(label)).map(([label, v]) => `${label}: ${b.get(label)} statt ${v}`)
  return [...other(new Map(before.fields), new Map(now.fields)), ...other(cells(before), cells(now))]
}
/** The absence is gone, or the pay goes on to its end: then the certificate was not due. */
function gone(i: SheetInput): string | null {
  const sick = i.kind === 'sick' || i.kind === 'injury' || i.kind === 'rehab'
  if (!sick && i.kind !== 'childSick' && i.kind !== 'childInjury') return null
  const a = i.absences.find((x) => x.kind === (sick ? 'sick' : 'childSick') && x.start <= (sick ? i.start : i.end) && x.end >= i.start)
  if (!a) return 'Die Fehlzeit dazu gibt es nicht mehr.'
  if (!sick || i.kind === 'rehab') return null
  const e = i.person.record(monthOf(i.start))
  const last = i.absences.filter((x) => x.kind === 'sick' && x.start >= a.start && illnessStart(e, i.absences, x).id === illnessStart(e, i.absences, a).id).sort((x, y) => y.end.localeCompare(x.end))[0]!
  return last.end <= paidThrough(e, last, sickEnds(e, i.absences).get(last.id)!) ? 'Das Entgelt läuft bis zum Ende der Krankheit weiter.' : null
}
/** The illness is known to have begun earlier. */
function newStart(i: SheetInput): string | null {
  const a = i.kind === 'sick' || i.kind === 'injury' ? i.absences.find((x) => x.kind === 'sick' && x.start <= i.start && x.end >= i.start) : undefined
  const first = a && illnessStart(i.person.record(monthOf(i.start)), i.absences, a).start
  return first && first < i.start ? first : null
}

export interface Changed {
  facts: string[]
  /** It should not have gone out at all. */
  gone: boolean
  /** The illness began on this day. */
  start: string | null
}
/** `kept`: what the user has seen and leaves as it is. */
export function changedSince(i: SheetInput, before: RequestSheet, now: RequestSheet, kept: string | null): Changed | null {
  const lost = gone(i)
  const start = lost ? null : newStart(i)
  const facts = lost ? [lost] : [...(start ? [`Krank seit: ${formatDate(start)} statt ${formatDate(i.start)}`] : []), ...differences(before, now)]
  return facts.length && JSON.stringify(facts) !== kept ? { facts, gone: Boolean(lost), start } : null
}

interface Row { id: number; employeeId: number; kind: RequestKindName; start: string; end: string; data: string; state: string }
const rowOf = (db: Db, clientId: number, id: number): Row => {
  const row = db.one<Row>("SELECT id, employeeId, kind, start, \"end\", data, state FROM payRequests WHERE id = ? AND clientId = ? AND state = 'submitted' AND cancels IS NULL", [id, clientId])
  if (!row) throw new AppError('Diese Bescheinigung gibt es nicht.', undefined, 404)
  return row
}
/** The request a record belongs to. */
export const requestOf = (db: Db, clientId: number, about: About | null | undefined): Row | null =>
  about?.what === 'request' ? db.one<Row>('SELECT r.id, r.employeeId, r.kind, r.start, r."end", r.data, r.state FROM payRequests r JOIN employees e ON e.id = r.employeeId WHERE r.clientId = ? AND e.number = ? AND r.kind = ? AND r.start = ? AND r.createdAt = ?', [clientId, about.number ?? 0, about.key ?? '', about.start ?? '', about.createdAt ?? '']) : null

export const keepRequest = (db: Db, clientId: number, id: number, facts: string[]): void => {
  db.update('payRequests', rowOf(db, clientId, id).id, { kept: JSON.stringify(facts) })
}

/** Prepares what puts a wrong certificate right: its cancellation and a new one, for the agency the new one alone. Returns the new one. */
export function correctRequest(db: Db, client: Client, id: number, userId: number | null, to: { kind?: RequestKindName; start?: string | null } = {}): number {
  const row = rowOf(db, client.id, id)
  const kind = to.kind ?? row.kind
  const start = to.start ?? row.start
  // The moment tells the two records apart.
  const createdAt = new Date(Date.now() + 1).toISOString()
  return db.tx(() => {
    const original = originalOf(db, client.id, id)
    if (isBenefit(row.kind) && !notInCharge(db, client.id, original) && !db.value('SELECT 1 FROM payRequests WHERE cancels = ?', [id])) cancelRequest(db, client, id, null, userId, !original)
    const { questions, period } = requestKind(kind)
    const data = JSON.stringify(answered(questions, JSON.parse(row.data) as Answers))
    return db.insert('payRequests', { clientId: client.id, employeeId: row.employeeId, kind, start, end: period === 'day' && row.end < start ? start : row.end, data, follows: id, createdAt, createdBy: userId })
  })
}
