import { z } from 'zod'
import { formatDate } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, client, type ClientCtx, zDate, zId } from '../../module.ts'
import { openNames } from '../files/service.ts'
import { type EntryRow, getEntry, onDeleted } from '../ledger/service.ts'
import { askClient, reopenRequest, requireStaff, settleRequest, withdrawRequest } from '../portal/service.ts'

export interface EntryNote {
  id: number
  text: string
  /** Something to do, open until somebody ticks it off. */
  todo: boolean
  doneAt: string | null
  by: string | null
  at: string
}
export interface EntryQuestion {
  id: number
  text: string
  due: string | null
  status: 'open' | 'answered' | 'done'
  answer: string | null
  answeredBy: string | null
  answeredAt: string | null
  by: string | null
  at: string
  files: { documentId: number; name: string }[]
}
export interface OpenNote {
  kind: 'todo' | 'question'
  id: number
  state: 'open' | 'answered'
  text: string
  answer: string | null
  at: string
  due: string | null
  entry: Pick<EntryRow, 'id' | 'date' | 'amount' | 'side' | 'account' | 'contra' | 'text' | 'doc1' | 'reversal'>
}

/** Questions carry the number of the posting and count up, so that several can wait at the same time. */
const prefix = (entryId: number) => `posting:${entryId}:`
const entryOf = "CAST(substr(r.ref, 9, instr(substr(r.ref, 9), ':') - 1) AS INTEGER)"

const notesOf = (db: Db, clientId: number, entryId: number): EntryNote[] =>
  db.all<Omit<EntryNote, 'todo'> & { todo: number }>('SELECT n.id, n.text, n.todo, n.doneAt, u.name AS by, n.at FROM entryNotes n LEFT JOIN users u ON u.id = n.userId WHERE n.clientId = ? AND n.entryId = ? ORDER BY n.id', [clientId, entryId]).map((n) => ({ ...n, todo: Boolean(n.todo) }))

function questionsOf(c: ClientCtx, entryId: number): EntryQuestion[] {
  const { db, clientId } = c
  const named = openNames(c)
  const rows = db.all<Omit<EntryQuestion, 'files'>>(
    `SELECT r.id, r.title AS text, r.due, r.status, r.answer, a.name AS answeredBy, r.answeredAt, u.name AS by, r.createdAt AS at FROM portalRequests r LEFT JOIN users u ON u.id = r.createdBy LEFT JOIN users a ON a.id = r.answeredBy
     WHERE r.clientId = ? AND r.ref LIKE ? AND r.status <> 'withdrawn' ORDER BY r.id`, [clientId, `${prefix(entryId)}%`])
  return rows.map((r) => ({ ...r, files: db.all<{ documentId: number; name: string }>('SELECT f.documentId, d.name FROM portalRequestFiles f JOIN documents d ON d.id = f.documentId WHERE f.requestId = ? AND d.deletedAt IS NULL ORDER BY d.id', [r.id]).map((f) => ({ ...f, name: named(f.documentId, f.name) })) }))
}

/** Marks for the journal: how many notes a posting has and whether a question waits. */
export function entryMarks(db: Db, clientId: number): Map<number, { notes: number; question: 'open' | 'answered' | null }> {
  const marks = new Map(db.all<{ entryId: number; notes: number }>('SELECT entryId, COUNT(*) AS notes FROM entryNotes WHERE clientId = ? GROUP BY entryId', [clientId]).map((n) => [n.entryId, { notes: n.notes, question: null as 'open' | 'answered' | null }]))
  for (const q of db.all<{ entryId: number; status: 'open' | 'answered' }>(`SELECT ${entryOf} AS entryId, MIN(r.status) AS status FROM portalRequests r WHERE r.clientId = ? AND r.ref LIKE 'posting:%' AND r.status IN ('open','answered') GROUP BY entryId`, [clientId])) {
    marks.set(q.entryId, { notes: marks.get(q.entryId)?.notes ?? 0, question: q.status })
  }
  return marks
}

/** Everything somebody still has to look at: answers first, then to-dos and questions that wait for the client. */
export function openNotes(db: Db, clientId: number): OpenNote[] {
  const entry = 'e.id AS entryId, e.date, e.amount, e.side, e.account, e.contra, e.text AS entryText, e.doc1, e.reversal'
  type Raw = Omit<OpenNote, 'entry'> & Omit<OpenNote['entry'], 'id' | 'text'> & { entryId: number; entryText: string | null }
  return db
    .all<Raw>(
      `SELECT 'question' AS kind, r.id, r.status AS state, r.title AS text, r.answer, r.createdAt AS at, r.due, ${entry} FROM portalRequests r JOIN entries e ON e.id = ${entryOf} AND e.clientId = r.clientId
       WHERE r.clientId = $clientId AND r.ref LIKE 'posting:%' AND r.status IN ('open','answered')
       UNION ALL SELECT 'todo', n.id, 'open', n.text, NULL, n.at, NULL, ${entry} FROM entryNotes n JOIN entries e ON e.id = n.entryId WHERE n.clientId = $clientId AND n.todo = 1 AND n.doneAt IS NULL
       ORDER BY 3, 1 DESC, 6, 2`,
      { clientId },
    )
    .map(({ entryId, entryText, date, amount, side, account, contra, doc1, reversal, ...n }) => ({ ...n, entry: { id: entryId, text: entryText, date, amount, side, account, contra, doc1, reversal } }))
}

