import { createHash } from 'node:crypto'
import { type IsoDate, localDay, today } from '../../../core/dates.ts'
import { fullName } from '../../../core/payroll/record.ts'
import type { AnswerData, AnswerFile, SvAnswer } from '../../../core/payroll/svAnswers.ts'
import { writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { isPdf, type Option } from './answerParts.ts'
import { decisionOf, viewOf } from './answerViews.ts'
import { settledChildren } from './childItems.ts'
import { refreshNotices } from './notices.ts'
import { prepareAnswer } from './payDataAnswers.ts'
import { employerNumbers, reportNumbers } from './reportNumbers.ts'
import { type Employee, employees } from './service.ts'
import { readStored, zAnswer } from './stored.ts'
import { type FileProcedure, fileProcedures } from './svFiles.ts'
import { claimedAmounts, type SentRecord, writtenRecords } from './svSent.ts'
import { aboutFile, refuseSending } from './transport/assign.ts'
import { freeRecord } from './transport/records.ts'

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

/** At most this much of papers waits in the open answers of a client, as characters. */
const mostPapers = 50_000_000
/** Papers go beside the answer; in it an empty text stands for each. */
function apart(data: AnswerData): { data: AnswerData; papers: string[] } {
  if (data.kind !== 'a1' && data.kind !== 'clearance' && data.kind !== 'audit') return { data, papers: [] }
  const papers = (data.kind === 'audit' ? [data.paper ?? ''] : data.papers).filter(isPdf)
  return { data: data.kind === 'audit' ? { ...data, paper: papers.length ? '' : null } : { ...data, papers: papers.map(() => '') }, papers }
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
/** What an answer says, without its day and the papers that may lie in the documents already. */
const gist = (a: StoredAnswer): string => JSON.stringify({ ...a, created: undefined, papers: undefined, paper: undefined }, (_, v: unknown) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => x.localeCompare(y))) : v))

