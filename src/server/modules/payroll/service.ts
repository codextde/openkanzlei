import { addDays, formatDate, formatMonth, today } from '../../../core/dates.ts'
import { casualProblem, isCasual } from '../../../core/payroll/casual.ts'
import { keyProblem } from '../../../core/payroll/keys.ts'
import { exitFields, type SickCause } from '../../../core/payroll/kinds.ts'
import { type AbsenceKind, type EmployeeRecord, paysPremiums, type RecordInput, zRecord } from '../../../core/payroll/record.ts'
import { withRetirement } from '../../../core/payroll/partialRetirementHistory.ts'
import { paidSince } from '../../../core/payroll/pensionRhythm.ts'
import type { Slip } from '../../../core/payroll/slip.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { type DocumentRow, getDocument, type NewDocument, openTo, saveDocument } from '../files/service.ts'
import { datedFields, datedFrom } from './abroad.ts'
import { payrollSettings } from './settings.ts'
import { payslipPdf } from './slipPdf.ts'
import { certificateFile, socialCertificateRows } from './socialCertificate.ts'
import { checkPlace, paidHistory } from './tariffTables.ts'

export type { AbsenceKind, EmployeeRecord, RecordInput } from '../../../core/payroll/record.ts'

/** An employee with the master data that apply on one day. */
export interface Employee extends EmployeeRecord {
  id: number
  clientId: number
  /** Personalnummer. */
  number: number
  /** draft: sent in by a form and not taken over yet; drafts are never paid. */
  state: 'draft' | 'active'
  /** The person's own access (kind "employee"). */
  userId: number | null
}
interface EmployeeRow {
  id: number
  clientId: number
  number: number
  state: 'draft' | 'active'
  userId: number | null
}
export interface Change {
  id: number
  employeeId: number
  validFrom: string
  patch: Partial<EmployeeRecord>
  note: string | null
  createdAt: string
  createdBy: number | null
  /** Follows from the pay table: a new version or a step. Not stored. */
  derived?: true
}
type StoredChange = Omit<Change, 'patch'> & { patch: string }

const parse = (row: StoredChange): Change => readRow('Änderung der Stammdaten', row, (r) => ({ ...r, patch: JSON.parse(r.patch) as Change['patch'] }))
/** Every change of the master data, in the order they apply, with the pay that follows from a pay table. */
export const changes = (db: Db, employeeId: number): Change[] => withRetirement(paidHistory(db, employeeId, db.all<StoredChange>('SELECT * FROM employeeChanges WHERE employeeId = ? ORDER BY validFrom, id', [employeeId]).map(parse)))

/** The record on a day: all changes up to then. Before the first change the first one counts. */
export function recordAt(list: Change[], date: string): EmployeeRecord {
  const valid = list.filter((c, i) => i === 0 || c.validFrom <= date)
  const e = Object.assign({}, ...valid.map((c) => c.patch)) as EmployeeRecord
  return (e.privateHealth || e.privateCare) && !paysPremiums(e) ? { ...e, privateHealth: 0, privateCare: 0 } : e
}

/** Last day of the job on which the record was like this; null when it never was. */
export function lastDay(list: Change[], is: (e: EmployeeRecord) => boolean): string | null {
  const n = list.findLastIndex((c) => is(recordAt(list, c.validFrom)))
  if (n < 0) return null
  const [end, next] = [recordAt(list, '9999-12-31').end ?? '9999-12-31', list[n + 1]]
  return next && next.validFrom <= end ? addDays(next.validFrom, -1) : end
}

const toEmployee = (row: EmployeeRow, list: Change[], date: string): Employee => ({ ...recordAt(list, date), id: row.id, clientId: row.clientId, number: row.number, state: row.state, userId: row.userId })
const columns = 'id, clientId, number, state, userId'

