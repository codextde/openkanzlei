import { randomUUID } from 'node:crypto'
import { zipSync } from 'fflate'
import pkg from '../../../../../package.json' with { type: 'json' }
import { formatDate, localTime, today } from '../../../../core/dates.ts'
import { checkEubp } from '../../../../core/payroll/eubpFormat.ts'
import { latin1Bytes } from '../../../../core/payroll/recordFormat.ts'
import type { FundRecordName } from '../../../../core/payroll/fundRecord.ts'
import { checkSvFile } from '../../../../core/payroll/svRecords.ts'
import { checkXmlFile, type XmlProcedure, xmlProcedures } from '../../../../core/payroll/svXml.ts'
import { pack } from '../../../../core/payroll/transport/cms.ts'
import { ExtraError, type Flag, type Head, isError, sendMessage } from '../../../../core/payroll/transport/extra.ts'
import { fileName, orderRecord, transferName } from '../../../../core/payroll/transport/orderRecord.ts'
import { type AuditProcedure, type Server, servers, wayOf, withApproval } from '../../../../core/payroll/transport/procedures.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client } from '../../../module.ts'
import { writeAudit } from '../../../access.ts'
import { eubpSettings } from '../eubp.ts'
import { unconfirmedBackup } from '../fileNumbers.ts'
import { type FileContent, readStored, zAbout, zFileContent } from '../stored.ts'
import { type About, isAudit } from '../svSent.ts'
import { type FileProcedure, svGroups, svItems } from '../svFiles.ts'
import { markOf } from './assign.ts'
import { mustBeExpected } from './audit.ts'
import { NotSent, talk } from './post.ts'
import { closeRecords, freeRecord, freezeRecords, wayBack } from './records.ts'
import { repeatFrom } from '../sickNoteItems.ts'
import { addressOf, identity, missingFor, ownerOf, receiverCertificate, transportSettings } from './setup.ts'

interface FileRow {
  id: number
  sender: string
  procedure: string
  receiver: string
  number: number
  content: string
  text: string
  createdAt: string
  month: string | null
}
function fileOf(db: Db, clientId: number, id: number): FileRow & { procedure: FileProcedure | AuditProcedure; list: FileContent } {
  const row = db.one<FileRow>('SELECT id, sender, procedure, receiver, number, content, text, createdAt, month FROM payFiles WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Datei gibt es nicht.', undefined, 404)
  const list = readStored(zFileContent, row.content)
  if (!markOf(row.procedure) || !list) throw new AppError('Diese Datei ist nicht lesbar. Bitte neu schreiben.')
  return { ...row, procedure: row.procedure as FileProcedure | AuditProcedure, list }
}
export const head = (server: Server, sender: string, test: boolean): Head => ({ server, sender, test, request: randomUUID(), created: localTime(), product: `OpenKanzlei ${pkg.version}` })
export const words = (flags: Flag[]): string => flags.map((f) => `${f.text} (${f.code})`).join(' ')

/** The file signed and encrypted for its receiver, with everything the way needs to know. */
function packed(db: Db, client: Client, id: number) {
  const f = fileOf(db, client.id, id)
  const owner = ownerOf(db, client)
  const s = transportSettings(db)
  const way = wayOf(f.procedure, f.receiver)
  if (way.code === 'DUA' && f.list.some((r) => r.about?.what === 'number')) throw new AppError('Abfragen der Versicherungsnummer gehen inzwischen in einer eigenen Datei hinaus. Bitte neu schreiben.')
  if (!f.sender) throw new AppError('Diese Datei stammt aus einer anderen Installation. Bitte neu schreiben.')
  if (f.sender !== owner.number) throw new AppError(`Diese Datei nennt den Absender ${f.sender}, eingestellt ist ${owner.number}. Bitte neu schreiben.`)
  const by = identity(db, owner)
  if (!by) throw new AppError(`Für den Absender ${owner.number} gibt es kein gültiges Zertifikat.`)
  const receiver = receiverCertificate(db, f.receiver)
  const approved = Boolean(s.product && s.modification)
  if (f.procedure === 'fund' && approved && !s.fund) throw new AppError('SOKA-BAU nimmt Dateien nur mit der Softwarenummer an, die sie für das Programm vergibt. Ein Administrator trägt sie unter „Senden“ ein.')
  const text = approved ? withApproval(f.text, s) : f.text
  const plain = latin1Bytes(text)
  const mark = `${s.test || !approved ? 'T' : 'E'}${way.code}0`
  return { f, s, way, by, mark, text, plainSize: plain.length, name: fileName({ mark, file: f.number }), data: pack(plain, by, receiver) }
}

