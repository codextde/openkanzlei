import { type IsoDate, today } from '../../../core/dates.ts'
import { fullName } from '../../../core/payroll/record.ts'
import type { AnswerData, AnswerFile, SvAnswer } from '../../../core/payroll/svAnswers.ts'
import { writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { decisionOf, type Option, viewOf } from './answerViews.ts'
import { type Employee, employees } from './service.ts'
import { payrollSettings } from './settings.ts'
import { readStored, zAnswer } from './stored.ts'
import { type SentRecord, sentRecords } from './svSent.ts'

/** Answers of the insurers and offices, read from their files and kept until somebody has decided on them. */

export type StoredAnswer = AnswerData & Pick<SvAnswer, 'sender' | 'person'> & { created: IsoDate }
export interface AnswerRow {
  id: number
  key: string
  employeeId: number | null
  reference: string | null
  /** taken: its content went into the program; noted: read, nothing changed. */
  state: 'open' | 'taken' | 'noted'
  createdAt: string
  doneAt: string | null
  /** Null when an import brought something broken. */
  data: StoredAnswer | null
}
export type ReadAnswer = AnswerRow & { data: StoredAnswer }
const isRead = (r: AnswerRow): r is ReadAnswer => r.data !== null
const columns = 'id, key, employeeId, reference, state, data, createdAt, doneAt'
const parse = (r: Omit<AnswerRow, 'data'> & { data: string }): AnswerRow => ({ ...r, data: readStored(zAnswer, r.data) })
export const answerRows = (db: Db, clientId: number): AnswerRow[] =>
  db.all<Omit<AnswerRow, 'data'> & { data: string }>(`SELECT ${columns} FROM payAnswers WHERE clientId = ? ORDER BY state = 'open' DESC, id DESC LIMIT 300`, [clientId]).map(parse)
function answerRow(db: Db, clientId: number, id: number): AnswerRow {
  const row = db.one<Omit<AnswerRow, 'data'> & { data: string }>(`SELECT ${columns} FROM payAnswers WHERE id = ? AND clientId = ?`, [id, clientId])
  if (!row) throw new AppError('Diese Rückmeldung gibt es nicht.', undefined, 404)
  return parse(row)
}

const plain = (s: string | null) => (s ?? '').normalize('NFD').replace(/[^A-Za-z]/g, '').toLowerCase()
/** The person an answer is about: by our record, by the insurance number, by the personnel number or the day of birth together with the name. */
function personOf(staff: Employee[], a: SvAnswer, sent: SentRecord | undefined): Employee | undefined {
  const { number, svNumber, lastName, firstName, birthDate } = a.person
  const named = (e: Employee) => !lastName || plain(e.lastName).endsWith(plain(lastName)) || (e.birthName !== null && plain(e.birthName).endsWith(plain(lastName)))
  return (
    staff.find((e) => e.number === sent?.about?.number) ??
    (svNumber ? staff.find((e) => e.svNumber === svNumber) : undefined) ??
    staff.find((e) => number !== null && String(e.number) === number.replace(/^0+/, '') && named(e)) ??
    (birthDate ? staff.find((e) => e.birthDate === birthDate && named(e) && plain(e.firstName).startsWith(plain(firstName).slice(0, 3))) : undefined) ??
    (a.data.kind === 'pension' ? staff.find((e) => a.data.kind === 'pension' && e.pension?.list.some((p) => p.ref === (a.data as { pension: string }).pension) && named(e)) : undefined)
  )
}

export interface Imported {
  added: number
  /** Read before. */
  known: number
  /** For other firms. */
  others: number
  /** Records of the file that say nothing back. */
  silent: number
  accepted: string[]
  breaches: string[]
}
/** Keeps the answers for this client. Nothing else changes: each one waits for a decision. */
export function importAnswers(db: Db, client: Client, file: AnswerFile, userId: number): Imported {
  const { companyNumber, payerNumber } = payrollSettings(client)
  const own = new Set([companyNumber, payerNumber].filter(Boolean))
  const sent = new Map(sentRecords(db, client.id).map((r) => [r.id, r]))
  const staff = employees(db, client.id, { who: 'active', date: '9999-12-31' })
  /** Our file by its number; the office it went to tells two procedures apart. */
  const fileOf = (number: number | null) => {
    const list = number ? db.all<{ title: string; receiver: string }>("SELECT procedure || ' ' || number AS title, receiver FROM payFiles WHERE clientId = ? AND sender = ? AND number = ? ORDER BY id DESC", [client.id, file.receiver, number]) : []
    return list.find((f) => f.receiver === file.sender) ?? list[0]
  }
  const createdAt = new Date().toISOString()
  const result: Imported = { added: 0, known: 0, others: 0, silent: file.other, accepted: file.accepted.filter((n) => fileOf(n)).map((n) => `Datei Nummer ${n} ist angekommen.`), breaches: file.breaches }
  db.tx(() => {
    for (const a of file.answers) {
      // The insurer takes an answer back: it names only that one.
      const before = a.data.kind === 'sickNote' && a.data.of ? db.one<{ employeeId: number | null; reference: string | null }>('SELECT employeeId, reference FROM payAnswers WHERE clientId = ? AND key = ?', [client.id, `sickNote:${a.data.of}`]) : null
      const record = a.reference ? sent.get(a.reference) : undefined
      const mine = before || record || (a.company !== null && own.has(a.company)) || (a.data.kind === 'error' && !a.reference && fileOf(a.data.file))
      if (!mine) {
        result.others += 1
        continue
      }
      const known = db.one<{ id: number; state: AnswerRow['state']; data: string }>('SELECT id, state, data FROM payAnswers WHERE clientId = ? AND key = ?', [client.id, a.key])
      if (known && readStored(zAnswer, known.data)) {
        result.known += 1
        continue
      }
      const row = { kind: a.data.kind, employeeId: before?.employeeId ?? personOf(staff, a, record)?.id ?? null, reference: before?.reference ?? a.reference, data: JSON.stringify({ ...a.data, created: a.created ?? today(), sender: a.sender, person: a.person }) }
      // What was taken over stays so, only its content comes back.
      const taken = known?.state === 'taken'
      if (known) db.update('payAnswers', known.id, taken ? row : { ...row, state: 'open', doneAt: null, doneBy: null })
      else db.insert('payAnswers', { ...row, clientId: client.id, key: a.key, createdAt, createdBy: userId })
      result[taken ? 'known' : 'added'] += 1
    }
  })
  return result
}

const contextOf = <R extends AnswerRow>(db: Db, client: Client, row: R, staff: Map<number, Employee>, sent: Map<string, SentRecord>, userId: number | null) => ({
  db, client, row, userId, employee: row.employeeId === null ? null : (staff.get(row.employeeId) ?? null), sent: row.reference ? (sent.get(row.reference) ?? null) : null,
})
const sources = (db: Db, clientId: number) => [new Map(employees(db, clientId, { who: 'active', date: '9999-12-31' }).map((e) => [e.id, e])), new Map(sentRecords(db, clientId).map((r) => [r.id, r]))] as const

export interface AnswerView extends Pick<AnswerRow, 'id' | 'state' | 'employeeId'> {
  who: string
  /** Speaks of a person, so somebody has to be found for it. */
  personal: boolean
  title: string
  day: IsoDate
  facts: [string, string][]
  hint: string | null
  options: Omit<Option, 'run'>[]
}
export function answerViews(db: Db, client: Client): AnswerView[] {
  const rows = answerRows(db, client.id)
  if (!rows.length) return []
  const [staff, sent] = sources(db, client.id)
  return rows.map((row) => {
    const context = contextOf(db, client, row, staff, sent, null)
    const { employee, sent: about } = context
    if (!isRead(row)) return { id: row.id, state: row.state, employeeId: row.employeeId, who: employee ? fullName(employee) : (about?.who ?? client.name), personal: false, title: 'Rückmeldung nicht lesbar', day: row.createdAt.slice(0, 10), facts: [], hint: 'Der Inhalt ist beschädigt. Bitte die Datei der Annahmestelle noch einmal einlesen.', options: [] }
    const view = viewOf({ ...context, row })
    const { firstName, lastName } = row.data.person
    return {
      id: row.id, state: row.state, employeeId: row.employeeId, who: employee ? fullName(employee) : [firstName, lastName].filter(Boolean).join(' ') || about?.who || client.name,
      personal: row.data.kind !== 'firm' && (row.data.kind !== 'error' || lastName !== null), title: view.title, day: row.data.created, facts: view.facts, hint: view.hint, options: row.state === 'open' ? view.options.map(({ key, label }) => ({ key, label })) : [],
    }
  })
}

/** What the user chose for one answer; `null`: read and nothing to change. */
export function decideAnswer(db: Db, client: Client, id: number, option: string | null, userId: number): void {
  const row = answerRow(db, client.id, id)
  if (row.state !== 'open') throw new AppError('Diese Rückmeldung ist schon erledigt.')
  const [staff, sent] = sources(db, client.id)
  db.tx(() => {
    if (option !== null) {
      if (!isRead(row)) throw new AppError('Diese Rückmeldung ist nicht lesbar. Bitte die Datei noch einmal einlesen.')
      const chosen = viewOf(contextOf(db, client, row, staff, sent, userId)).options.find((o) => o.key === option)
      if (!chosen) throw new AppError('Das geht nicht mehr, der Vorgang hat sich inzwischen geändert.')
      chosen.run()
    }
    // The certificates lie in the documents of the person from now on.
    const data = row.data?.kind === 'a1' && option !== null ? JSON.stringify({ ...row.data, papers: [] }) : undefined
    db.update('payAnswers', id, { state: option === null ? 'noted' : 'taken', data, doneAt: new Date().toISOString(), doneBy: userId })
    writeAudit(db, userId, client.id, option === null ? 'done' : 'adopt', 'payAnswer', id, { key: row.key, option })
  })
}
export function assignAnswer(db: Db, client: Client, id: number, employeeId: number): void {
  const row = answerRow(db, client.id, id)
  if (row.state !== 'open') throw new AppError('Diese Rückmeldung ist schon erledigt.')
  if (!employees(db, client.id, { who: 'active' }).some((e) => e.id === employeeId)) throw new AppError('Diesen Mitarbeiter gibt es nicht.', 'employeeId')
  db.update('payAnswers', id, { employeeId })
}

/** Last decision of the insurers on each refund, by personnel number, kind and month of the claim. */
export function refundDecisions(db: Db, clientId: number): Map<string, 'full' | 'part' | 'none'> {
  const sent = new Map(sentRecords(db, clientId, 'refund').map((r) => [r.id, r.about]))
  const result = new Map<string, 'full' | 'part' | 'none'>()
  for (const { reference, data } of db.all<{ reference: string; data: string }>("SELECT reference, data FROM payAnswers WHERE clientId = ? AND kind = 'refund' AND reference IS NOT NULL ORDER BY id", [clientId])) {
    const about = sent.get(reference)
    const d = readStored(zAnswer, data)
    if (!about || d?.kind !== 'refund') continue
    const key = [about.number, about.key, about.month].join(':')
    if (d.withdrawn) result.delete(key)
    else result.set(key, decisionOf(d))
  }
  return result
}
