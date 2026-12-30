import { z } from 'zod'
import { allocate, formatEuro, sum } from '../../../core/money.ts'
import { vatRules } from '../../../core/vat/codes.ts'
import { parseTaxKey } from '../../../core/ledger/taxkeys.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, zCents, zDate } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'
import { deleteEntry, type EntryRow, getEntry, onPosted, onRemoved, type Partner, post, reverseEntry, savePartner, updateEntry } from '../ledger/service.ts'
import { bookingBlock } from './approvals.ts'
import { foreign } from './currency.ts'
import { forget, keywords, remember } from './memory.ts'
import { propose, type Proposal } from './proposal.ts'
import { dataOf, type Doc, isVoucher } from './store.ts'

const account = z.string().regex(/^\d{4,9}$/, 'Kontonummer')
export const zBooking = z.object({
  date: zDate,
  number: z.string().trim().max(36).default(''),
  dueDate: zDate.nullable().default(null),
  serviceDate: zDate.nullable().default(null),
  /** Empty: make a new customer or supplier from the document. */
  settle: account.or(z.literal('')),
  lines: z.array(z.object({ account, taxKey: z.string().max(4).nullable().default(null), amount: zCents.positive(), cost1: z.string().max(36).nullable().default(null), cost2: z.string().max(36).nullable().default(null), text: z.string().trim().max(60).default('') })).min(1).max(100),
})
export type Booking = z.output<typeof zBooking>

export const asBooking = (p: Proposal): Booking => ({ date: p.date, number: p.number.slice(0, 36), dueDate: p.dueDate, serviceDate: p.serviceDate, settle: p.settle, lines: p.lines.map((l) => ({ account: l.account, taxKey: l.taxKey, amount: l.amount, cost1: l.cost1, cost2: l.cost2, text: l.text })) })

/** Books a document: one entry per line, all against the customer, supplier or cash account. */
export function bookDocument(db: Db, client: Client, doc: Doc, input: Booking, userId: number | null): number[] {
  if (!isVoucher(doc.kind)) throw new AppError('Diese Art von Dokument wird nicht gebucht.')
  if (doc.status === 'booked') throw new AppError('Dieser Beleg ist schon gebucht.')
  const block = bookingBlock(client, doc)
  if (block) throw new AppError(block)
  const gross = Math.abs(doc.amount ?? 0)
  if (!gross) throw new AppError(foreign(doc.currency) && doc.fxAmount ? `Der Kurs für ${doc.currency} fehlt.` : 'Der Betrag des Belegs fehlt.', 'amount')
  const split = sum(input.lines.map((l) => l.amount))
  if (split !== gross) throw new AppError(`Die Aufteilung ergibt ${formatEuro(split)}, der Beleg hat ${formatEuro(gross)}.`, 'lines')
  const fxAmounts = foreign(doc.currency) && doc.fxAmount && doc.fxRate ? allocate(Math.abs(doc.fxAmount), input.lines.map((l) => l.amount)) : null
  const { reading } = dataOf(doc)
  const incoming = doc.kind !== 'invoice_out'
  const credit = (doc.amount ?? 0) < 0

  return db.tx(() => {
    const settle = input.settle || newPartner(db, client, doc, incoming ? 'supplier' : 'customer')
    const partner = db.one<Partner>('SELECT * FROM partners WHERE clientId = ? AND account = ?', [client.id, settle])
    const vatId = partner?.vatId ?? reading?.fields.vatId?.value ?? null
    const entries = input.lines.map((l, i): EntryInput => ({
      date: input.date, amount: l.amount, side: incoming === credit ? 'S' : 'H', account: settle, contra: l.account, taxKey: l.taxKey, doc1: input.number || null, text: l.text || partner?.name.slice(0, 60) || null, dueDate: input.dueDate, serviceDate: input.serviceDate,
      cost1: l.cost1, cost2: l.cost2, vatId: vatId && vatId.length <= 15 && needsVatId(db, client, l) ? vatId : null, documentId: doc.id, ...(fxAmounts && { currency: doc.currency, fxAmount: fxAmounts[i], fxRate: doc.fxRate }),
    }))
    const ids = post(db, client.id, entries, { userId, origin: 'documents' })
    const proposal = propose(db, client, doc)
    remember(db, client.id, {
      direction: incoming ? 'in' : 'out', partnerId: partner?.id ?? null, partnerName: partner?.name ?? doc.partnerName, documentId: doc.id, date: input.date, settle: partner ? null : settle,
      lines: input.lines.map((l, i) => {
        const same = proposal?.lines.find((p) => p.text === l.text && p.amount === l.amount) ?? proposal?.lines[i]
        const tax = same ?? reading?.taxes[0]
        return { ...l, category: tax?.category ?? 'O', rate: tax?.rate ?? 0, words: same?.words ?? keywords(l.text) }
      }),
    }, userId)
    // What stands on a version fixed for good stays as it is, whatever is booked.
    db.update('documents', doc.id, { partnerId: partner?.id ?? null, partnerName: partner?.name ?? doc.partnerName, ...(!doc.finalAt && { number: input.number || null, date: input.date }), bookedBy: userId })
    writeAudit(db, userId, client.id, 'book', 'document', doc.id, { entries: ids, booking: input })
    return ids
  })
}

function needsVatId(db: Db, client: Client, l: Booking['lines'][number]): boolean {
  const code = parseTaxKey(l.taxKey)?.code ?? getChart(db, client).get(l.account)?.auto
  return Boolean(code && (vatRules[code].direction === 'both' || vatRules[code].zm))
}