/** Keeps the answers for this client, each waits for a decision. Only what an office refused changes at once: it is open again. `certain`: somebody has found out before that they are for this client. */
export function importAnswers(db: Db, client: Client, file: AnswerFile, userId: number, o: { trackingId?: string; certain?: boolean } = {}): Imported {
  const own = new Set(employerNumbers(client))
  // The fund names the account of the firm with it.
  const accounts = new Set(reportNumbers(client).account)
  const written = new Map(writtenRecords(db, client.id).map((r) => [r.id, r]))
  const staff = employees(db, client.id, { who: 'active', date: '9999-12-31' })
  /** Our file by its number, also one that went another way. */
  const isOurs = (number: number | null, mark: string | null) =>
    number !== null && db.all<{ procedure: FileProcedure }>('SELECT procedure FROM payFiles WHERE clientId = ? AND sender = ? AND number = ? AND receiver = ?', [client.id, file.receiver, number, file.sender]).some((f) => mark === null || fileProcedures[f.procedure]?.mark === mark)
  // What an office has sent over the communication server is taken in any case.
  const byHand = o.trackingId === undefined && !o.certain
  let room = mostPapers - (byHand ? (db.value<number>('SELECT SUM(length(papers)) FROM payAnswers WHERE clientId = ?', [client.id]) ?? 0) : 0)
  let missing = false
  const refused = new Set<number>()
  const createdAt = new Date().toISOString()
  const result: Imported = { added: 0, known: 0, others: 0, silent: file.other, accepted: file.accepted.filter((n) => isOurs(n, null)).map((n) => `Datei Nummer ${n} ist angekommen.`), breaches: file.breaches }
  db.tx(() => {
    for (const a of file.answers) {
      // The insurer takes an answer back: it names only that one.
      const before = a.data.kind === 'sickNote' && a.data.of ? db.one<{ employeeId: number | null; reference: string | null }>("SELECT employeeId, reference FROM payAnswers WHERE clientId = $clientId AND (key = $key OR substr(key, 1, length($key) + 1) = $key || '#') ORDER BY id DESC", { clientId: client.id, key: `sickNote:${a.data.of}` }) : null
      const record = a.reference ? written.get(a.reference) : undefined
      const sending = aboutFile(db, file, a, o.trackingId ?? '', client.id)
      const mine = o.certain || before || record || sending?.clientId === client.id || (a.company !== null && (a.data.kind === 'fund' ? accounts : own).has(a.company)) || (a.data.kind === 'error' && !a.reference && isOurs(a.data.file, a.mark))
      if (!mine) {
        result.others += 1
        continue
      }
      const { data: said, papers } = apart(a.data)
      const data = said.kind === 'audit' && papers.length && sending ? { ...said, books: sending.procedure === 'auditBooks' } : said
      const reference = before?.reference ?? a.reference ?? (a.data.kind === 'audit' && sending ? db.value<string>('SELECT record FROM svSent WHERE sendingId = ? ORDER BY id', [sending.id]) : null)
      const content: StoredAnswer = { ...data, created: a.created ?? today(), sender: a.sender, person: a.person }
      const row = { kind: data.kind, employeeId: before?.employeeId ?? personOf(staff, a, record)?.id ?? null, reference, data: JSON.stringify(content), papers: papers.length ? JSON.stringify(papers) : null }
      // Some offices use an id twice. Another content is another answer.
      const find = (key: string) => db.one<{ id: number; state: AnswerRow['state']; data: string }>('SELECT id, state, data FROM payAnswers WHERE clientId = ? AND key = ?', [client.id, key])
      const other = `${a.key}#${createHash('sha1').update(gist(content)).digest('hex').slice(0, 12)}`
      const first = find(a.key)
      const stored = first && readStored(zAnswer, first.data)
      const key = stored && gist(stored) !== gist(content) ? other : a.key
      const known = key === other ? find(other) : first
      if (known && readStored(zAnswer, known.data)) {
        result.known += 1
        continue
      }
      room -= row.papers?.length ?? 0
      if (byHand && room < 0) throw new AppError('In den offenen Rückmeldungen liegen schon zu viele Dokumente. Bitte zuerst die offenen Rückmeldungen ablegen oder erledigen.')
      // What was taken over stays so, only its content comes back.
      const taken = known?.state === 'taken'
      if (known) db.update('payAnswers', known.id, taken ? { ...row, papers: null } : { ...row, state: 'open', doneAt: null, doneBy: null })
      // An answer for everybody in the firm: only what differs waits for a decision.
      else db.insert('payAnswers', { ...row, clientId: client.id, key, createdAt, createdBy: userId, ...(data.kind === 'children' && settledChildren(db, data, record, staff.find((e) => e.id === row.employeeId)) ? { state: 'noted', doneAt: createdAt } : {}) })
      result[taken ? 'known' : 'added'] += 1
      const someone = staff.find((e) => e.id === row.employeeId)
      if (data.kind === 'payData' && someone && !taken && prepareAnswer(db, client, key, data, someone, userId)) missing = true
      if (data.kind === 'fund' && data.result === 'refused' && !taken && record) {
        if (!data.all) freeRecord(db, client.id, record.id)
        // The whole file came back: once is enough, however many records say so.
        else if (!refused.has(record.fileId)) for (const r of written.values()) if (r.fileId === record.fileId) freeRecord(db, client.id, r.id)
        if (data.all) refused.add(record.fileId)
      }
      if (data.kind !== 'error' || taken) continue
      if (a.reference) freeRecord(db, client.id, a.reference)
      else if (sending) refuseSending(db, sending, { text: `Abgelehnt: ${data.errors.map((e) => [e.text, e.code && `(${e.code})`].filter(Boolean).join(' ')).join(' ')}`, userId })
    }
    if (missing) refreshNotices(db, client)
  })
  return result
}