export function addNote(db: Db, clientId: number, input: { entryId: number; text: string; todo: boolean }, userId: number | null): number {
  getEntry(db, clientId, input.entryId)
  return db.insert('entryNotes', { clientId, entryId: input.entryId, text: input.text, todo: input.todo, userId, at: new Date().toISOString() })
}

export function askAboutEntry(db: Db, clientId: number, input: { entryId: number; text: string; due?: string | null }, userId: number | null): number {
  const e = getEntry(db, clientId, input.entryId)
  const about = `Es geht um die Buchung vom ${formatDate(e.date)} über ${formatEuro(e.amount)}${e.text ? `: ${e.text}` : ''}${e.doc1 ? `, Beleg ${e.doc1}` : ''}.`
  const count = db.value<number>('SELECT COUNT(*) FROM portalRequests WHERE clientId = ? AND ref LIKE ?', [clientId, `${prefix(e.id)}%`])!
  return askClient(db, { clientId, kind: 'question', area: 'belege', title: input.text, text: about, due: input.due, ref: `${prefix(e.id)}${count + 1}`, userId })
}

function noteOf(db: Db, clientId: number, id: number): { id: number; entryId: number; text: string } {
  const row = db.one<{ id: number; entryId: number; text: string }>('SELECT id, entryId, text FROM entryNotes WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Notiz gibt es nicht.', undefined, 404)
  return row
}

// A posting that is gone has no open questions. Its notes go with it in the database.
onDeleted((db, entry) => {
  for (const { ref } of db.all<{ ref: string }>("SELECT ref FROM portalRequests WHERE clientId = ? AND ref LIKE ? AND status = 'open'", [entry.clientId, `${prefix(entry.id)}%`])) withdrawRequest(db, ref)
})

const text = z.string().trim().min(1, 'Bitte einen Text eingeben.')
export const notesApi = {
  /** People of the client see the questions they were asked, never the notes of the firm. */
  entryNotes: client('rewe:read', { entryId: zId }, (c, i) => {
    getEntry(c.db, c.clientId, i.entryId)
    return { notes: c.user.kind === 'staff' ? notesOf(c.db, c.clientId, i.entryId) : [], questions: c.can('belege:read') ? questionsOf(c, i.entryId) : [] }
  }),
  openNotes: client('rewe:read', {}, (c) => {
    requireStaff(c.user)
    return openNotes(c.db, c.clientId)
  }),
  addNote: client('rewe:write', { entryId: zId, text: text.max(2000), todo: z.boolean() }, (c, i) => {
    requireStaff(c.user)
    const id = addNote(c.db, c.clientId, i, c.user.id)
    c.audit('create', 'entryNote', id, i)
    return { id }
  }),
  finishNote: client('rewe:write', { id: zId, done: z.boolean() }, (c, i) => {
    requireStaff(c.user)
    noteOf(c.db, c.clientId, i.id)
    c.db.update('entryNotes', i.id, { doneAt: i.done ? new Date().toISOString() : null })
    c.audit(i.done ? 'finish' : 'reopen', 'entryNote', i.id)
    return true
  }),
  removeNote: client('rewe:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    c.audit('delete', 'entryNote', i.id, noteOf(c.db, c.clientId, i.id))
    c.db.remove('entryNotes', i.id)
    return true
  }),
  askAboutEntry: client('rewe:write', { entryId: zId, text: text.max(300), due: zDate.nullable().optional() }, (c, i) => {
    requireStaff(c.user)
    const id = askAboutEntry(c.db, c.clientId, i, c.user.id)
    c.audit('ask', 'request', id, i)
    return { id }
  }),
  /** Accepts the answer, or with a text asks back. */
  settleQuestion: client('rewe:write', { id: zId, again: z.string().trim().min(2).max(2000).optional() }, (c, i) => {
    requireStaff(c.user)
    if (!c.db.value("SELECT 1 FROM portalRequests WHERE id = ? AND clientId = ? AND ref LIKE 'posting:%' AND status <> 'withdrawn'", [i.id, c.clientId])) throw new AppError('Diese Frage gibt es nicht.', undefined, 404)
    if (i.again) reopenRequest(c.db, c.clientId, i.id, i.again)
    else settleRequest(c.db, c.clientId, i.id)
    c.audit(i.again ? 'open' : 'done', 'request', i.id)
    return true
  }),
}
