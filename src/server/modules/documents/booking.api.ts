import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { LedgerError } from '../../../core/ledger/types.ts'
import { AppError, client, zCents, zDate, zId } from '../../module.ts'
import { jsonAt } from '../../rows.ts'
import { saveClientSetting } from '../clients/index.ts'
import { type EntryRow, getEntry } from '../ledger/service.ts'
import { askClient, finishRequest, peopleOf } from '../portal/service.ts'
import { readDoc, requireStaff, sightSql } from './access.ts'
import { closeAnswered, sentWith } from './asked.ts'
import { bookingBlock, mayDecide, mayVote, needsApproval, openStep, settingsOf, startApproval, vote, withdraw } from './approvals.ts'
import { depthOf } from './clientWork.ts'
import { asBooking, bookDocument, linkEntry, unbook, zBooking } from './booking.ts'
import { payDocument, paymentOffer } from './payments.ts'
import { type Light, propose } from './proposal.ts'
import { closeQuestions, writeMessage } from './questions.ts'
import { inboxSql } from './search.ts'
import { type Doc, voucherKinds } from './store.ts'

const vouchers = voucherKinds.map((k) => `'${k}'`).join(',')

export interface Suggestion {
  light: Light
  /** "4980 mit 9", or the accounts of a split. */
  accounts: string[]
  why: string
}