const contextOf = <R extends AnswerRow>(db: Db, client: Client, row: R, staff: Map<number, Employee>, sent: Map<string, SentRecord>, userId: number | null) => ({
  db, client, row, userId, employee: row.employeeId === null ? null : (staff.get(row.employeeId) ?? null), sent: row.reference ? (sent.get(row.reference) ?? null) : null,
})
const sources = (db: Db, clientId: number) => [new Map(employees(db, clientId, { who: 'active', date: '9999-12-31' }).map((e) => [e.id, e])), new Map(writtenRecords(db, clientId).map((r) => [r.id, r]))] as const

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
    if (!isRead(row)) return { id: row.id, state: row.state, employeeId: row.employeeId, who: employee ? fullName(employee) : (about?.who ?? client.name), personal: false, title: 'Rückmeldung nicht lesbar', day: localDay(row.createdAt), facts: [], hint: 'Der Inhalt ist beschädigt. Bitte die Datei der Annahmestelle noch einmal einlesen.', options: [] }
    const view = viewOf({ ...context, row })
    const { firstName, lastName } = row.data.person
    return {
      id: row.id, state: row.state, employeeId: row.employeeId, who: employee ? fullName(employee) : [firstName, lastName].filter(Boolean).join(' ') || about?.who || client.name,
      personal: !['firm', 'audit', 'accident', 'clearance'].includes(row.data.kind) && !(row.data.kind === 'insurer' && row.data.reason === '06') && (row.data.kind !== 'error' || lastName !== null), title: view.title, day: row.data.created, facts: view.facts, hint: view.hint, options: row.state === 'open' ? view.options.map(({ key, label }) => ({ key, label })) : [],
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
    // The papers lie in the documents from now on, or nobody wants them.
    const data = row.data?.kind === 'a1' || row.data?.kind === 'clearance' ? JSON.stringify({ ...row.data, papers: [] }) : row.data?.kind === 'audit' ? JSON.stringify({ ...row.data, paper: null }) : undefined
    db.update('payAnswers', id, { state: option === null ? 'noted' : 'taken', data, papers: null, doneAt: new Date().toISOString(), doneBy: userId })
    writeAudit(db, userId, client.id, option === null ? 'done' : 'adopt', 'payAnswer', id, { key: row.key, option })
  })
}
export function assignAnswer(db: Db, client: Client, id: number, employeeId: number, userId: number): void {
  const row = answerRow(db, client.id, id)
  if (row.state !== 'open') throw new AppError('Diese Rückmeldung ist schon erledigt.')
  const person = employees(db, client.id, { who: 'active' }).find((e) => e.id === employeeId)
  if (!person) throw new AppError('Diesen Mitarbeiter gibt es nicht.', 'employeeId')
  db.update('payAnswers', id, { employeeId })
  if (row.data?.kind === 'payData' && prepareAnswer(db, client, row.key, row.data, person, userId)) refreshNotices(db, client)
}

/** Last decision of the insurers on each refund, by personnel number, kind and month of the claim. */
export function refundDecisions(db: Db, clientId: number): Map<string, 'full' | 'part' | 'none'> {
  const answers = db.all<{ reference: string; data: string }>("SELECT reference, data FROM payAnswers WHERE clientId = ? AND kind = 'refund' AND reference IS NOT NULL ORDER BY id", [clientId])
  if (!answers.length) return new Map()
  const answered = new Set(answers.map((a) => a.reference))
  const list = writtenRecords(db, clientId, 'refund').filter((r) => answered.has(r.id))
  const [sent, claimed] = [new Map(list.map((r) => [r.id, r.about])), claimedAmounts(db, list)]
  const result = new Map<string, 'full' | 'part' | 'none'>()
  for (const { reference, data } of answers) {
    const about = sent.get(reference)
    const d = readStored(zAnswer, data)
    if (!about || d?.kind !== 'refund') continue
    // Files of earlier versions name only the month.
    const key = [about.number, about.key, about.month, about.start ?? ''].join(':')
    if (d.withdrawn) result.delete(key)
    else result.set(key, decisionOf(d, claimed.get(reference)))
  }
  return result
}
