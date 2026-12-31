import { addMonths, diffDays, formatDate, today } from '../../../core/dates.ts'
import { cancelCauses } from '../../../core/payroll/cancelCauses.ts'
import { abroadRecords } from '../../../core/payroll/svaRecords.ts'
import { isMini } from '../../../core/payroll/jobs.ts'
import { type EmployeeRecord, fullName } from '../../../core/payroll/record.ts'
import { type Answers, firmAnswers, requestKind, type RequestKindName } from '../../../core/payroll/requestKinds.ts'
import type { InsurerAnswer } from '../../../core/payroll/jobs.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { sendsToFund } from '../../../core/payroll/constructionRates.ts'
import { checkChildHistory } from './childItems.ts'
import { Case, shared } from './compute.ts'
import { wantsAmount } from './requestBenefits.ts'
import { type Changed, changedSince, watched } from './requestChanges.ts'
import { closeRequest } from './payDataAnswers.ts'
import type { RequestSheet } from './requestParts.ts'
import { requestRecord, requestSheet } from './requestSheets.ts'
import { suggestions } from './requestSuggestions.ts'
import { absences, employees, recalcFrom, recordAt } from './service.ts'
import { payrollSettings } from './settings.ts'
import { receipts, sentRecords } from './svSent.ts'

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
  /** A cancellation: the request it withdraws and why. */
  cancels: number | null
  cause: string | null
  /** The request this one replaces after its cancellation. */
  follows: number | null
  /** Changes since it went out that the user leaves as they are. */
  kept: string | null
  createdAt: string
}
export interface Request extends Omit<Row, 'data' | 'sheet' | 'kept'>, RequestSheet {
  name: string
  number: number
  title: string
  code: string
  data: Answers
  /** Withdrawn: its cancellation waits or is out. */
  cancelled: Row['state'] | null
  /** When the communication server took an application for work abroad: there is a confirmation from then on. */
  receipt: string | null
  /** Its record went out from here. */
  sent: boolean
  /** It would say something else today. */
  changed: Changed | null
}

const rowsOf = (db: Db, clientId: number) => db.all<Row>(`SELECT id, employeeId, kind, start, "end", data, sheet, state, submittedAt, ticket, cancels, cause, follows, kept, createdAt FROM payRequests WHERE clientId = ? AND kind <> 'pension' AND NOT (kind = 'multi' AND state = 'open') ORDER BY state = 'open' DESC, COALESCE(submittedAt, start) DESC, id DESC`, [clientId])

export const titleOf = (r: Pick<Row, 'kind' | 'cancels'>): string => `${r.cancels === null ? '' : 'Stornierung: '}${requestKind(r.kind).title}`

export function listRequests(db: Db, client: Client): Request[] {
  const all = shared(db, client)
  const cases = new Map<number, Case>()
  const people = new Map(employees(db, client.id, { who: 'all' }).map((e) => [e.id, e]))
  const list = rowsOf(db, client.id)
  const taken = receipts(db, client.id)
  const sent = new Set(sentRecords(db, client.id, null).flatMap(({ about: a }) => (a?.what === 'request' ? [`${a.number}|${a.createdAt}`] : [])))
  const since = addMonths(today(), -18)
  return readRows('Antrag oder Bescheinigung', list.filter((r) => people.has(r.employeeId)), ({ data, sheet, kept, ...row }) => {
    const e = people.get(row.employeeId)!
    const answers = JSON.parse(data) as Answers
    if (!cases.has(e.id)) cases.set(e.id, new Case(all, e))
    const input = { client, person: cases.get(e.id)!, number: e.number, kind: row.kind, start: row.start, end: row.end, answers, absences: absences(db, client.id, { employeeId: e.id }) }
    const content = sheet ? (JSON.parse(sheet) as RequestSheet) : requestSheet(input)
    const cancelled = list.find((r) => r.cancels === row.id)?.state ?? null
    const watching = sheet && row.cancels === null && !cancelled && watched(row.kind) && row.submittedAt! >= since && !list.some((r) => r.follows === row.id)
    // Withdrawn as it went out, whatever has changed since.
    const withdrawal = row.cancels === null ? {} : { gaps: [], warnings: [], fields: [...(row.cause ? [['Grund der Stornierung', cancelCauses[row.kind]?.[row.cause]?.text ?? row.cause] as [string, string]] : []), ...content.fields] }
    return { ...row, ...content, ...withdrawal, name: fullName(e), number: e.number, title: titleOf(row), code: requestKind(row.kind).code, data: answers, cancelled, receipt: row.kind in abroadRecords && row.cancels === null && !cancelled ? (taken.get(`${e.number}|${row.createdAt}`) ?? null) : null, sent: sent.has(`${e.number}|${row.createdAt}`), changed: watching ? changedSince(input, content, requestSheet(input), kept) : null }
  })
}