export function newPartner(db: Db, client: Client, doc: Doc, kind: 'customer' | 'supplier'): string {
  const { reading } = dataOf(doc)
  const f = reading?.fields ?? {}
  const name = doc.partnerName?.trim()
  if (!name) throw new AppError(`Bitte ${kind === 'supplier' ? 'den Lieferanten' : 'den Kunden'} angeben.`, 'partner')
  const country = f.country?.value && /^[A-Z]{2}$/.test(f.country.value) ? f.country.value : (/^[A-Z]{2}/.exec(f.vatId?.value ?? '')?.[0] ?? 'DE')
  const id = savePartner(db, client, {
    kind, name: name.slice(0, 120), street: f.street?.value ?? null, zip: f.zip?.value ?? null, city: f.city?.value ?? null, country, vatId: f.vatId?.value ?? null, taxNumber: f.taxNumber?.value.slice(0, 20) ?? null, iban: kind === 'supplier' ? (f.iban?.value ?? null) : null, bic: f.bic?.value ?? null, email: f.email?.value.slice(0, 120) ?? null,
    customerNumber: f.customerNumber?.value.slice(0, 40) ?? null, ...(reading?.skonto && { discountDays: reading.skonto.days, discountPercent: reading.skonto.percent }),
  })
  return db.value<string>('SELECT account FROM partners WHERE id = ?', [id])!
}

/** Ties a document to an entry that exists already, e.g. a payment booked from the bank statement. `also`: beside the one it has, e.g. the second photo of a receipt. */
export function linkEntry(db: Db, clientId: number, doc: Doc, entryId: number, userId: number | null, also = false): void {
  const entry = getEntry(db, clientId, entryId)
  if (!also && entry.documentId && entry.documentId !== doc.id) throw new AppError('Zu dieser Buchung gibt es schon einen Beleg.')
  // A locked entry does not change, so the tie is kept beside it.
  if (entry.journalNo === null && !entry.documentId) updateEntry(db, clientId, entryId, { ...entry, documentId: doc.id, reversal: Boolean(entry.reversal) }, userId)
  else db.run('INSERT OR IGNORE INTO documentEntries (documentId, entryId) VALUES (?, ?)', [doc.id, entryId])
  refresh(db, doc.id)
  writeAudit(db, userId, clientId, 'link', 'document', doc.id, { entry: entryId })
}

/** Takes a booking back: open entries are removed, locked ones reversed. The document waits again. */
export function unbook(db: Db, clientId: number, doc: Doc, userId: number | null): { removed: number; reversed: number } {
  if (doc.status !== 'booked') throw new AppError('Dieser Beleg ist nicht gebucht.')
  return db.tx(() => {
    let removed = 0
    let reversed = 0
    for (const { id, documentId } of liveEntries(db, doc.id)) {
      const entry = getEntry(db, clientId, id)
      if (documentId !== doc.id || !madeHere(db, entry)) {
        // Booked elsewhere (bank, cash): only the tie is cut.
        db.run('DELETE FROM documentEntries WHERE documentId = ? AND entryId = ?', [doc.id, id])
        if (documentId === doc.id && entry.journalNo === null) updateEntry(db, clientId, id, { ...entry, documentId: null, reversal: Boolean(entry.reversal) }, userId)
      } else if (entry.journalNo === null) (deleteEntry(db, clientId, id, userId), removed++)
      else (reverseEntry(db, clientId, id, { userId }), reversed++)
    }
    forget(db, doc.id)
    refresh(db, doc.id)
    writeAudit(db, userId, clientId, 'unbook', 'document', doc.id, { removed, reversed })
    return { removed, reversed }
  })
}
const madeHere = (db: Db, entry: EntryRow) => db.value<string>('SELECT origin FROM batches WHERE id = ?', [entry.batchId]) === 'documents'

/** Entries of a document that count: no reversals and nothing that was reversed. */
export const liveEntries = (db: Db, documentId: number): { id: number; documentId: number | null }[] =>
  db.all(
    `SELECT e.id, e.documentId FROM documentEntries d JOIN entries e ON e.id = d.entryId WHERE d.documentId = ? AND COALESCE(e.origin, '') NOT LIKE 'reversal:%'
     AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.clientId = e.clientId AND r.origin = 'reversal:' || e.id) ORDER BY e.id`,
    [documentId],
  )

/** The status follows the books. */
export function refresh(db: Db, documentId: number): void {
  const doc = db.one<Doc>('SELECT * FROM documents WHERE id = ?', [documentId])
  if (!doc) return
  const booked = liveEntries(db, documentId).length > 0
  if (booked && doc.status !== 'booked') db.update('documents', documentId, { status: 'booked', bookedAt: new Date().toISOString() })
  if (booked || doc.status !== 'booked') return
  // A release stays valid, nothing in the document has changed. What the program wrote itself (a cancelled invoice, a cash report) is not work for the inbox.
  const released = db.value<number>("SELECT MIN(status = 'approved') FROM approvalSteps WHERE documentId = $id AND round = (SELECT MAX(round) FROM approvalSteps WHERE documentId = $id)", { id: documentId }) === 1
  db.update('documents', documentId, { status: released ? 'approved' : doc.readState ? 'checked' : 'filed', bookedAt: null, bookedBy: null })
}

onPosted((db, { entry }) => {
  if (!entry.documentId || !db.value('SELECT 1 FROM documents WHERE id = ? AND clientId = ?', [entry.documentId, entry.clientId])) return
  db.run('INSERT OR IGNORE INTO documentEntries (documentId, entryId) VALUES (?, ?)', [entry.documentId, entry.id])
  refresh(db, entry.documentId)
})
onRemoved((db, { entry }) => {
  const ids = db.all<{ documentId: number }>('SELECT documentId FROM documentEntries WHERE entryId = ?', [entry.id])
  db.run('DELETE FROM documentEntries WHERE entryId = ?', [entry.id])
  for (const { documentId } of ids) refresh(db, documentId)
})