export interface EmployeeQuery {
  /** Day the data apply on; today when missing. */
  date?: string
  /** employed: only people employed on `date`. paid: them and recipients of a company pension. active: everybody but drafts. staff: active without those recipients. */
  who?: 'employed' | 'paid' | 'staff' | 'active' | 'all'
}
function isAsked(e: Employee, date: string, who: EmployeeQuery['who'] = 'employed'): boolean {
  if (who === 'all') return true
  if (e.state !== 'active' || (e.kind === 'companyPension' && (who === 'employed' || who === 'staff'))) return false
  return who === 'active' || who === 'staff' || (e.start <= date && (!e.end || e.end >= date))
}
export function employees(db: Db, clientId: number, q: EmployeeQuery = {}): Employee[] {
  const date = q.date ?? today()
  const lists = Map.groupBy(db.all<StoredChange>('SELECT * FROM employeeChanges WHERE clientId = ? ORDER BY validFrom, id', [clientId]), (row) => row.employeeId)
  // Somebody with a broken change is left out of the page: the record without it would be a wrong one.
  return readRows('Mitarbeiter', db.all<EmployeeRow>(`SELECT ${columns} FROM employees WHERE clientId = ? ORDER BY number`, [clientId]), (row) => toEmployee(row, withRetirement(paidHistory(db, row.id, (lists.get(row.id) ?? []).map(parse))), date))
    .filter((e) => isAsked(e, date, q.who))
}

export function employee(db: Db, clientId: number, id: number, date = today()): Employee {
  const row = db.one<EmployeeRow>(`SELECT ${columns} FROM employees WHERE id = ? AND clientId = ?`, [id, clientId])
  if (!row) throw new AppError('Diesen Mitarbeiter gibt es nicht.', undefined, 404)
  return toEmployee(row, changes(db, id), date)
}

/** All jobs of a signed-in person; one person may work for several clients. */
export const employeesOfUser = (db: Db, userId: number, date = today()): Employee[] =>
  db.all<EmployeeRow>(`SELECT ${columns} FROM employees WHERE userId = ? AND state = 'active' ORDER BY id`, [userId]).map((row) => toEmployee(row, changes(db, row.id), date))

export function linkUser(db: Db, clientId: number, employeeId: number, userId: number | null): void {
  employee(db, clientId, employeeId)
  db.update('employees', employeeId, { userId })
}

export const nextEmployeeNumber = (db: Db, clientId: number): number => (db.value<number>('SELECT MAX(number) FROM employees WHERE clientId = ?', [clientId]) ?? 0) + 1

const clean = <T extends object>(input: T): T => Object.fromEntries(Object.entries(input).map(([k, v]) => [k, typeof v === 'string' && v.trim() === '' && k !== 'personGroup' && k !== 'nationality' ? null : v])) as T

/** Recipients of a company pension have no working time, and who works by the job no weekly pattern. */
const rested = <T extends Partial<EmployeeRecord>>(input: T): T => (input.kind === 'companyPension' ? { ...input, week: [0, 0, 0, 0, 0, 0, 0] } : input.kind === 'casual' ? { ...input, week: [0, 0, 0, 0, 0, 0, 0], payKind: 'hourly', vacationDays: 0 } : input)

/** Name, e-mail and dates of the current record, for lists and joins. */
function refresh(db: Db, id: number) {
  const { firstName, lastName, email, start, end } = recordAt(changes(db, id), '9999-12-31')
  db.update('employees', id, { firstName, lastName, email, start, end })
}

/** The place of work stands in the notices as the employer, so it is one of the client. */
function checkSite(db: Db, clientId: number, site: string | null | undefined): void {
  if (site && !payrollSettings(db.one<Client>('SELECT * FROM clients WHERE id = ?', [clientId])!).sites.some((s) => s.number === site)) throw new AppError('Diese Betriebsstätte gibt es nicht. Bitte zuerst in den Lohn-Einstellungen eintragen.', 'site')
}
function checkKeys(e: EmployeeRecord): void {
  const wrong = keyProblem(e)
  if (wrong) throw new AppError(wrong.text, wrong.field)
  const casual = casualProblem(e)
  if (casual) throw new AppError(casual, 'personGroup')
}

