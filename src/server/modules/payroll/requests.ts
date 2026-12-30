import { addDays, addMonths, diffDays, formatDate, today } from '../../../core/dates.ts'
import { isMini } from '../../../core/payroll/jobs.ts'
import { sickEnds } from '../../../core/payroll/month.ts'
import { type EmployeeRecord, fullName } from '../../../core/payroll/record.ts'
import { type Answers, firmAnswers, requestKind, type RequestKindName } from '../../../core/payroll/requestKinds.ts'
import type { InsurerAnswer } from '../../../core/payroll/jobs.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { Case, shared } from './compute.ts'
import type { RequestSheet } from './requestParts.ts'
import { requestRecord, requestSheet } from './requestSheets.ts'
import { type Absence, absences, employees, recalcFrom, recordAt } from './service.ts'

interface Row {
  id: number
  employeeId: number
  kind: RequestKindName
  start: string
  end: string
  data: string
  sheet: string | null
  state: 'open' | 'submitted'
  submittedAt: string | null
  ticket: string | null
}
export interface Request extends Omit<Row, 'data' | 'sheet'>, RequestSheet {
  name: string
  number: number
  title: string
  code: string
  data: Answers
}
export interface Suggestion {
  employeeId: number
  name: string
  kind: RequestKindName
  start: string
  end: string
  reason: string
}

const rowsOf = (db: Db, clientId: number) => db.all<Row>(`SELECT id, employeeId, kind, start, "end", data, sheet, state, submittedAt, ticket FROM payRequests WHERE clientId = ? AND kind <> 'pension' ORDER BY state = 'open' DESC, COALESCE(submittedAt, start) DESC, id DESC`, [clientId])

export function listRequests(db: Db, client: Client): Request[] {
  const all = shared(db, client)
  const cases = new Map<number, Case>()
  const people = new Map(employees(db, client.id, { who: 'all' }).map((e) => [e.id, e]))
  return rowsOf(db, client.id).map(({ data, sheet, ...row }) => {
    const e = people.get(row.employeeId)!
    const answers = JSON.parse(data) as Answers
    if (!cases.has(e.id)) cases.set(e.id, new Case(all, e))
    const content = sheet ? (JSON.parse(sheet) as RequestSheet) : requestSheet({ client, person: cases.get(e.id)!, number: e.number, kind: row.kind, start: row.start, end: row.end, answers, absences: absences(db, client.id, { employeeId: e.id }) })
    return { ...row, ...content, name: fullName(e), number: e.number, title: requestKind(row.kind).title, code: requestKind(row.kind).code, data: answers }
  })
}

/** Open certificates with what their data record says. */
export function openRequests(db: Db, client: Client) {
  const all = shared(db, client)
  const people = new Map(employees(db, client.id, { who: 'all' }).map((e) => [e.id, e]))
  return db.all<Row & { createdAt: string }>("SELECT * FROM payRequests WHERE clientId = ? AND kind <> 'pension' AND state = 'open' ORDER BY id", [client.id]).map((row) => {
    const now = people.get(row.employeeId)!
    const person = new Case(all, now)
    const answers = JSON.parse(row.data) as Answers
    const input = { client, person, number: now.number, kind: row.kind, start: row.start, end: row.end, answers, absences: absences(db, client.id, { employeeId: now.id }) }
    return { kind: row.kind, start: row.start, end: row.end, createdAt: row.createdAt, answers, number: now.number, employee: recordAt(person.history, row.start), gaps: requestSheet(input).gaps, ...requestRecord(input) }
  })
}

/** Absences that lead to a certificate and have none yet. Older ones are left alone. */
function suggestions(db: Db, client: Client): Suggestion[] {
  const since = addMonths(today(), -6)
  const have = db.all<{ employeeId: number; kind: string; start: string }>('SELECT employeeId, kind, start FROM payRequests WHERE clientId = ?', [client.id])
  const people = new Map(employees(db, client.id, { who: 'staff' }).map((e) => [e.id, e]))
  const locked = db.value<string>("SELECT MAX(month) FROM payRuns WHERE clientId = ? AND status = 'locked'", [client.id]) ?? ''
  const list = absences(db, client.id).filter((a) => people.has(a.employeeId))
  const reason = (a: Absence): [RequestKindName, string] | null => {
    const e = people.get(a.employeeId)!
    if (!/^[1-59]/.test(e.contributionGroup)) return null
    if (a.kind === 'sick') {
      const free = sickEnds(e, list.filter((x) => x.employeeId === e.id)).get(a.id)!
      return a.end >= free ? ['sick', `Krank seit ${formatDate(a.start)}, Entgeltfortzahlung bis ${formatDate(addDays(free, -1))}`] : null
    }
    if (a.kind === 'childSick') return a.end.slice(0, 7) <= locked ? ['childSick', `Kind krank vom ${formatDate(a.start)} bis ${formatDate(a.end)}`] : null
    return a.kind === 'maternity' && a.start <= addDays(today(), 14) ? ['maternity', `Schutzfrist ab ${formatDate(a.start)}`] : null
  }
  return list.flatMap((a) => {
    const r = a.end >= since ? reason(a) : null
    return r && !have.some((h) => h.employeeId === a.employeeId && h.kind === r[0] && h.start === a.start) ? [{ employeeId: a.employeeId, name: fullName(people.get(a.employeeId)!), kind: r[0], start: a.start, end: a.end, reason: r[1] }] : []
  })
}

