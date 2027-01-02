import { localDay, today } from '../../../core/dates.ts'
import { openZip, type ZipBudget, zipBudget, ZipError } from '../../../core/zip.ts'
import { writeAudit } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { type DocumentKind, type DocumentRow, saveBytes, saveDocument } from '../files/service.ts'
import { outlook, parseMail, readable, typeOf } from './mime.ts'
import { parseMsg } from './msg.ts'
import { type FieldName, type Reading, sureEnough } from './read/types.ts'

export interface Doc extends DocumentRow {
  readState: 'waiting' | 'done' | 'failed' | null
  /** Started and not finished. */
  readTries: number
  internal: number
  version: number
  dueDate: string | null
  duplicateOf: number | null
  bookedAt: string | null
  bookedBy: number | null
  deletedBy: number | null
  deleteReason: string | null
  /** 1: only the people and groups in documentAccess may see it. */
  limited: number
  /** Own type of the firm, with its own fields. */
  typeId: number | null
  engagementId: number | null
  /** Checked out: only this person may change the file. */
  lockedBy: number | null
  lockedAt: string | null
  lockNote: string | null
  /** This version is fixed for good. */
  finalAt: string | null
  finalBy: number | null
  /** Why it must not be deleted, whatever the period says. */
  hold: string | null
  holdBy: number | null
  holdAt: string | null
  /** As printed, when that is not euro; "amount" is always euro. */
  fxAmount: number | null
  fxRate: number | null
  fxDate: string | null
}
export interface DocData {
  reading?: Reading
  /** The kind was not chosen by a person, the recognition may set it. */
  autoKind?: boolean
  mail?: { from: string; subject: string; date: string }
  error?: string
  /** What a person said about the payment; counts more than what was read. */
  payment?: { state: PaymentState; date: string | null; by: 'client' | 'firm' }
  /** What the client says about the posting proposal, one account per line of it. */
  suggestion?: { accounts: string[]; note: string | null; by: number | null; at: string }
  /** The client is done with the data. */
  handedOver?: { by: number | null; at: string }
  /** Somebody of the firm has worked on the data. */
  touched?: boolean
}
export const paymentStates = { open: 'noch offen', transfer: 'überwiesen', debit: 'per Lastschrift abgebucht', card: 'mit Karte bezahlt', cash: 'bar bezahlt' } as const
export type PaymentState = keyof typeof paymentStates
/** How the document was paid: what a person says, otherwise what stands on it. */
export const paidBy = (data: DocData): Exclude<PaymentState, 'open'> | null => (data.payment ? (data.payment.state === 'open' ? null : data.payment.state) : (data.reading?.paid ?? null))

export const dataOf = (doc: Pick<DocumentRow, 'data'>): DocData => readRow('Dokument', doc, (d) => json<DocData>(d.data, {}))
export const setData = (db: Db, id: number, data: DocData): void => void db.update('documents', id, { data: JSON.stringify(data) })

export const voucherKinds: DocumentKind[] = ['invoice_in', 'invoice_out', 'receipt', 'cash']
export const isVoucher = (kind: DocumentKind): boolean => voucherKinds.includes(kind)

/** Not filed, not booked, not in the approval: somebody still has to deal with it. */
export const inboxStates: Doc['status'][] = ['new', 'checked', 'approved', 'rejected']
export const waitsInInbox = (status: Doc['status']): boolean => inboxStates.includes(status)

const important: FieldName[] = ['partner', 'number', 'date', 'gross']
/** Fields a person has to look at before the document may be booked without a second thought. */
export const unsure = (reading: Reading): (FieldName | 'kind')[] => (isVoucher(reading.kind) ? [...(reading.unclear ? ['kind' as const] : []), ...important.filter((name) => (reading.fields[name]?.sure ?? 0) < sureEnough && !(name === 'number' && reading.kind === 'receipt'))] : [])

export interface Incoming {
  name: string
  bytes: Uint8Array
  source: 'upload' | 'camera' | 'mail' | 'portal' | 'api'
  userId?: number | null
  /** Voucher box or archive. */
  target: 'inbox' | 'archive'
  kind?: DocumentKind | null
  folder?: string | null
  internal?: boolean
  tags?: string[]
  mail?: DocData['mail']
  /** Keep it even when the same file is there already, marked as a double: it answers something else. */
  again?: boolean
}
export interface Taken {
  id: number
  name: string
  /** The same file was there already and is not stored twice. */
  known: boolean
}

/** One for everything that comes in together: archives and mails inside each other draw from it. */
export const uploadBudget = (): ZipBudget => zipBudget(300, 500)