export interface CreateOptions {
  number?: number
  state?: 'draft' | 'active'
  userId?: number | null
}
/** Adds an employee; the data apply from the first day of the employment. */
export function createEmployee(db: Db, clientId: number, input: RecordInput, o: CreateOptions = {}): number {
  const record = rested(zRecord.parse(clean(input)))
  if (record.end && record.end < record.start) throw new AppError('Das Ende liegt vor dem Beginn.', 'end')
  checkKeys(record)
  checkSite(db, clientId, record.site)
  checkPlace(db, clientId, record, record.start)
  const number = o.number ?? nextEmployeeNumber(db, clientId)
  if (db.value('SELECT id FROM employees WHERE clientId = ? AND number = ?', [clientId, number])) throw new AppError(`Die Personalnummer ${number} ist schon vergeben.`, 'number')
  return db.tx(() => {
    const createdAt = new Date().toISOString()
    const id = db.insert('employees', { clientId, number, state: o.state ?? 'active', firstName: record.firstName, lastName: record.lastName, email: record.email, start: record.start, end: record.end, createdAt, createdBy: o.userId })
    db.insert('employeeChanges', { employeeId: id, clientId, validFrom: record.start, patch: JSON.stringify(record), note: 'Angelegt', createdAt, createdBy: o.userId })
    recalcFrom(db, clientId, id, record.start, 'Neu angelegt')
    return id
  })
}

