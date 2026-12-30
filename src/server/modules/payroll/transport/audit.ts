import { formatDate, localTime } from '../../../../core/dates.ts'
import { eubpReceiver } from '../../../../core/payroll/eubpFormat.ts'
import type { AuditProcedure } from '../../../../core/payroll/transport/procedures.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client } from '../../../module.ts'
import { cancelFile, type EubpFile, isCertificate } from '../eubp.ts'
import { chainOf, namedNumber } from '../fileNumbers.ts'
import { type FileContent, readStored, zAnswer, zFileContent } from '../stored.ts'
import { auditFiles, isAudit } from '../svSent.ts'
import { ownerOf } from './setup.ts'

/** Files for the audit of the pension insurance (euBP): one shipment at a time for each client, wages apart from books, its files in order and their numbers without a gap (Grundsätze 6.3 and 6.6, Anlage 5, sections 4.1, 7.1 and 8.4). */

interface Sent {
  /** How the protocol names the file. */
  id: string
  number: number
  part: string | undefined
  fileId: number
  state: 'sending' | 'accepted'
  createdAt: string
}
export interface Shipment {
  /** Number of the next file. */
  next: number
  /** What lies with the pension insurance: nothing, some files, some of which one was wrong, or a whole shipment. */
  standing: 'free' | 'part' | 'broken' | 'whole'
  files: Sent[]
  unclear: Sent | null
}
/** Deleted there: after the audit, by a cancellation, because the audit was called off, or because none was planned within 30 days. */
const deleted = new Set(['E90', 'E91', 'E92', 'E95', 'F90', 'F91', 'F92', 'F95'])

const partOf = (content: string) => readStored(zFileContent, content)?.[0]
/** Where the shipment of a client stands, by the files that went out and what came back. */
export function shipmentOf(db: Db, client: Client, procedure: AuditProcedure): Shipment {
  const sender = ownerOf(db, client).number
  const sent = db.all<{ fileId: number; number: number; content: string; state: Sent['state']; createdAt: string }>(
    "SELECT f.id AS fileId, f.number, f.content, s.state, s.createdAt FROM svSendings s JOIN payFiles f ON f.id = s.fileId WHERE f.clientId = ? AND f.sender = ? AND f.procedure = ? AND s.test = 0 AND s.state <> 'refused' ORDER BY s.id", [client.id, sender, procedure])
    .flatMap(({ content, ...f }): Sent[] => {
      const own = partOf(content)
      return own ? [{ ...f, id: own.id, part: own.about?.key }] : []
    })
  const refusals = new Map<string, string[]>()
  const gone: { file: number | null; created: string }[] = []
  for (const row of db.all<{ reference: string | null; data: string }>("SELECT reference, data FROM payAnswers WHERE clientId = ? AND kind = 'audit' ORDER BY id", [client.id])) {
    const d = readStored(zAnswer, row.data)
    if (d?.kind !== 'audit' || d.books !== (procedure === 'auditBooks')) continue
    if (d.result === 'rejected' && row.reference) refusals.set(row.reference, d.errors.map((e) => e.code ?? ''))
    if (d.code && deleted.has(d.code)) gone.push({ file: d.file, created: d.created })
  }
  /** Its head was wrong, so nobody looked at the rest. */
  const unread = (f: Sent) => refusals.get(f.id)?.some((code) => code.startsWith('VOSZ')) ?? false

  let standing = 'free' as Shipment['standing']
  let files: Sent[] = []
  for (const f of sent) {
    const codes = refusals.get(f.id)
    // Refused because a whole shipment lies there: that one stays.
    if (unread(f) || codes?.includes('DAFE253')) continue
    if (f.part === 'cancel') {
      if (!codes || codes.includes('DAFE217')) [standing, files] = ['free', []]
    } else if (codes && f.part === 'last') [standing, files] = ['free', []]
    else {
      standing = codes || standing === 'broken' ? 'broken' : f.part === 'last' ? 'whole' : 'part'
      files = [...files, f]
    }
  }
  const [first] = files
  // It names the first file of the shipment.
  if (first && gone.some((g) => g.file === first.number && g.created >= first.createdAt.slice(0, 10))) [standing, files] = ['free', []]

  const last = sent.at(-1)
  const named = namedNumber(db, chainOf(sender, procedure, eubpReceiver, client.id))
  // After a wrong number the count begins again; a number somebody named before that holds no longer.
  const next = !last ? named + 1 : unread(last) ? 1 : 1 + (sent.some(unread) ? last.number : Math.max(named, last.number))
  return { next, standing, files, unclear: sent.find((f) => f.state === 'sending') ?? null }
}

