import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { type RecallKind, reasonOf, recallKind, recallXml, reversalUntil, reversalXml, type SentGroup, sentGroups } from '../../../core/bank/recall.ts'
import { sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, type RouteCtx, fileResponse, zId } from '../../module.ts'
import { getDocument, readDocument, saveDocument } from '../files/service.ts'
import { getPayments, type PaymentRow } from './payments.ts'
import { getRun, localTime, reopenPayments, type RunRow } from './runs.ts'
import { bankSettings } from './settings.ts'

export interface RecallRow {
  id: number
  clientId: number
  runId: number
  kind: RecallKind
  reason: string
  messageId: string
  amount: number
  count: number
  /** Null while a second person still has to approve it. */
  documentId: number | null
  approvedBy: number | null
  sentAt: string | null
  orderId: string | null
  /** What the bank answered; a reversal is done too when it stands on the statement. */
  result: 'done' | 'refused' | null
  closedAt: string | null
  /** The statement line on which the money went back. */
  transactionId: number | null
  createdAt: string
  createdBy: number | null
}
const stateOf = (r: RecallRow) => r.result ?? (r.transactionId && r.kind === 'reversal' ? 'done' : r.documentId === null ? 'waiting' : 'open')

export function getRecall(db: Db, clientId: number, id: number): RecallRow {
  const row = db.one<RecallRow>('SELECT * FROM bankRecalls WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diesen Rückruf gibt es nicht.')
  return row
}
export const recallsOf = (db: Db, clientId: number, runId: number, userId: number) => db.all<RecallRow>('SELECT * FROM bankRecalls WHERE clientId = ? AND runId = ? ORDER BY id DESC', [clientId, runId]).map((r) => ({ ...r, mine: r.createdBy === userId, state: stateOf(r), reasonText: reasonOf(r.kind, r.reason) ?? r.reason }))

function refuse(list: PaymentRow[], kind: RecallKind, own: number | null = null): void {
  for (const p of list) {
    if (p.kind !== 'debit' || p.runId === null) throw new AppError(`${p.name}: Zurückholen lassen sich hier nur Lastschriften aus einer Datei.`)
    if (p.recallId !== own) throw new AppError(`${p.name}: Diese Lastschrift ist schon zurückgerufen.`)
    if (p.returnedOn) throw new AppError(`${p.name}: Diese Lastschrift kam schon zurück.`)
    if (recallKind(p.date, today()) !== kind) throw new AppError(kind === 'recall' ? `${p.name}: Die Lastschrift ist schon fällig. Jetzt hilft nur ein Storno.` : `${p.name}: Die Lastschrift ist noch nicht fällig. Bis dahin geht ein Rückruf.`)
    if (kind === 'reversal' && today() > reversalUntil(p.date)) throw new AppError(`${p.name}: Ein Storno geht nur bis fünf Banktage nach der Fälligkeit, hier bis zum ${formatDate(reversalUntil(p.date))}. Bitte den Betrag überweisen.`)
  }
}

/** Takes debits back, with one file for each batch they went out with. */
export function recall(db: Db, owner: Client, ids: number[], kind: RecallKind, reason: string, userId: number | null): number[] {
  return db.tx(() => {
    const list = getPayments(db, owner.id, ids)
    refuse(list, kind)
    const why = reasonOf(kind, reason)
    if (!why) throw new AppError('Diesen Grund nehmen die Banken hier nicht an.', 'reason')
    const day = today().replaceAll('-', '').slice(2)
    // Money that leaves the account again needs the second person like a transfer.
    const waits = kind === 'reversal' && (bankSettings(owner).fourEyes || list.some((p) => p.fourEyes))
    return [...Map.groupBy(list, (p) => p.groupId!)].map(([groupId, part]) => {
      const batch = batchOf(db, owner, part, groupId)
      if (kind === 'recall' && !batch.sent.creditor.bic) throw new AppError('Beim Bankkonto fehlt der BIC. Ohne ihn nimmt die Bank keinen Rückruf an.')
      const count = db.value<number>('SELECT COUNT(*) FROM bankRecalls WHERE clientId = ? AND messageId LIKE ?', [owner.id, `OK${owner.number}-${day}-R%`])!
      const messageId = `OK${owner.number}-${day}-R${count + 1}`
      const id = db.insert('bankRecalls', { clientId: owner.id, runId: batch.run.id, kind, reason, messageId, amount: sum(part.map((p) => p.amount)), count: part.length, createdAt: new Date().toISOString(), createdBy: userId })
      for (const p of part) db.update('bankPayments', p.id, { recallId: id })
      if (!waits) makeFile(db, owner, getRecall(db, owner.id, id), batch, userId)
      return id
    })
  })
}

interface Batch {
  run: RunRow
  sent: SentGroup
  debits: SentGroup['debits']
}
/** The debits as they stand in the file that went to the bank. */
function batchOf(db: Db, owner: Client, part: PaymentRow[], groupId: string): Batch {
  const run = getRun(db, owner.id, part[0]!.runId!)
  const sent = sentGroups(new TextDecoder().decode(readDocument(db, getDocument(db, owner.id, run.documentId!)))).find((g) => g.groupId === groupId)
  const debits = part.flatMap((p) => sent?.debits.find((d) => d.endToEndId === p.endToEndId) ?? [])
  if (!sent || debits.length < part.length) throw new AppError(`Die Datei ${run.messageId} enthält diese Lastschriften nicht.`)
  return { run, sent, debits }
}