const isExit = (k: string) => (exitFields as readonly string[]).includes(k)
const isDated = (k: string) => (datedFields as readonly string[]).includes(k)
interface ChangeOptions {
  validFrom: string
  note?: string | null
  userId?: number | null
}
/** Stores new values from a day on. A day in a month that is already paid leads to a recalculation with the next run. */
export function changeEmployee(db: Db, clientId: number, id: number, input: Partial<EmployeeRecord>, o: ChangeOptions): void {
  const [others, exit, dated] = [(k: string) => !isExit(k) && !isDated(k), isExit, isDated].map((is) => Object.fromEntries(Object.entries(input).filter(([k, v]) => v !== undefined && is(k))) as Partial<EmployeeRecord>) as [Partial<EmployeeRecord>, Partial<EmployeeRecord>, Partial<EmployeeRecord>]
  db.tx(() => {
    if (Object.keys(others).length) store(db, clientId, id, others, o)
    if (Object.keys(exit).length) changeExit(db, clientId, id, exit, o)
    // Work across borders has its own dates: it is stored apart and holds for the whole history.
    if (Object.keys(dated).length) store(db, clientId, id, dated, o)
  })
}
/** An exit holds from the last day of the job, whatever day it is entered for: pay and notices follow it. The last entry counts, so what was entered before for later days makes way. */
function changeExit(db: Db, clientId: number, id: number, input: Partial<EmployeeRecord>, o: ChangeOptions): void {
  const last = recordAt(changes(db, id), '9999-12-31')
  const exit = { ...Object.fromEntries(exitFields.map((k) => [k, last[k] ?? null])), ...clean(input) } as Pick<EmployeeRecord, (typeof exitFields)[number]>
  if (exitFields.every((k) => exit[k] === (last[k] ?? null))) return
  const validFrom = [o.validFrom, exit.end ?? o.validFrom, last.end ?? o.validFrom].sort()[0]!
  for (const row of db.all<{ id: number; patch: string }>('SELECT id, patch FROM employeeChanges WHERE employeeId = ? AND validFrom > ?', [id, validFrom])) {
    const { end: _end, endReason: _reason, endGiven: _given, ...rest } = JSON.parse(row.patch) as Partial<EmployeeRecord>
    if (Object.keys(rest).length === 0) db.remove('employeeChanges', row.id)
    else db.update('employeeChanges', row.id, { patch: JSON.stringify(rest) })
  }
  store(db, clientId, id, exit, { ...o, validFrom })
}
function store(db: Db, clientId: number, id: number, input: Partial<EmployeeRecord>, o: ChangeOptions): void {
  db.tx(() => {
    const before = employee(db, clientId, id, o.validFrom)
    const patch = Object.fromEntries(Object.entries(rested(clean(input))).filter(([k, v]) => v !== undefined && JSON.stringify(v) !== JSON.stringify(before[k as keyof EmployeeRecord])))
    if (Object.keys(patch).length === 0) return
    const next = { ...before, ...patch } as Employee
    zRecord.parse(next)
    if (before.end && 'start' in patch && next.start > before.end) throw new AppError(`Das Arbeitsverhältnis ist am ${formatDate(before.end)} zu Ende gegangen. Für die Rückkehr bitte einen neuen Mitarbeiter anlegen: Der alte Zeitraum behält so seine Abrechnungen und Meldungen, die Beitragsgrenzen des Jahres zählen zusammen.`, 'start')
    if (next.end && next.end < next.start) throw new AppError('Das Ende liegt vor dem Beginn.', 'end')
    if ('site' in patch) checkSite(db, clientId, next.site)
    if ('personGroup' in patch || 'contributionGroup' in patch || 'kind' in patch) checkKeys(next)
    if (isCasual(next) !== isCasual(before) && o.validFrom > before.start) throw new AppError('Einzelne Einsätze und eine laufende Beschäftigung sind getrennte Arbeitsverhältnisse mit eigenen Meldungen. Bitte das alte mit dem Austritt beenden und für das neue einen Mitarbeiter anlegen: Die Beitragsgrenzen des Jahres zählen zusammen.', 'kind')
    checkPlace(db, clientId, next, o.validFrom)
    // The dates of the employment hold for the whole history.
    const first = db.value<string>('SELECT MIN(validFrom) FROM employeeChanges WHERE employeeId = ?', [id])!
    const validFrom = o.validFrom < first || 'start' in patch || Object.keys(patch).some(isDated) ? (next.start < first ? next.start : first) : o.validFrom
    // The record begins with the job: what held from its first day moves with it.
    if (validFrom < first) db.run('UPDATE employeeChanges SET validFrom = ? WHERE employeeId = ? AND validFrom = ?', [validFrom, id, first])
    const same = db.one<{ id: number; patch: string }>('SELECT id, patch FROM employeeChanges WHERE employeeId = ? AND validFrom = ? AND substr(createdAt, 1, 10) = ? ORDER BY id DESC LIMIT 1', [id, validFrom, new Date().toISOString().slice(0, 10)])
    if (same) db.update('employeeChanges', same.id, { patch: JSON.stringify({ ...JSON.parse(same.patch), ...patch }), note: o.note ?? undefined })
    else db.insert('employeeChanges', { employeeId: id, clientId, validFrom, patch: JSON.stringify(patch), note: o.note, createdAt: new Date().toISOString(), createdBy: o.userId })
    refresh(db, id)
    // The insurance number stands on the slip and changes no figure of it.
    if (Object.keys(patch).some((k) => k !== 'svNumber')) recalcFrom(db, clientId, id, paidSince(before, Object.keys(patch).some(isDated) ? datedFrom(before, next) : validFrom), o.note ?? 'Stammdaten geändert')
  })
}

/** Drops a change that was entered by mistake; the first one stays. */
export function removeChange(db: Db, clientId: number, id: number, changeId: number): void {
  db.tx(() => {
    employee(db, clientId, id)
    const list = changes(db, id)
    const index = list.findIndex((c) => c.id === changeId)
    if (index < 1) throw new AppError('Diese Änderung lässt sich nicht löschen.')
    db.remove('employeeChanges', changeId)
    refresh(db, id)
    recalcFrom(db, clientId, id, paidSince(recordAt(list, list[index]!.validFrom), list[index]!.validFrom), 'Änderung gelöscht')
  })
}

/** Remembers that paid months have to be calculated again. */
export function recalcFrom(db: Db, clientId: number, employeeId: number, date: string, reason: string): void {
  const month = date.slice(0, 7)
  const locked = db.value<string>("SELECT MIN(month) FROM payRuns WHERE clientId = ? AND status = 'locked' AND month >= ?", [clientId, month])
  if (locked) db.run('INSERT INTO payRecalc (clientId, employeeId, month, reason) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', [clientId, employeeId, locked, reason])
}