export const bookingApi = {
  /** Traffic light and accounts for the inbox, one call for the whole list. */
  suggestions: client('rewe:read', {}, (c) => {
    requireStaff(c)
    const docs = c.db.all<Doc>(`SELECT * FROM documents d WHERE ${sightSql(c)} AND d.deletedAt IS NULL AND ${inboxSql} AND d.kind IN (${vouchers}) AND d.readState IS NOT 'waiting' ORDER BY d.id DESC LIMIT 500`, { clientId: c.clientId })
    const result: Record<number, Suggestion> = {}
    for (const doc of docs) {
      const p = propose(c.db, c.client, doc)
      const block = bookingBlock(c.client, doc)
      if (!p) result[doc.id] = { light: 'red', accounts: [], why: 'Nicht lesbar. Bitte von Hand ausfüllen.' }
      else result[doc.id] = { light: block && p.light === 'green' ? 'yellow' : p.light, accounts: [...new Set(p.lines.map((l) => l.account).filter(Boolean))], why: p.problems[0] ?? block ?? p.hints[0] ?? p.lines[0]?.reason ?? '' }
    }
    return result
  }),
  propose: client('belege:read', { id: zId }, (c, i) => {
    requireStaff(c)
    const doc = readDoc(c, i.id)
    return { proposal: doc.status === 'booked' ? null : propose(c.db, c.client, doc), block: bookingBlock(c.client, doc), payment: paymentOffer(c.db, c.client, doc), needsApproval: needsApproval(c.client, doc) }
  }),
  book: client('rewe:write', { id: zId, booking: zBooking }, (c, i) => {
    requireStaff(c)
    const doc = readDoc(c, i.id)
    const entries = bookDocument(c.db, c.client, doc, i.booking, c.user.id)
    closeQuestions(c.db, doc.id)
    closeAnswered(c.db, doc.id)
    return { entries }
  }),
  /** Books what needs no look. Every document is judged again here; what is not green stays. */
  bookGreen: client('rewe:write', { ids: z.array(zId).min(1).max(500) }, (c, i) => {
    requireStaff(c)
    const booked: number[] = []
    const left: { id: number; reason: string }[] = []
    for (const id of i.ids) {
      const doc = readDoc(c, id)
      const p = propose(c.db, c.client, doc)
      const reason = bookingBlock(c.client, doc) ?? (p?.light === 'green' ? null : (p?.problems[0] ?? p?.hints[0] ?? 'Bitte einzeln prüfen.'))
      if (!p || reason) {
        left.push({ id, reason: reason ?? 'Bitte einzeln prüfen.' })
        continue
      }
      try {
        c.db.tx(() => bookDocument(c.db, c.client, doc, asBooking(p), c.user.id))
        closeAnswered(c.db, id)
        booked.push(id)
      } catch (error) {
        if (!(error instanceof AppError || error instanceof LedgerError)) throw error
        left.push({ id, reason: error.message })
      }
    }
    return { booked, left }
  }),
  unbook: client('rewe:write', { ids: z.array(zId).min(1).max(500) }, (c, i) => {
    requireStaff(c)
    return i.ids.map((id) => unbook(c.db, c.clientId, readDoc(c, id), c.user.id)).reduce((a, b) => ({ removed: a.removed + b.removed, reversed: a.reversed + b.reversed }), { removed: 0, reversed: 0 })
  }),
  link: client('rewe:write', { id: zId, entryId: zId }, (c, i) => {
    requireStaff(c)
    const doc = readDoc(c, i.id)
    const block = bookingBlock(c.client, doc)
    if (block) throw new AppError(block)
    const sent = sentWith(c.db, doc)
    linkEntry(c.db, c.clientId, doc, i.entryId, c.user.id, sent?.free && sent.entry?.id === i.entryId)
    closeQuestions(c.db, doc.id)
    finishRequest(c.db, `entry:${i.entryId}`)
    return true
  }),

  /** Expenses in the books without a document, so nothing is missing when the tax office asks. */
  missing: client('rewe:read', { from: zDate, to: zDate }, (c, i) => {
    requireStaff(c)
    const request = "FROM portalRequests r WHERE r.clientId = e.clientId AND r.ref = 'entry:' || e.id"
    return c.db.all<Pick<EntryRow, 'id' | 'date' | 'amount' | 'side' | 'account' | 'contra' | 'text' | 'doc1'> & { asked: 'open' | 'answered' | null; answerId: number | null }>(
      `SELECT e.id, e.date, e.amount, e.side, e.account, e.contra, e.text, e.doc1, (SELECT r.status ${request} AND r.status IN ('open','answered') ORDER BY r.id DESC LIMIT 1) AS asked,
         (SELECT d.id FROM portalRequestFiles f JOIN documents d ON d.id = f.documentId WHERE f.requestId IN (SELECT r.id ${request} AND r.status <> 'withdrawn') AND d.deletedAt IS NULL AND ${inboxSql} ORDER BY d.id LIMIT 1) AS answerId
       FROM entries e JOIN batches b ON b.id = e.batchId
       WHERE e.clientId = $clientId AND e.date BETWEEN $from AND $to AND e.documentId IS NULL AND e.phase = 'run' AND e.reversal = 0 AND b.origin IN ('manual','bank','cash','documents','import')
         AND NOT EXISTS (SELECT 1 FROM documentEntries d WHERE d.entryId = e.id) AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.clientId = e.clientId AND r.origin = 'reversal:' || e.id)
         AND EXISTS (SELECT 1 FROM postings p WHERE p.entryId = e.id AND p.vatRole = 'in' AND p.debit > 0)
       ORDER BY e.date DESC, e.id DESC LIMIT 500`,
      { clientId: c.clientId, from: i.from, to: i.to },
    )
  }),
  requestDocument: client('belege:write', { entryId: zId }, (c, i) => {
    requireStaff(c)
    const e = getEntry(c.db, c.clientId, i.entryId)
    if (peopleOf(c.db, c.clientId, 'client', 'belege:write').length === 0) throw new AppError('Für diesen Mandanten hat noch niemand einen Zugang mit dem Recht „Belege“.')
    askClient(c.db, { clientId: c.clientId, kind: 'document', title: `Beleg fehlt: ${e.text ?? 'Zahlung'}, ${formatEuro(e.amount)}`, text: `Buchung vom ${formatDate(e.date)}${e.doc1 ? `, Beleg ${e.doc1}` : ''}. Bitte laden Sie die Rechnung oder Quittung hoch.`, area: 'belege', ref: `entry:${e.id}`, userId: c.user.id })
    c.audit('askDocument', 'entry', e.id)
    return true
  }),

  write: client('belege:write', { id: zId, text: z.string().trim().min(1, 'Bitte etwas schreiben').max(4000), note: z.boolean().default(false) }, (c, i) => {
    writeMessage(c.db, c.clientId, readDoc(c, i.id), c.user, i.text, i.note)
    return true
  }),
  closeQuestion: client('belege:write', { id: zId }, (c, i) => {
    requireStaff(c)
    closeQuestions(c.db, readDoc(c, i.id).id)
    c.audit('closeQuestion', 'document', i.id)
    return true
  }),
  pay: client('bank:write', { id: zId, iban: z.string().max(42), amount: zCents.positive(), date: zDate }, (c, i) => {
    requireStaff(c)
    if (i.date < today()) throw new AppError('Der Tag der Zahlung liegt in der Vergangenheit.', 'date')
    return { paymentId: payDocument(c.db, c.client, readDoc(c, i.id), i, c.user.id) }
  }),
}