/** Notices, statements, certificates and claims can change after their file was written, or be handed in somewhere else. */
const followed = new Set(['notice', 'statement', 'claim', 'request', 'pension', 'shortTime', 'fund'])
function mustBeCurrent(db: Db, client: Client, f: ReturnType<typeof fileOf>): void {
  const list = f.list.filter((r) => r.about && followed.has(r.about.what))
  if (!list.length) return
  const again = 'Bitte die Datei neu schreiben.'
  if (!f.month) throw new AppError(`Diese Datei ist mit einer älteren Version geschrieben. ${again}`)
  const items = svItems(db, client, f.month, f.createdAt).filter((i) => i.procedure === f.procedure && i.receiver === f.receiver)
  const gone = list.find((r) => !items.some((i) => i.id === r.id))
  if (gone) throw new AppError(`${gone.who}, ${gone.title}: inzwischen abgegeben oder zurückgenommen. ${again}`)
  if (list.length < f.list.length) return
  const [now] = svGroups(db, client, items.filter((i) => list.some((r) => r.id === i.id)), f.createdAt, { procedure: f.procedure as FileProcedure, receiver: f.receiver }, f.number)
  if (now?.text !== f.text) throw new AppError(`Die Angaben haben sich geändert, seit diese Datei geschrieben wurde. ${again}`)
}
/** The same record never goes out twice, and no statement before the one it builds on is settled. */
function mustBeNew(db: Db, clientId: number, f: ReturnType<typeof fileOf>): void {
  const live = db.one<{ state: string; createdAt: string }>("SELECT state, createdAt FROM svSendings WHERE fileId = ? AND test = 0 AND state <> 'refused'", [f.id])
  if (live) throw new AppError(live.state === 'accepted' ? `Diese Datei ist schon am ${formatDate(live.createdAt.slice(0, 10))} gesendet.` : 'Diese Datei ist unterwegs. Bitte zuerst klären, ob sie angekommen ist.')
  const sent = db.all<{ record: string; createdAt: string; state: string; insurer: string | null; month: string | null }>(
    "SELECT r.record, s.createdAt, s.state, json_extract(r.about, '$.key') AS insurer, json_extract(r.about, '$.month') AS month FROM svSent r JOIN svSendings s ON s.id = r.sendingId WHERE r.clientId = ? AND s.test = 0 AND s.state <> 'refused'", [clientId])
  for (const { id, who, title, about: a } of f.list) {
    const before = sent.find((x) => x.record === id)
    if (before) throw new AppError(`${who}, ${title}: schon am ${formatDate(before.createdAt.slice(0, 10))} gesendet.`)
    if (a?.what === 'statement' && sent.some((x) => x.state === 'sending' && x.insurer === a.key && x.month! < a.month!)) throw new AppError(`${who}: Ein früherer Beitragsnachweis ist noch ungeklärt. Bitte zuerst klären, ob er angekommen ist.`)
  }
}
/** The file as it goes out, once everything is set up and in order. */
function checked(db: Db, client: Client, id: number): ReturnType<typeof packed> {
  const missing = missingFor(db, client)
  if (missing.length) throw new AppError(`Senden geht noch nicht. Es fehlt: ${missing.join(', ')}.`)
  const p = packed(db, client, id)
  const backup = p.s.test ? null : unconfirmedBackup(db)
  if (backup) throw new AppError(`Diese Daten stammen aus der Sicherung vom ${formatDate(localTime(backup).slice(0, 10))}. Bevor wieder echte Dateien hinausgehen, bestätigt ein Administrator unter „Senden“ die letzten Dateinummern.`)
  const wrong = isAudit(p.f.procedure) ? checkEubp(p.text).findings : p.f.procedure in xmlProcedures ? checkXmlFile(p.f.procedure as XmlProcedure, p.text, true) : checkSvFile(p.text, today()).findings
  if (wrong.length) throw new AppError(`Die Datei ist nicht in Ordnung: ${wrong[0]!.field} ${wrong[0]!.text}. Bitte neu schreiben.`)
  return p
}
/** For real data only, whichever way they take. */
function mustBeOpen(db: Db, client: Client, f: ReturnType<typeof fileOf>): void {
  mustBeNew(db, client.id, f)
  mustBeCurrent(db, client, f)
  mustBeExpected(db, client, f)
}