/** A month is closed once its run is locked; later changes go into the next run as a correction. */
export const isLocked = (db: Db, clientId: number, month: string): boolean => db.value("SELECT id FROM payRuns WHERE clientId = ? AND month = ? AND status = 'locked' LIMIT 1", [clientId, month]) !== null

/** What was paid with a month stays there. */
export function requireOpen(db: Db, clientId: number, month: string): void {
  if (isLocked(db, clientId, month)) throw new AppError(`Das ist mit ${formatMonth(month)} schon abgerechnet. Änderungen tragen Sie unter „Bewegungsdaten“ ein.`, 'month')
}

export interface MovementInput {
  employeeId: number
  /** "2026-12" */
  month: string
  /** Wage type, e.g. "1100" overtime, "7000" meal allowance. */
  nr: string
  /** Hours, days, kilometres. */
  quantity?: number | null
  /** Cents for one unit; missing: the hourly pay of the employee. */
  rate?: number | null
  /** Cents; wins over quantity × rate. */
  amount?: number | null
  cost?: string | null
  text?: string | null
  /** Lump sum of a pension: the day it was paid, when it was not the pay day. */
  paidOn?: string | null
  /** First and last day of a job of less than a week (source `job`). */
  day?: string | null
  until?: string | null
  source?: 'manual' | 'import' | 'hr' | 'travel' | 'job'
  /** Unique key of the source per client: "trip:12". The same ref replaces the movement, but never one of another month that is already paid. */
  ref?: string | null
  userId?: number | null
}
export interface Movement extends Required<Omit<MovementInput, 'userId'>> {
  id: number
  clientId: number
  createdAt: string
  createdBy: number | null
}

/** Hours, extra pay or a refund for one month. A month that is already paid gets it as a correction. */
export function addMovement(db: Db, clientId: number, m: MovementInput): number {
  return db.tx(() => {
    employee(db, clientId, m.employeeId)
    const { userId, ...row } = m
    const old = m.ref ? db.one<{ id: number; month: string }>('SELECT id, month FROM payMovements WHERE clientId = ? AND ref = ?', [clientId, m.ref]) : null
    if (old && old.month !== m.month) requireOpen(db, clientId, old.month)
    if (old) db.remove('payMovements', old.id)
    const id = db.insert('payMovements', { ...row, source: m.source ?? 'manual', clientId, createdAt: new Date().toISOString(), createdBy: userId })
    recalcFrom(db, clientId, m.employeeId, `${m.month}-01`, 'Bewegungsdaten geändert')
    return id
  })
}

export function removeMovement(db: Db, clientId: number, key: { id: number } | { ref: string }): void {
  const row = db.one<Movement>(`SELECT * FROM payMovements WHERE clientId = ? AND ${'id' in key ? 'id' : 'ref'} = ?`, [clientId, 'id' in key ? key.id : key.ref])
  if (!row) return
  db.remove('payMovements', row.id)
  recalcFrom(db, clientId, row.employeeId, `${row.month}-01`, 'Bewegungsdaten geändert')
}

export const movements = (db: Db, clientId: number, month: string, employeeId: number | null = null): Movement[] =>
  db.all<Movement>('SELECT * FROM payMovements WHERE clientId = $clientId AND month = $month AND ($employeeId IS NULL OR employeeId = $employeeId) ORDER BY employeeId, nr, id', { clientId, month, employeeId })

export interface AbsenceInput {
  employeeId: number
  kind: AbsenceKind
  /** What a sick note is for. */
  cause?: SickCause | null
  /** `ref` of the first sick note for the same illness; its name stays with the staff department. */
  sameRef?: string | null
  /** Last day with pay in sickness, when it is not what the law gives. */
  paidUntil?: string | null
  start: string
  end: string
  /** Working days, when they differ from the weekly pattern (half days). */
  days?: number | null
  note?: string | null
  /** Unique key of the source per client: "leave:33". The same ref replaces the absence. */
  ref?: string | null
  userId?: number | null
}
export interface Absence extends Required<Omit<AbsenceInput, 'userId'>> {
  id: number
  clientId: number
  createdAt: string
}

