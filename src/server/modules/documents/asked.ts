import { addDays } from '../../../core/dates.ts'
import { LedgerError } from '../../../core/ledger/types.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'
import { type EntryRow, onDeleted } from '../ledger/service.ts'
import { withdrawRequest } from '../portal/service.ts'
import { bookingBlock } from './approvals.ts'
import { linkEntry } from './booking.ts'
import { dataOf, type Doc, isVoucher, waitsInInbox } from './store.ts'

export type AskedEntry = Pick<EntryRow, 'id' | 'date' | 'amount' | 'side' | 'account' | 'contra' | 'text' | 'journalNo'>
/** What a file of the client belongs to: the request it answers, the message it came with, or the folder it was put in. */
export interface SentWith {
  title: string
  /** What the client wrote. */
  text: string | null
  href: string
  /** The posting it was asked for. */
  entry: AskedEntry | null
  /** Nothing is tied to that posting yet, or only another file of the same answer. */
  free: boolean
}
interface Request {
  id: number
  clientId: number
  kind: 'question' | 'document'
  ref: string | null
  title: string
  status: 'open' | 'answered' | 'done' | 'withdrawn'
  answer: string | null
}

const requestOf = (db: Db, documentId: number): Request | null =>
  db.one<Request>("SELECT r.* FROM portalRequestFiles f JOIN portalRequests r ON r.id = f.requestId WHERE f.documentId = ? AND r.status <> 'withdrawn' ORDER BY r.id DESC LIMIT 1", [documentId])

/** "entry:812" asks for its receipt, "posting:812:2" is the second question about it. */
function entryOf(db: Db, r: Pick<Request, 'clientId' | 'ref'>): AskedEntry | null {
  const id = /^(?:entry|posting):(\d+)/.exec(r.ref ?? '')?.[1]
  return id ? db.one<AskedEntry>("SELECT id, date, amount, side, account, contra, text, journalNo FROM entries e WHERE id = ? AND clientId = ? AND NOT EXISTS (SELECT 1 FROM entries x WHERE x.clientId = e.clientId AND x.origin = 'reversal:' || e.id)", [Number(id), r.clientId]) : null
}
/** Another document than the files of this answer lies behind the posting. */
const taken = (db: Db, entryId: number, requestId: number) =>
  db.value('SELECT 1 FROM documentEntries WHERE entryId = $entryId AND documentId NOT IN (SELECT documentId FROM portalRequestFiles WHERE requestId = $requestId) LIMIT 1', { entryId, requestId }) !== null

export function sentWith(db: Db, doc: Pick<Doc, 'id' | 'clientId'>): SentWith | null {
  const r = requestOf(db, doc.id)
  if (r) {
    const entry = entryOf(db, r)
    return { title: r.title, text: r.answer, href: '/anfragen', entry, free: entry !== null && !taken(db, entry.id, r.id) }
  }
  const message = db.one<{ title: string; text: string | null; threadId: number }>('SELECT t.subject AS title, m.text, t.id AS threadId FROM portalAttachments a JOIN portalMessages m ON m.id = a.messageId JOIN portalThreads t ON t.id = m.threadId WHERE a.documentId = ? ORDER BY m.id LIMIT 1', [doc.id])
  if (message) return { title: message.title, text: message.text, href: `/nachrichten/${message.threadId}`, entry: null, free: false }
  const share = db.one<{ title: string; text: string | null }>("SELECT folder AS title, note AS text FROM portalShares WHERE documentId = ? AND side = 'client'", [doc.id])
  return share && { ...share, href: '/austausch', entry: null, free: false }
}

/** Same amount, and the invoice is not from after the payment or older than the open item can be. */
const fits = (doc: Doc, e: AskedEntry) => Math.abs(doc.amount ?? 0) === e.amount && doc.date !== null && e.date >= addDays(doc.date, -3) && e.date <= addDays(doc.date, 45)

/** Ties a receipt to the posting it was asked for, when both say the same; anything else waits in the inbox for a person. */
export function tieIfClear(db: Db, documentId: number): void {
  const doc = db.one<Doc>('SELECT * FROM documents WHERE id = ? AND deletedAt IS NULL', [documentId])
  if (!doc || !waitsInInbox(doc.status) || doc.readState !== 'done' || doc.duplicateOf || !isVoucher(doc.kind) || doc.kind === 'invoice_out' || dataOf(doc).reading?.unclear) return
  const r = requestOf(db, doc.id)
  const entry = r && entryOf(db, r)
  if (!r || !entry || db.value('SELECT 1 FROM documentEntries WHERE entryId = ?', [entry.id]) || !fits(doc, entry) || bookingBlock(getClient(db, r.clientId), doc)) return
  try {
    db.tx(() => linkEntry(db, r.clientId, doc, entry.id, null))
  } catch (error) {
    if (error instanceof AppError || error instanceof LedgerError) return
    throw error
  }
  // A question, or a word beside the file, still has to be read by somebody.
  if (r.kind === 'document' && !r.answer) finish(db, r.id)
}
const finish = (db: Db, id: number) => db.run("UPDATE portalRequests SET status = 'done' WHERE id = ? AND status IN ('open','answered')", [id])

/** The firm accepts an answer. Its receipts go to the posting they were asked for; what is no voucher is filed; other vouchers stay in the inbox to be booked. */
export function acceptAnswer(db: Db, requestId: number, userId: number, mayBook: boolean): { tied: number; filed: number; waiting: number } {
  const result = { tied: 0, filed: 0, waiting: 0 }
  const r = db.one<Request>('SELECT * FROM portalRequests WHERE id = ?', [requestId])!
  const entry = entryOf(db, r)
  const wanted = mayBook && r.kind === 'document' && entry && !taken(db, entry.id, r.id) ? entry : null
  for (const doc of db.all<Doc>('SELECT d.* FROM documents d JOIN portalRequestFiles f ON f.documentId = d.id WHERE f.requestId = ? AND d.deletedAt IS NULL ORDER BY d.id', [requestId])) {
    if (!waitsInInbox(doc.status)) continue
    if (wanted) {
      const block = bookingBlock(getClient(db, r.clientId), doc)
      if (block) throw new AppError(`${doc.title ?? doc.name}: ${block}`)
      linkEntry(db, r.clientId, doc, wanted.id, userId, true)
      result.tied++
    } else if (!isVoucher(doc.kind) && doc.readState !== 'waiting') {
      db.update('documents', doc.id, { status: 'filed' })
      result.filed++
    } else result.waiting++
  }
  return result
}

/** A request for papers is over once the firm has dealt with every file of the answer. */
export function closeAnswered(db: Db, documentId: number): void {
  const r = requestOf(db, documentId)
  if (!r || r.ref || r.kind !== 'document' || r.status !== 'answered') return
  if (!db.all<{ status: Doc['status'] }>('SELECT d.status FROM documents d JOIN portalRequestFiles f ON f.documentId = d.id WHERE f.requestId = ? AND d.deletedAt IS NULL', [r.id]).some((d) => waitsInInbox(d.status) || d.status === 'approval')) finish(db, r.id)
}

// Nobody needs the receipt of a posting that is gone.
onDeleted((db, entry) => withdrawRequest(db, `entry:${entry.id}`))