const titleOf = (part: string | undefined, index: number, count: number): string => (part === 'cancel' ? 'Stornierung' : count === 1 ? 'Ganze Sendung' : `Teil ${index + 1} von ${count}`)
const mostBytes = 100_000_000
/** Keeps the files of a shipment for sending. What was written before and never went out goes. */
function store(db: Db, client: Client, procedure: AuditProcedure, files: EubpFile[], userId: number, of?: string): number[] {
  if (files.some((f) => f.findings.some((x) => !isCertificate(x)))) throw new AppError('Die Datei hat noch Fehler. Bitte zuerst beheben.')
  const large = files.find((f) => f.text.length > mostBytes)
  if (large) throw new AppError('Eine Datei ist größer als 100 MB, die Rentenversicherung nimmt sie nicht an. Bitte einen kürzeren Zeitraum wählen.')
  const createdAt = localTime()
  return db.tx(() => {
    db.run('DELETE FROM payFiles WHERE clientId = ? AND procedure = ? AND id NOT IN (SELECT fileId FROM svSendings)', [client.id, procedure])
    return files.map((f, i) => {
      const part = of ? 'cancel' : i === files.length - 1 ? 'last' : 'part'
      const before = of ?? files[i - 1]?.id
      const content: FileContent = [{ id: f.id, who: client.name, title: titleOf(part, i, files.length), about: { what: 'audit', key: part, ...(before ? { of: before } : {}) } }]
      return db.insert('payFiles', { clientId: client.id, sender: ownerOf(db, client).number, procedure, receiver: eubpReceiver, number: f.number, content: JSON.stringify(content), text: f.text, createdAt, createdBy: userId })
    })
  })
}
const settled = (s: Shipment) => {
  if (s.unclear) throw new AppError(`Datei Nummer ${s.unclear.number} ist noch ungeklärt. Bitte zuerst klären, ob sie angekommen ist.`)
}
const lies = (s: Shipment): string | null =>
  s.standing === 'whole' ? `Bei der Rentenversicherung liegt schon eine vollständige Sendung vom ${formatDate(s.files.at(-1)!.createdAt.slice(0, 10))}. Eine neue nimmt sie erst nach einer Stornierung oder nach dem Ende der Prüfung.`
    : s.standing === 'broken' ? 'Eine Datei der letzten Sendung ist abgewiesen. Bitte die Sendung zuerst stornieren.'
      : s.standing === 'part' ? 'Die letzte Sendung ist erst zum Teil hinausgegangen. Bitte die übrigen Dateien senden oder die Sendung stornieren.' : null
/** Writes a new shipment. */
export function writeShipment(db: Db, client: Client, procedure: AuditProcedure, build: (number: number) => EubpFile[], userId: number): number[] {
  const s = shipmentOf(db, client, procedure)
  settled(s)
  const why = lies(s)
  if (why) throw new AppError(why)
  return store(db, client, procedure, build(s.next), userId)
}
/** Writes the file that takes back what lies there. */
export function writeCancellation(db: Db, client: Client, procedure: AuditProcedure, userId: number): number {
  const s = shipmentOf(db, client, procedure)
  settled(s)
  const last = s.files.at(-1)
  if (!last) throw new AppError('Bei der Rentenversicherung liegt nichts, was sich stornieren lässt.')
  return store(db, client, procedure, [cancelFile(db, client, db.value<string>('SELECT text FROM payFiles WHERE id = ?', [last.fileId])!, s.next)], userId, last.id)[0]!
}
/** Whether this file is the one the pension insurance expects now. */
export function mustBeExpected(db: Db, client: Client, f: { procedure: string; number: number; list: FileContent }): void {
  if (!isAudit(f.procedure)) return
  const s = shipmentOf(db, client, f.procedure)
  settled(s)
  const about = f.list[0]?.about
  const last = s.files.at(-1)
  const again = 'Bitte neu schreiben.'
  if (about?.key === 'cancel' ? !last || about.of !== last.id : about?.of && about.of !== last?.id) throw new AppError(about!.key === 'cancel' ? `Diese Stornierung passt nicht mehr zu dem, was bei der Rentenversicherung liegt. ${again}` : 'Bitte zuerst die Datei davor senden.')
  const why = about?.key === 'cancel' || (about?.of && s.standing === 'part') ? null : lies(s)
  if (why) throw new AppError(why)
  if (f.number !== s.next) throw new AppError(`Die Rentenversicherung erwartet als Nächstes Nummer ${s.next}, diese Datei trägt ${f.number}. ${again}`)
}

/** What was written for the audit, newest first, with the answer of the pension insurance to each file. */
export function auditList(db: Db, client: Client, procedures: AuditProcedure[]) {
  const said = new Map(db.all<{ reference: string; result: 'accepted' | 'rejected' }>("SELECT reference, json_extract(data, '$.result') AS result FROM payAnswers WHERE clientId = ? AND kind = 'audit' AND reference IS NOT NULL AND result IN ('accepted', 'rejected') ORDER BY id", [client.id]).map((a) => [a.reference, a.result]))
  return db.all<{ id: number; procedure: AuditProcedure; number: number; content: string; createdAt: string }>("SELECT id, procedure, number, content, createdAt FROM payFiles WHERE clientId = ? AND procedure IN ('auditWages', 'auditBooks') ORDER BY id DESC LIMIT 100", [client.id])
    .filter((f) => procedures.includes(f.procedure)).map(({ content, procedure, ...f }) => {
      const own = partOf(content)
      return { ...f, procedure, title: auditFiles[procedure].title, part: own?.title ?? null, result: (own && said.get(own.id)) ?? null }
    })
}