type Attachment = { name: string; bytes: Uint8Array }
/** Logos, signatures, business cards and calendar entries say nothing. */
const trimming = (a: Attachment) => /\.(p7s|asc|sig|vcf|ics)$/i.test(a.name) || (/\.(png|jpe?g|gif)$/i.test(a.name) && a.bytes.byteLength < (/^image/i.test(a.name) ? 20_000 : 12_000))
/** What is worth keeping from a mail. */
export const usable = (attachments: Attachment[]): Attachment[] => attachments.filter((a) => !trimming(a))
/** What we can file one by one; for anything else the whole mail is kept, so that nobody misses it. */
const known = /\.(pdf|xml|jpe?g|png|webp|gif|bmp|tiff?|zip|msg|eml|docx?|xlsx?|pptx?|odt|ods|csv|txt|rtf)$/i

/** Takes one file in. Archives and mails are opened, their content is stored file by file. */
export function takeIn(db: Db, clientId: number, file: Incoming, budget = uploadBudget(), depth = 0): Taken[] {
  const mime = typeOf(file.name, file.bytes)
  if (mime === 'application/zip' && depth < 2) {
    try {
      const inside = openZip(file.bytes, { budget, accept: (name) => !/(^|\/)\./.test(name) })
      if (inside.length === 0) throw new AppError(`„${file.name}“ enthält keine Dateien.`)
      return inside.flatMap((f) => takeIn(db, clientId, { ...file, name: f.name.split('/').at(-1)!, bytes: f.bytes() }, budget, depth + 1))
    } catch (error) {
      throw error instanceof ZipError ? new AppError(`„${file.name}“: ${error.message}`) : error
    }
  }
  if ((mime === 'message/rfc822' || mime === outlook) && depth < 3) {
    const mail = mime === outlook ? parseMsg(file.bytes, budget) : parseMail(file.bytes)
    const [useful, odd] = [usable(mail.attachments).filter((a) => known.test(a.name)), usable(mail.attachments).filter((a) => !known.test(a.name))]
    const about = { from: mail.from, subject: mail.subject, date: mail.date }
    if ((budget.files -= useful.length) < 0) throw new AppError(`„${file.name}“ enthält zu viele Dateien. Bitte in Teilen hochladen.`)
    // Without an attachment the mail itself is the letter.
    const taken = useful.flatMap((a) => takeIn(db, clientId, { ...file, name: a.name, bytes: a.bytes, mail: about }, budget, depth + 1))
    if (odd.length > 0) taken.push(keepMail(db, clientId, file, about, `${odd.length === 1 ? 'Dieser Anhang' : 'Diese Anhänge'} der E-Mail ${odd.length === 1 ? 'ließ' : 'ließen'} sich nicht übernehmen: ${odd.map((a) => a.name).join(', ')}.`))
    if (taken.length > 0) return taken
    return [store(db, clientId, { ...file, mail: about }, mime, { text: mail.text, title: mail.subject || file.name, date: localDay(mail.date) ?? null, kind: 'letter' })]
  }
  return [store(db, clientId, file, mime)]
}

/** A mail that cannot be taken apart is kept as it came, with the reason. */
export function keepMail(db: Db, clientId: number, file: Incoming, mail: { from: string; subject: string; date: string }, reason: string): Taken {
  const taken = store(db, clientId, { ...file, kind: 'letter', mail }, typeOf(file.name, file.bytes), { title: mail.subject || 'E-Mail ohne Betreff', date: localDay(mail.date) ?? null })
  if (!taken.known) db.update('documents', taken.id, { readState: 'failed', data: JSON.stringify({ mail, error: reason } satisfies DocData) })
  return taken
}

function store(db: Db, clientId: number, file: Incoming, mime: string, extra: { text?: string; title?: string; date?: string | null; kind?: DocumentKind } = {}): Taken {
  const sha = saveBytes(db, file.bytes)
  const known = db.one<{ id: number; name: string }>('SELECT id, name FROM documents WHERE clientId = ? AND sha = ? AND deletedAt IS NULL', [clientId, sha])
  if (known && !file.again) return { ...known, known: true }
  const waits = readable(mime)
  const id = saveDocument(db, {
    clientId, name: file.name.slice(0, 200), mime, bytes: file.bytes, kind: file.kind ?? extra.kind ?? 'other', status: file.target === 'inbox' ? 'new' : 'filed', folder: file.folder, source: file.source, userId: file.userId,
    title: extra.title, text: extra.text, date: extra.date, data: { autoKind: !file.kind, mail: file.mail } satisfies DocData,
  })
  db.update('documents', id, { readState: waits ? 'waiting' : null, internal: file.internal ?? false, duplicateOf: known?.id })
  if (file.tags?.length) setTags(db, id, file.tags)
  writeAudit(db, file.userId ?? null, clientId, 'upload', 'document', id, { name: file.name, sha, source: file.source, from: file.mail?.from })
  return { id, name: file.name, known: false }
}