/** An absence that is certain (approved leave, sick note); payroll takes sick pay, unpaid days and maternity from it. */
export function setAbsence(db: Db, clientId: number, a: AbsenceInput): number {
  if (a.end < a.start) throw new AppError('Das Ende liegt vor dem Beginn.', 'end')
  return db.tx(() => {
    employee(db, clientId, a.employeeId)
    const { userId, ...row } = a
    const old = a.ref ? db.one<Absence>('SELECT * FROM payAbsences WHERE clientId = ? AND ref = ?', [clientId, a.ref]) : undefined
    const other = old && (Object.keys(row) as (keyof typeof row)[]).filter((k) => (row[k] ?? null) !== old[k])
    if (old && !other!.length) return old.id
    // Which child it was makes no difference to the pay.
    if (old?.kind === 'childSick' && other!.every((k) => k === 'sameRef')) {
      db.update('payAbsences', old.id, { sameRef: row.sameRef ?? null })
      return old.id
    }
    if (old) removeAbsence(db, clientId, { id: old.id })
    const id = db.insert('payAbsences', { ...row, clientId, createdAt: new Date().toISOString(), createdBy: userId })
    recalcFrom(db, clientId, a.employeeId, a.start, 'Fehlzeit geändert')
    return id
  })
}

export function removeAbsence(db: Db, clientId: number, key: { id: number } | { ref: string }): void {
  const row = db.one<Absence>(`SELECT * FROM payAbsences WHERE clientId = ? AND ${'id' in key ? 'id' : 'ref'} = ?`, [clientId, 'id' in key ? key.id : key.ref])
  if (!row) return
  db.remove('payAbsences', row.id)
  recalcFrom(db, clientId, row.employeeId, row.start, 'Fehlzeit geändert')
}

/** Absences that touch the time from `from` to `to`. */
export const absences = (db: Db, clientId: number, q: { from?: string; to?: string; employeeId?: number } = {}): Absence[] =>
  db.all<Absence>('SELECT * FROM payAbsences WHERE clientId = $clientId AND ($employeeId IS NULL OR employeeId = $employeeId) AND ($to IS NULL OR start <= $to) AND ($from IS NULL OR "end" >= $from) ORDER BY start, id', {
    clientId, employeeId: q.employeeId ?? null, from: q.from ?? null, to: q.to ?? null,
  })

export interface PayslipRow {
  id: number
  employeeId: number
  /** Month the pay is for, and the month it was paid with; they differ for corrections. */
  month: string
  payMonth: string
  gross: number
  net: number
  payout: number
  lockedAt: string | null
}
/** Locked pay slips, newest first: one for each run, with the sums of all months paid in it. */
export const payslips = (db: Db, clientId: number, employeeId: number | null = null): PayslipRow[] =>
  db.all<PayslipRow>(
    `SELECT s.id, s.employeeId, MAX(s.month) AS month, s.payMonth, SUM(s.gross) AS gross, SUM(s.net) AS net, SUM(s.payout) AS payout, r.lockedAt FROM payslips s JOIN payRuns r ON r.id = s.runId
     WHERE s.clientId = $clientId AND r.status = 'locked' AND ($employeeId IS NULL OR s.employeeId = $employeeId) GROUP BY s.runId, s.employeeId ORDER BY s.payMonth DESC, s.id DESC`,
    { clientId, employeeId },
  )

/** The PDF of a pay slip with the corrections paid with it. */
export function payslipFile(db: Db, clientId: number, id: number): Promise<{ name: string; bytes: Uint8Array }> {
  return payslipPdf(db, clientId, id)
}

export interface EmployeeDocument extends DocumentRow {
  employeeId: number
  folder: string
  /** The employee sees it in the self-service. */
  visible: number
  expires: string | null
}
export const employeeFolders = ['Vertrag', 'Bewerbung', 'Bescheinigungen', 'Krankmeldungen', 'Lohn', 'Sonstiges'] as const