function makeFile(db: Db, owner: Client, r: RecallRow, { run, sent, debits }: Batch, userId: number | null): void {
  const xml = (r.kind === 'recall' ? recallXml : reversalXml)({ messageId: r.messageId, createdAt: localTime(), reason: r.reason, group: sent, debits })
  const documentId = saveDocument(db, {
    clientId: owner.id, name: `${r.messageId}.xml`, mime: 'application/xml', bytes: new TextEncoder().encode(xml), kind: 'bank', status: 'filed', folder: 'Zahlungsdateien', source: 'payments', userId,
    title: `${r.kind === 'recall' ? 'Rückruf' : 'Storno'} zu ${run.messageId}`, number: r.messageId, date: today(), amount: r.amount,
  })
  db.update('bankRecalls', r.id, { documentId })
}

/** The second person: only now there is a file for the bank. */
function approveRecall(db: Db, owner: Client, r: RecallRow, userId: number): void {
  if (stateOf(r) !== 'waiting') throw new AppError('Dieses Storno ist schon freigegeben oder erledigt.')
  if (r.createdBy === userId) throw new AppError('Wer ein Storno anlegt, gibt es hier nicht selbst frei. Bitte eine zweite Person.')
  const list = getPayments(db, owner.id, paymentsIn(db, r))
  refuse(list, r.kind, r.id)
  db.tx(() => {
    makeFile(db, owner, r, batchOf(db, owner, list, list[0]!.groupId!), userId)
    db.update('bankRecalls', r.id, { approvedBy: userId })
  })
}

export const fileOf = (r: RecallRow): number => {
  if (r.documentId === null) throw new AppError('Dieses Storno wartet auf die Freigabe durch eine zweite Person.')
  return r.documentId
}

/** Ids of the payments in a recall that is not refused. */
const paymentsIn = (db: Db, r: RecallRow) => db.all<{ id: number }>('SELECT id FROM bankPayments WHERE clientId = ? AND recallId = ?', [r.clientId, r.id]).map((p) => p.id)

/** What the bank answered. A recall that worked opens the payments again, a refused one leaves them as they are. */
function close(db: Db, r: RecallRow, done: boolean, userId: number | null): void {
  const state = stateOf(r)
  if (state === 'waiting' && done) throw new AppError('Dieses Storno ist noch nicht freigegeben und nicht bei der Bank.')
  if (state === 'done' || state === 'refused') throw new AppError('Dieser Rückruf ist schon erledigt.')
  db.tx(() => {
    const ids = paymentsIn(db, r)
    db.update('bankRecalls', r.id, { result: done ? 'done' : 'refused', closedAt: new Date().toISOString() })
    if (!done) db.run('UPDATE bankPayments SET recallId = NULL WHERE recallId = ?', [r.id])
    else if (r.kind === 'recall') reopenPayments(db, r.clientId, ids, `Zurückgerufen: ${reasonOf(r.kind, r.reason)}`, userId, true)
  })
}

/** A statement line that brings a reversal of ours: by the id of our batch or of the single debit. */
export function followReversal(db: Db, clientId: number, tx: { id: number; amount: number; batchId: string | null; endToEndId: string | null }): void {
  db.run(
    `UPDATE bankRecalls SET transactionId = $tx WHERE id = (SELECT r.id FROM bankRecalls r WHERE r.clientId = $clientId AND r.kind = 'reversal' AND r.documentId IS NOT NULL AND r.transactionId IS NULL AND COALESCE(r.result, '') <> 'refused' AND r.amount = -$amount
       AND (r.messageId || '-1' = $batch OR EXISTS (SELECT 1 FROM bankPayments p WHERE p.recallId = r.id AND r.count = 1 AND p.endToEndId = $ref)) LIMIT 1)`,
    { tx: tx.id, clientId, amount: tx.amount, batch: tx.batchId, ref: tx.endToEndId },
  )
}

export const recallsApi = {
  recall: client('bank:commit', { ids: z.array(zId).min(1).max(5000), kind: z.enum(['recall', 'reversal']), reason: z.string().max(8) }, (c, i) => {
    const ids = recall(c.db, c.client, i.ids, i.kind, i.reason, c.user.id)
    c.audit(i.kind, 'bankRecall', ids[0]!, i)
    return { ids, waiting: ids.some((id) => getRecall(c.db, c.clientId, id).documentId === null) }
  }),
  approveRecall: client('bank:commit', { id: zId }, (c, i) => {
    approveRecall(c.db, c.client, getRecall(c.db, c.clientId, i.id), c.user.id)
    c.audit('approve', 'bankRecall', i.id)
    return true
  }),
  recallDone: client('bank:commit', { id: zId, done: z.boolean() }, (c, i) => {
    close(c.db, getRecall(c.db, c.clientId, i.id), i.done, c.user.id)
    c.audit(i.done ? 'done' : 'refused', 'bankRecall', i.id)
    return true
  }),
}
export const recallRoutes = {
  'GET /bank/:clientId/recalls/:id/file': (c: RouteCtx) => {
    const owner = c.requireClient(Number(c.params.clientId), 'bank:read')
    const doc = getDocument(c.db, owner.id, fileOf(getRecall(c.db, owner.id, Number(c.params.id))))
    return fileResponse(readDocument(c.db, doc), doc.name, doc.mime, false)
  },
}