/** For another way than ours: the encrypted file and its order record, named as Anlage 2 wants it. It speaks for the sender like a file we send, so the same is checked. */
export function filePair(db: Db, client: Client, id: number): { name: string; bytes: Uint8Array; test: boolean } {
  const { f, s, mark, plainSize, data } = checked(db, client, id)
  if (!s.test) mustBeOpen(db, client, f)
  const special = f.procedure === 'fund' ? { ANMEL: 'ANM', URMEL: 'URM', RAMEL: 'RAM' }[/<(ANMEL|URMEL|RAMEL) /.exec(f.text)![1] as FundRecordName] : undefined
  const order = { mark, special, transfer: f.number, file: f.number, sender: f.sender, receiver: f.receiver, created: localTime(), plainSize, size: data.length, zipped: true, mail: eubpSettings(db, client).contact.email }
  const name = transferName(order)
  return { name: `${name}.zip`, bytes: zipSync({ [name]: data, [`${name}.AUF`]: latin1Bytes(orderRecord(order)) }, { level: 0 }), test: s.test }
}

export interface SendResult {
  state: 'accepted' | 'refused' | 'sending'
  test: boolean
  text: string
}
/** The server had trouble of its own: whether the file got through is open. */
const vague = new Set(['E84', 'E100', 'E102'])
/** Calls this process still waits for. */
const running = new Set<number>()

/** Notes what became of a sending, once: what is settled stays. */
function settle(db: Db, client: Client, id: number, r: { state: SendResult['state']; text: string; trackingId: string | null; userId: number }): boolean {
  return db.tx(() => {
    if (!db.run("UPDATE svSendings SET state = ?, text = ?, trackingId = ? WHERE id = ? AND state = 'sending'", [r.state, r.text, r.trackingId, id]).changes) return false
    writeAudit(db, r.userId, client.id, r.state === 'sending' ? 'unclear' : r.state, 'svSending', id, { trackingId: r.trackingId, text: r.text })
    const { test, createdAt } = db.one<{ test: number; createdAt: string }>('SELECT test, createdAt FROM svSendings WHERE id = ?', [id])!
    if (r.state === 'accepted' && !test) closeRecords(db, client, id, { ticket: r.trackingId, date: createdAt.slice(0, 10), userId: r.userId })
    return true
  })
}
/** Notes that a file leaves, with a copy of its records, before it does. */
function begin(db: Db, client: Client, f: ReturnType<typeof fileOf>, o: { test: boolean; server: Server | 'other'; name: string; request: string; userId: number }): number {
  return db.tx(() => {
    // A test may go out as often as somebody likes.
    if (!o.test) mustBeOpen(db, client, f)
    const row = db.insert('svSendings', { clientId: client.id, fileId: f.id, test: o.test, server: o.server, name: o.name, request: o.request, createdAt: localTime(), createdBy: o.userId })
    if (!o.test) freezeRecords(db, client, row, f.list)
    writeAudit(db, o.userId, client.id, 'send', 'svSending', row, { fileId: f.id, name: o.name, receiver: f.receiver, test: o.test, server: o.server })
    return row
  })
}

/** Sends one file. The row is written before the call, so nothing goes out twice, whatever happens in between. */
export async function sendFile(db: Db, client: Client, id: number, userId: number): Promise<SendResult> {
  const { f, s, way, by, name, plainSize, data } = checked(db, client, id)
  const { email } = eubpSettings(db, client).contact
  if (!email) throw new AppError('Die E-Mail-Adresse des Ansprechpartners fehlt. Bitte unter Angaben eintragen.')
  const parcel = randomUUID()
  const sendingId = begin(db, client, f, { test: s.test, server: way.server, name, request: parcel, userId })
  const end = (state: SendResult['state'], text: string, trackingId: string | null = null): SendResult => {
    settle(db, client, sendingId, { state, text, trackingId, userId })
    return { state, test: s.test, text }
  }
  running.add(sendingId)
  try {
    const answer = await talk(addressOf(s, way.server), sendMessage(head(way.server, f.sender, s.test), { receiver: f.receiver, request: parcel, code: way.code, name, mail: email, plainSize, zipped: true, data }), by)
    const parcels = answer.packages
    const flags = [...answer.flags, ...parcels.flatMap((p) => p.flags)]
    if (flags.some((x) => vague.has(x.code))) return end('sending', words(flags.filter((x) => vague.has(x.code))))
    if (isError(flags)) return end('refused', words(flags.filter((x) => x.code.startsWith('E'))))
    const trackingId = parcels[0]?.trackingId
    return trackingId ? end('accepted', `Angenommen vom ${servers[way.server].name}`, trackingId) : end('sending', 'Der Kommunikationsserver nennt keine Sendungsnummer.')
  } catch (error) {
    if (error instanceof NotSent) return end('refused', error.message)
    if (error instanceof ExtraError) return end(error.refused && !vague.has(error.code) ? 'refused' : 'sending', error.message)
    // Whatever went wrong after the call: nobody knows whether the file is there.
    end('sending', error instanceof AppError ? error.message : 'Die Antwort des Kommunikationsservers ließ sich nicht auswerten.')
    if (error instanceof AppError) return { state: 'sending', test: s.test, text: error.message }
    throw error
  } finally {
    running.delete(sendingId)
  }
}
/** The file went another way, from another program or by a service: its records count as handed in like those we send. */
export function sentElsewhere(db: Db, client: Client, id: number, userId: number): void {
  const f = fileOf(db, client.id, id)
  const row = begin(db, client, f, { test: false, server: 'other', name: `${markOf(f.procedure)}${String(f.number).padStart(6, '0')}`, request: randomUUID(), userId })
  settle(db, client, row, { state: 'accepted', text: 'Auf anderem Weg übermittelt', trackingId: null, userId })
}