/** What the master data say about the end of a job. */
const endOf = (e: EmployeeRecord): Answers => ({
  contractEnd: null, limited: e.limitedUntil ? 'J' : 'N', limitedFirst: e.limitedUntil, benefits: 'N', settled: false, givenOn: e.endGiven, endGiven: e.endGiven,
  endedBy: { employer: '1', employee: '2', agreement: '4', limited: '0', training: '6', retirement: null, death: null, other: null }[e.endReason ?? 'other'],
})
/** Everything the page needs: sheets, suggestions, people, and who has several insured jobs. */
export function requestsPage(db: Db, client: Client) {
  const people = employees(db, client.id, { who: 'staff' })
  const answers = db.all<{ employeeId: number; month: string; data: string }>('SELECT employeeId, month, data FROM payInsurerAnswers WHERE clientId = ? ORDER BY month DESC', [client.id]).map((a) => ({ employeeId: a.employeeId, month: a.month, data: JSON.parse(a.data) as InsurerAnswer }))
  const last = db.one<{ data: string }>("SELECT data FROM payRequests WHERE clientId = ? AND kind = 'a1' ORDER BY id DESC LIMIT 1", [client.id])
  const firm = last ? (JSON.parse(last.data) as Answers) : {}
  return {
    rows: listRequests(db, client), suggestions: suggestions(db, client),
    people: people.map((e) => ({ id: e.id, number: e.number, name: fullName(e), payType: e.payKind === 'hourly' ? '1' : '2', activity: e.activityKey?.slice(0, 5) ?? null, end: e.end, ended: endOf(e) })),
    firm: Object.fromEntries(firmAnswers.filter((k) => k in firm).map((k) => [k, firm[k]!])),
    jobs: people.flatMap((e) => {
      if (['', '109', '110'].includes(e.personGroup)) return []
      const others = (e.jobs ?? []).filter((j) => !isMini(j) && j.contributionGroup !== '0000')
      const own = answers.filter((a) => a.employeeId === e.id)
      return others.length || own.length ? [{ employeeId: e.id, name: fullName(e), others: others.map((j) => ({ employer: j.employer, pay: j.pay })), answers: own }] : []
    }),
  }
}

export interface RequestInput {
  id?: number | undefined
  employeeId: number
  kind: RequestKindName | 'pension'
  start: string
  end: string
  data: Answers
}
const get = (db: Db, clientId: number, id: number): Row => {
  const row = db.one<Row>('SELECT * FROM payRequests WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Bescheinigung gibt es nicht.', undefined, 404)
  if (row.state !== 'open') throw new AppError('Diese Bescheinigung ist schon abgegeben.')
  return row
}

export function saveRequest(db: Db, client: Client, r: RequestInput, userId: number): number {
  const person = employees(db, client.id, { who: 'active' }).find((e) => e.id === r.employeeId)
  if (!person) throw new AppError('Diesen Mitarbeiter gibt es nicht.', 'employeeId')
  if (r.end < r.start) throw new AppError('Das Ende liegt vor dem Beginn.', 'end')
  const start = recordAt(new Case(shared(db, client), person).history, '9999-12-31').start
  if (r.end < start) throw new AppError(`Die Beschäftigung begann erst am ${formatDate(start)}.`, 'start')
  if ((r.kind === 'multi' || r.kind === 'parental' || r.kind === 'copay') && diffDays(r.start, r.end) > 1500) throw new AppError('Bitte höchstens 48 Monate wählen.', 'end')
  const row = { employeeId: r.employeeId, kind: r.kind, start: r.start, end: r.end, data: JSON.stringify(r.data) }
  if (r.id === undefined) return db.insert('payRequests', { ...row, clientId: client.id, createdAt: new Date().toISOString(), createdBy: userId })
  get(db, client.id, r.id)
  db.update('payRequests', r.id, row)
  return r.id
}

export function removeRequest(db: Db, client: Client, id: number): void {
  db.remove('payRequests', get(db, client.id, id).id)
}

/** Entered in the SV-Meldeportal: from now on the sheet stays as it was. */
export function submitRequests(db: Db, client: Client, ids: number[], o: { date: string; ticket: string | null; userId: number }): void {
  const list = listRequests(db, client)
  db.tx(() => {
    for (const id of ids) {
      get(db, client.id, id)
      const { until, fields, tables, gaps, warnings } = list.find((r) => r.id === id)!
      if (gaps.length) throw new AppError(`Es fehlt noch: ${gaps.join(', ')}.`)
      db.update('payRequests', id, { state: 'submitted', sheet: JSON.stringify({ until, fields, tables, gaps, warnings }), submittedAt: o.date, submittedBy: o.userId, ticket: o.ticket })
    }
  })
}

/** Totals from all jobs as the health insurer reported them for a month; empty ones are removed. */
export function saveInsurerAnswer(db: Db, clientId: number, employeeId: number, month: string, { totalKv, totalRv, onceKv, onceRv, otherOnce }: InsurerAnswer): void {
  const empty = totalKv === null && totalRv === null && onceKv === null && onceRv === null && otherOnce === 0
  if (empty) db.run('DELETE FROM payInsurerAnswers WHERE employeeId = ? AND month = ?', [employeeId, month])
  else db.run('INSERT INTO payInsurerAnswers (employeeId, clientId, month, data) VALUES (?, ?, ?, ?) ON CONFLICT (employeeId, month) DO UPDATE SET data = excluded.data', [employeeId, clientId, month, JSON.stringify({ totalKv, totalRv, onceKv, onceRv, otherOnce })])
  recalcFrom(db, clientId, employeeId, `${month}-01`, 'Rückmeldung der Krankenkasse')
}