export function addEmployeeDocument(db: Db, clientId: number, d: { employeeId: number; folder: string; visible?: boolean; expires?: string | null; file: Omit<NewDocument, 'clientId'> }): number {
  return db.tx(() => {
    employee(db, clientId, d.employeeId)
    const documentId = saveDocument(db, { kind: 'payroll', status: 'filed', ...d.file, clientId })
    db.insert('employeeDocuments', { employeeId: d.employeeId, clientId, documentId, folder: d.folder, visible: d.visible ?? false, expires: d.expires })
    return documentId
  })
}
/** With a user: only what this person may open. */
export const employeeDocuments = (db: Db, clientId: number, employeeId: number, userId?: number): EmployeeDocument[] =>
  db.all<EmployeeDocument>(`SELECT d.*, e.employeeId, e.folder, e.visible, e.expires FROM employeeDocuments e JOIN documents d ON d.id = e.documentId WHERE e.clientId = ? AND e.employeeId = ? AND d.deletedAt IS NULL AND ${userId === undefined ? 'TRUE' : openTo(userId)} ORDER BY d.createdAt DESC`, [clientId, employeeId])

/** Checks that the document sits in this employee's file, and loads it. */
export function employeeDocument(db: Db, clientId: number, employeeId: number, documentId: number): DocumentRow {
  if (!db.value('SELECT id FROM employeeDocuments WHERE clientId = ? AND employeeId = ? AND documentId = ?', [clientId, employeeId, documentId])) throw new AppError('Dieses Dokument gibt es nicht.', undefined, 404)
  return getDocument(db, clientId, documentId)
}

export interface MonthlyCost {
  employeeId: number
  month: string
  gross: number
  /** Gross and everything the employer pays on top. */
  cost: number
}
/** What each person cost in the locked months of a year, corrections included. */
export const monthlyCosts = (db: Db, clientId: number, year: number): MonthlyCost[] =>
  db.all<MonthlyCost>(
    `SELECT s.employeeId, s.month, SUM(s.gross) AS gross, SUM(s.cost) AS cost FROM payslips s JOIN payRuns r ON r.id = s.runId
     WHERE s.clientId = ? AND r.status = 'locked' AND substr(s.month, 1, 4) = ? GROUP BY s.employeeId, s.month ORDER BY s.month, s.employeeId`,
    [clientId, String(year)],
  )

export interface LockedSlip {
  employeeId: number
  /** Personalnummer. */
  number: number
  month: string
  payMonth: string
  payDate: string
  lockedAt: string
  slip: Slip
  /** What was paid before, when the slip is a correction. */
  before: Slip | null
}
/** Every locked pay slip whose month, run or payday lies between two months, in the order they were paid. */
export const lockedSlips = (db: Db, clientId: number, from: string, to: string): LockedSlip[] =>
  readRows('Lohnabrechnung', db.all<Omit<LockedSlip, 'slip' | 'before'> & { data: string; old: string | null }>(
      `SELECT s.employeeId, e.number, s.month, s.payMonth, r.payDate, r.lockedAt, s.data, b.data AS old FROM payslips s JOIN payRuns r ON r.id = s.runId JOIN employees e ON e.id = s.employeeId LEFT JOIN payslips b ON b.id = s.replaces
       WHERE s.clientId = $clientId AND r.status = 'locked' AND (s.month BETWEEN $from AND $to OR s.payMonth BETWEEN $from AND $to OR substr(r.payDate, 1, 7) BETWEEN $from AND $to) ORDER BY s.payMonth, r.no, e.number, s.month`,
      { clientId, from, to }),
    ({ data, old, ...r }) => ({ ...r, slip: JSON.parse(data) as Slip, before: old ? (JSON.parse(old) as Slip) : null }))

/** Years with submitted social security notices, newest first. The employee gets those marked `complete`. */
export const socialCertificates = (db: Db, clientId: number, employeeId: number | null = null) => socialCertificateRows(db, clientId, employeeId)

/** The PDF with everything reported for a person in a year (§ 28a Abs. 5 SGB IV). */
export function socialCertificateFile(db: Db, clientId: number, employeeId: number, year: number): Promise<{ name: string; bytes: Uint8Array }> {
  return certificateFile(db, clientId, employeeId, year)
}