const sendingRow = (db: Db, clientId: number, id: number) => {
  const row = db.one<{ fileId: number; state: string; text: string | null; createdAt: string }>('SELECT fileId, state, text, createdAt FROM svSendings WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Übertragung gibt es nicht.', undefined, 404)
  return row
}
/** A call ends after three minutes. */
const longestCall = 5 * 60_000
/** Decides about a file without an answer, after asking the receiver. */
export function settleSending(db: Db, client: Client, id: number, arrived: boolean, userId: number): void {
  const row = sendingRow(db, client.id, id)
  if (row.state !== 'sending') throw new AppError('Diese Übertragung ist nicht ungeklärt.')
  if (running.has(id) || (row.text === null && row.createdAt > localTime(new Date(Date.now() - longestCall)))) throw new AppError('Diese Datei wird gerade noch übertragen. Bitte in fünf Minuten noch einmal versuchen.')
  settle(db, client, id, { state: arrived ? 'accepted' : 'refused', text: arrived ? 'Angekommen, laut Nachfrage' : 'Nicht angekommen, laut Nachfrage', trackingId: null, userId })
}

/** Records nobody follows up in a list of their own. */
const repeatable = new Set<About['what'] | undefined>(['number', 'sickNote', 'claim', 'shortTime', 'accident', 'firm', 'children'])
/** The records of a file that may be asked for once more. */
export const sentRows = (db: Db, clientId: number, sendingId: number) =>
  db.all<{ id: number; who: string; title: string; about: string | null; employeeId: number | null; content: string | null; record: string }>("SELECT r.id, r.who, r.title, r.about, r.employeeId, r.content, r.record FROM svSent r JOIN svSendings s ON s.id = r.sendingId WHERE r.sendingId = ? AND r.clientId = ? AND s.state = 'accepted' AND r.freedAt IS NULL ORDER BY r.id", [sendingId, clientId])
    .map((r) => ({ ...r, about: r.about === null ? null : readStored(zAbout, r.about) })).filter((r) => repeatable.has(r.about?.what))
/** Nobody has answered, or the office wants it again: these records are open once more and go out under a new id. */
export function askAgain(db: Db, client: Client, sendingId: number, ids: number[], userId: number): void {
  const list = sentRows(db, client.id, sendingId).filter((r) => ids.includes(r.id))
  if (!list.length) throw new AppError('Diese Vorgänge lassen sich nicht noch einmal anfragen.')
  const sentAt = sendingRow(db, client.id, sendingId).createdAt
  for (const r of list) {
    if (r.about?.what !== 'sickNote' || r.about.of) continue
    const from = repeatFrom(db, client.id, r.record, sentAt)
    if (!from) throw new AppError(`${r.who}, ${r.title}: Die Krankenkasse hat schon geantwortet.`)
    if (from > today()) throw new AppError(`${r.who}, ${r.title}: Ein neuer Abruf ist erst ab dem ${formatDate(from)} erlaubt.`)
  }
  db.tx(() => list.forEach((r) => {
    wayBack(db, client.id, r)?.()
    freeRecord(db, client.id, r.record)
    writeAudit(db, userId, client.id, 'reopen', 'svSending', sendingId, { who: r.who, title: r.title })
  }))
}