const zStep = z.object({ name: z.string().trim().min(2, 'Name der Stufe fehlt').max(60), from: zCents.nonnegative(), needed: z.union([z.literal(1), z.literal(2)]), people: z.array(zId).max(20) })
export const approvalApi = {
  approvalSettings: client('belege:read', {}, (c) => {
    const names = new Map(c.db.all<{ id: number; name: string; kind: string }>('SELECT id, name, kind FROM users').map((u) => [u.id, u]))
    return { ...settingsOf(c.client), candidates: peopleOf(c.db, c.clientId, undefined, 'belege:write').map((id) => ({ id, name: names.get(id)!.name, side: names.get(id)!.kind === 'client' ? 'client' : 'firm' })) }
  }),
  saveApprovalSettings: client('belege:write', { active: z.boolean(), required: z.boolean(), auto: z.boolean(), steps: z.array(zStep).max(5) }, (c, i) => {
    requireStaff(c)
    if (i.active && i.steps.length === 0) throw new AppError('Bitte mindestens eine Stufe anlegen.')
    for (const s of i.steps) {
      const able = new Set(s.people.filter((id) => mayVote(c.db, id, c.clientId)))
      if (able.size !== s.people.length) throw new AppError(`Bei „${s.name}“ hat jemand kein Recht, Belege dieses Mandanten zu bearbeiten.`)
      if (able.size < s.needed) throw new AppError(`„${s.name}“ braucht mindestens ${s.needed === 2 ? 'zwei Personen' : 'eine Person'}.`)
    }
    saveClientSetting(c.db, c.clientId, 'documents', { ...i, steps: [...i.steps].sort((a, b) => a.from - b.from) })
    c.audit('save', 'approvalSettings', c.clientId, i)
    return true
  }),
  startApproval: client('belege:write', { ids: z.array(zId).min(1).max(200) }, (c, i) => {
    requireStaff(c)
    for (const id of i.ids) startApproval(c.db, c.client, readDoc(c, id), c.user.id)
    return i.ids.length
  }),
  vote: client('belege:write', { id: zId, yes: z.boolean(), comment: z.string().trim().max(1000).nullable().default(null) }, (c, i) => {
    const doc = readDoc(c, i.id)
    vote(c.db, c.client, doc, c.user, i.yes, i.comment)
    return { status: c.db.value<Doc['status']>('SELECT status FROM documents WHERE id = ?', [doc.id])! }
  }),
  withdrawApproval: client('belege:write', { id: zId }, (c, i) => {
    requireStaff(c)
    withdraw(c.db, c.clientId, readDoc(c, i.id), c.user.id)
    return true
  }),
  /** What waits for this person, what waits for others, and what was decided lately. */
  approvals: client('belege:read', {}, (c) => {
    const rows = c.db.all<Pick<Doc, 'id' | 'status' | 'name' | 'mime' | 'number' | 'date' | 'dueDate' | 'partnerName' | 'amount' | 'currency' | 'fxAmount'> & { stepName: string; at: string }>(
      `SELECT d.id, d.status, d.name, d.mime, d.number, d.date, d.dueDate, d.partnerName, d.amount, d.currency, d.fxAmount, s.name AS stepName, COALESCE(s.finishedAt, s.openedAt) AS at FROM documents d
       JOIN approvalSteps s ON s.id = (SELECT id FROM approvalSteps WHERE documentId = d.id AND status IN ('open','approved','rejected') ORDER BY round DESC, status = 'open' DESC, position DESC LIMIT 1)
       WHERE ${sightSql(c)} AND d.deletedAt IS NULL ORDER BY d.status = 'approval' DESC, COALESCE(d.dueDate, '9999'), d.id DESC LIMIT 300`,
      { clientId: c.clientId },
    )
    return rows.map((r) => ({ ...r, mine: r.status === 'approval' && mayDecide(c.db, openStep(c.db, r.id), c.user.id) }))
  }),
}

/** Numbers for the overview, the tabs and the side of the client. */
export const counts = client('belege:read', {}, (c) => {
  const p = { clientId: c.clientId }
  const count = (where: string) => c.db.value<number>(`SELECT COUNT(*) FROM documents d WHERE ${sightSql(c)} AND d.deletedAt IS NULL AND ${where}`, p) ?? 0
  const open = c.db.all<{ id: number }>(`SELECT d.id FROM documents d WHERE ${sightSql(c)} AND d.deletedAt IS NULL AND d.status = 'approval'`, p)
  const question = (side: string) => count(`EXISTS (SELECT 1 FROM documentMessages m JOIN users u ON u.id = m.userId WHERE m.documentId = d.id AND m.open = 1 AND u.kind ${side} 'staff')`)
  return {
    inbox: count(inboxSql), reading: count("d.readState = 'waiting'"), approval: open.length, mine: open.filter((d) => mayDecide(c.db, openStep(c.db, d.id), c.user.id)).length,
    booked: count("d.status = 'booked'"), questions: c.user.kind === 'staff' ? question('<>') : question('='), asked: c.user.kind === 'staff' ? question('=') : 0,
    oldest: c.db.value<string>(`SELECT MIN(d.createdAt) FROM documents d WHERE ${sightSql(c)} AND d.deletedAt IS NULL AND ${inboxSql}`, p),
    /** Receipts the people of the client still have to look over and hand to the firm. */
    toCheck: c.user.kind === 'staff' || depthOf(c.client) === 'upload' ? 0 : count(`d.status = 'new' AND NOT (d.source = 'invoicing' AND d.mime = 'application/xml') AND d.readState IS NOT 'waiting' AND ${jsonAt('d.data', '$.handedOver')} IS NULL AND ${jsonAt('d.data', '$.touched')} IS NULL`),
  }
})