/** Open certificates with what their data record says. */
export function openRequests(db: Db, client: Client) {
  const all = shared(db, client)
  const people = new Map(employees(db, client.id, { who: 'all' }).map((e) => [e.id, e]))
  return readRows('Antrag oder Bescheinigung', db.all<Row>("SELECT * FROM payRequests WHERE clientId = ? AND kind NOT IN ('pension', 'multi') AND state = 'open' ORDER BY id", [client.id]).filter((r) => people.has(r.employeeId)), (row) => {
    const now = people.get(row.employeeId)!
    const person = new Case(all, now)
    const answers = JSON.parse(row.data) as Answers
    const input = { client, person, number: now.number, kind: row.kind, start: row.start, end: row.end, answers, absences: absences(db, client.id, { employeeId: now.id }) }
    return { kind: row.kind, start: row.start, end: row.end, createdAt: row.createdAt, cancels: row.cancels, cause: row.cause, follows: row.follows, answers, number: now.number, employee: recordAt(person.history, row.start), gaps: requestSheet(input).gaps, ...requestRecord(input) }
  })
}

/** What the master data say about the end of a job. */
const endOf = (e: EmployeeRecord): Answers => ({
  contractEnd: null, limited: e.limitedUntil ? 'J' : 'N', limitedFirst: e.limitedUntil, benefits: 'N', settled: false, givenOn: e.endGiven, endGiven: e.endGiven,
  endedBy: { employer: '1', employee: '2', agreement: '4', limited: '0', training: '6', retirement: null, death: null, transfer: null, other: null }[e.endReason ?? 'other'],
})
/** Everything the page needs: sheets, suggestions, people, and who has several insured jobs. */
export function requestsPage(db: Db, client: Client) {
  const people = employees(db, client.id, { who: 'active' })
  const answers = readRows('Rückmeldung der Krankenkasse', db.all<{ employeeId: number; month: string; data: string }>('SELECT employeeId, month, data FROM payInsurerAnswers WHERE clientId = ? ORDER BY month DESC', [client.id]), (a) => ({ employeeId: a.employeeId, month: a.month, data: JSON.parse(a.data) as InsurerAnswer }))
  const last = db.all<{ id: number; data: string }>("SELECT id, data FROM payRequests WHERE clientId = ? AND kind IN (SELECT value FROM json_each(?)) ORDER BY id DESC LIMIT 20", [client.id, JSON.stringify(Object.keys(abroadRecords))])
  const said = Object.assign({}, ...readRows('Antrag oder Bescheinigung', last.reverse(), (r) => Object.fromEntries(Object.entries(JSON.parse(r.data) as Answers).filter(([, v]) => v !== null)))) as Answers
  // The wage compensation of the scaffolding trade exists in Berlin only (Verfahrensbeschreibung EEL 3.4.14).
  const scaffolding = payrollSettings(client).construction.fund === 'geruest' && client.state === 'BE'
  return {
    rows: listRequests(db, client), suggestions: suggestions(db, client),
    people: people.map((e) => ({ id: e.id, number: e.number, name: fullName(e), payType: e.payKind === 'hourly' ? '1' : '2', activity: e.activityKey?.slice(0, 5) ?? null, status: e.kind === 'official' ? 'official' : null, german: e.nationality === 'DE', pensioner: e.kind === 'companyPension', end: e.end, manager: e.kind === 'director' || e.kind === 'owner' || e.shareholder === true, ended: endOf(e), amount: wantsAmount(db, e.id, today()) })),
    fundFiles: sendsToFund(payrollSettings(client).construction, today().slice(0, 7)),
    firm: { ...Object.fromEntries(firmAnswers.filter((k) => k in said).map((k) => [k, said[k]!])), ...(scaffolding ? { scaffolding: false } : {}) } as Answers,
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
  follows?: number | null | undefined
}
const get = (db: Db, clientId: number, id: number): Row => {
  const row = db.one<Row>('SELECT * FROM payRequests WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Bescheinigung gibt es nicht.', undefined, 404)
  if (row.state !== 'open') throw new AppError('Diese Bescheinigung ist schon abgegeben.')
  if (row.cancels !== null && sending(db, clientId, row)) throw new AppError('Diese Stornierung ist schon unterwegs.')
  return row
}

/** Whether its record is on its way. */
const sending = (db: Db, clientId: number, r: Row): boolean =>
  Boolean(db.value("SELECT 1 FROM svSent x JOIN svSendings s ON s.id = x.sendingId WHERE x.clientId = ? AND x.employeeId = ? AND s.state <> 'refused' AND x.freedAt IS NULL AND json_extract(x.about, '$.createdAt') = ?", [clientId, r.employeeId, r.createdAt]))

export function saveRequest(db: Db, client: Client, r: RequestInput, userId: number): number {
  const person = employees(db, client.id, { who: 'active' }).find((e) => e.id === r.employeeId)
  if (!person) throw new AppError('Diesen Mitarbeiter gibt es nicht.', 'employeeId')
  if (r.end < r.start) throw new AppError('Das Ende liegt vor dem Beginn.', 'end')
  const start = recordAt(new Case(shared(db, client), person).history, '9999-12-31').start
  if (r.end < start) throw new AppError(`Die Beschäftigung begann erst am ${formatDate(start)}.`, 'start')
  if ((r.kind === 'multi' || r.kind === 'parental' || r.kind === 'copay' || r.kind === 'payData') && diffDays(r.start, r.end) > 1500) throw new AppError('Bitte höchstens 48 Monate wählen.', 'end')
  if (r.kind === 'childHistory') checkChildHistory(db, person, r, today())
  if (r.kind === 'fundRest') {
    if (!sendsToFund(payrollSettings(client).construction, today().slice(0, 7))) throw new AppError('Den Resturlaub melden Sie im Portal der Kasse. Von hier geht er nur hinaus, wenn in den Lohn-Einstellungen Meldungen als Datei an SOKA-BAU eingestellt sind.', 'kind')
    if (!r.start.endsWith('-01-01')) throw new AppError('Bitte den Januar des Jahres wählen, in das der Urlaub mitgeht.', 'start')
    if (!Number.isInteger(r.data.days) || Number(r.data.days) < 0 || Number(r.data.days) > 35) throw new AppError('Die Kasse nimmt 0 bis 35 ganze Tage an.', 'days')
  }
  const row = { employeeId: r.employeeId, kind: r.kind, start: r.start, end: r.end, data: JSON.stringify(r.data) }
  if (r.follows != null) {
    const before = db.one<Row>('SELECT * FROM payRequests WHERE id = ? AND clientId = ? AND employeeId = ? AND kind = ? AND cancels IS NULL', [r.follows, client.id, r.employeeId, r.kind])
    if (!before) throw new AppError('Den früheren Antrag gibt es nicht mehr.')
  }
  // The moment is part of the id in the file, so two of the same kind must not have the same.
  const last = db.value<string>('SELECT MAX(createdAt) FROM payRequests WHERE employeeId = ? AND kind = ? AND start = ?', [r.employeeId, r.kind, r.start])
  const createdAt = new Date(Math.max(Date.now(), last ? Date.parse(last) + 1 : 0)).toISOString()
  if (r.id === undefined) return db.insert('payRequests', { ...row, follows: r.follows ?? null, clientId: client.id, createdAt, createdBy: userId })
  if (get(db, client.id, r.id).cancels !== null) throw new AppError('Eine Stornierung lässt sich nicht ändern, nur löschen.')
  db.update('payRequests', r.id, row)
  return r.id
}

export function removeRequest(db: Db, client: Client, id: number): void {
  db.remove('payRequests', get(db, client.id, id).id)
}

export const sheetText = ({ until, fields, tables, gaps, warnings }: RequestSheet): string => JSON.stringify({ until, fields, tables, gaps, warnings })
/** Entered in the SV-Meldeportal: from now on the sheet stays as it was. */
export function submitRequests(db: Db, client: Client, ids: number[], o: { date: string; ticket: string | null; userId: number }): void {
  const list = listRequests(db, client)
  db.tx(() => {
    for (const id of ids) {
      get(db, client.id, id)
      const sheet = list.find((r) => r.id === id)!
      if (sheet.gaps.length) throw new AppError(`Es fehlt noch: ${sheet.gaps.join(', ')}.`)
      db.update('payRequests', id, { state: 'submitted', sheet: sheetText(sheet), submittedAt: o.date, submittedBy: o.userId, ticket: o.ticket })
      closeRequest(db, client.id, sheet.kind, JSON.stringify(sheet.data))
    }
  })
}

/** Totals from all jobs as the health insurer reported them for a month; empty ones are removed. */
export function saveInsurerAnswer(db: Db, clientId: number, employeeId: number, month: string, { totalKv, totalRv, onceKv, onceRv, otherOnce, days }: InsurerAnswer): void {
  const empty = totalKv === null && totalRv === null && onceKv === null && onceRv === null && otherOnce === 0 && !days
  if (empty) db.run('DELETE FROM payInsurerAnswers WHERE employeeId = ? AND month = ?', [employeeId, month])
  else db.run('INSERT INTO payInsurerAnswers (employeeId, clientId, month, data) VALUES (?, ?, ?, ?) ON CONFLICT (employeeId, month) DO UPDATE SET data = excluded.data', [employeeId, clientId, month, JSON.stringify({ totalKv, totalRv, onceKv, onceRv, otherOnce, ...(days ? { days } : {}) })])
  recalcFrom(db, clientId, employeeId, `${month}-01`, 'Rückmeldung der Krankenkasse')
}