export function setTags(db: Db, id: number, tags: string[]): void {
  db.run('DELETE FROM documentTags WHERE documentId = ?', [id])
  for (const tag of new Set(tags.map((t) => t.trim()).filter(Boolean))) db.run('INSERT OR IGNORE INTO documentTags (documentId, tag) VALUES (?, ?)', [id, tag.slice(0, 40)])
}
export const tagsOf = (db: Db, id: number): string[] => db.all<{ tag: string }>('SELECT tag FROM documentTags WHERE documentId = ? ORDER BY tag', [id]).map((r) => r.tag)

/** A newer file for the same document. The older one stays in the archive and can be opened. */
export function addVersion(db: Db, doc: Doc, file: { name: string; bytes: Uint8Array; note?: string | null }, userId: number | null): number {
  if (doc.status === 'booked') throw new AppError('Zu diesem Beleg gibt es eine Buchung. Die Datei bleibt, wie sie ist. Laden Sie eine Korrektur als eigenen Beleg hoch.')
  if (doc.status === 'approval' || doc.status === 'approved') throw new AppError('Dieser Beleg ist in der Freigabe. Bitte erst zurücknehmen.')
  const mime = typeOf(file.name, file.bytes)
  const sha = saveBytes(db, file.bytes)
  if (sha === doc.sha) throw new AppError('Das ist dieselbe Datei wie bisher.')
  const latest = db.one<{ createdAt: string; createdBy: number | null }>('SELECT createdAt, createdBy FROM documentVersions WHERE documentId = ? ORDER BY version DESC LIMIT 1', [doc.id])
  db.insert('documentVersions', { documentId: doc.id, version: doc.version, sha: doc.sha, name: doc.name, mime: doc.mime, size: doc.size, note: file.note, createdAt: new Date().toISOString(), createdBy: userId, finalAt: doc.finalAt, finalBy: doc.finalBy })
  db.update('documents', doc.id, { sha, name: file.name.slice(0, 200), mime, size: file.bytes.byteLength, version: doc.version + 1, finalAt: null, finalBy: null, readState: readable(mime) ? 'waiting' : null, readTries: 0, text: readable(mime) ? null : undefined })
  writeAudit(db, userId, doc.clientId, 'version', 'document', doc.id, { version: doc.version + 1, sha, before: doc.sha, previousAt: latest?.createdAt })
  return doc.version + 1
}

/** Moves to the bin. Before the retention period ends this needs a reason. Out of the bin for good leads only a deletion run (disposal.ts). */
export function removeDoc(db: Db, client: Client, doc: Doc, reason: string, userId: number | null): void {
  if (doc.status === 'booked' || db.value('SELECT 1 FROM documentEntries WHERE documentId = ? LIMIT 1', [doc.id])) throw new AppError('Zu diesem Beleg gibt es eine Buchung. Er muss bleiben (§ 147 AO).')
  if (doc.status === 'approval' || doc.status === 'approved') throw new AppError('Dieser Beleg ist in der Freigabe. Bitte erst zurücknehmen.')
  if (doc.hold) throw new AppError(`Auf „${doc.title ?? doc.name}“ liegt eine Löschsperre: ${doc.hold}`)
  if (protectedNow(doc) && (doc.finalAt || db.value('SELECT 1 FROM documentVersions WHERE documentId = ? AND finalAt IS NOT NULL LIMIT 1', [doc.id]))) throw new AppError(`„${doc.title ?? doc.name}“ ist festgeschrieben und bleibt bis zum Ende der Aufbewahrungsfrist.`)
  if (!reason.trim() && protectedNow(doc)) throw new AppError('Die Aufbewahrungsfrist läuft noch. Bitte einen Grund angeben, zum Beispiel „doppelt“ oder „falscher Mandant“.', 'reason')
  db.update('documents', doc.id, { deletedAt: new Date().toISOString(), deletedBy: userId, deleteReason: reason.trim() || null })
  writeAudit(db, userId, client.id, 'delete', 'document', doc.id, { name: doc.name, sha: doc.sha, reason, keepUntil: doc.keepUntil })
}
export const protectedNow = (doc: Pick<Doc, 'keepUntil'>): boolean => Boolean(doc.keepUntil && doc.keepUntil >= today())
