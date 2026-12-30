import { writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type User } from '../../module.ts'
import { notify } from '../portal/service.ts'
import type { Doc } from './store.ts'

export interface Message {
  id: number
  /** note: only the firm sees it. */
  kind: 'question' | 'answer' | 'note'
  text: string
  open: number
  at: string
  userId: number | null
  name: string | null
  side: 'firm' | 'client'
}

export const messagesOf = (db: Db, documentId: number, user: User): Message[] =>
  db.all<Message>(
    `SELECT m.id, m.kind, m.text, m.open, m.at, m.userId, u.name, CASE u.kind WHEN 'client' THEN 'client' ELSE 'firm' END AS side FROM documentMessages m LEFT JOIN users u ON u.id = m.userId
     WHERE m.documentId = ? AND (m.kind <> 'note' OR ?) ORDER BY m.id`,
    [documentId, user.kind === 'staff'],
  )

/** A question of the other side is answered by writing back; the thread stays with the document. */
export function writeMessage(db: Db, clientId: number, doc: Doc, user: User, text: string, note: boolean): void {
  const staff = user.kind === 'staff'
  if (note && !staff) throw new AppError('Notizen gibt es nur in der Kanzlei.')
  const waiting = db.one<{ id: number; kind: string }>(
    `SELECT m.id, u.kind FROM documentMessages m LEFT JOIN users u ON u.id = m.userId WHERE m.documentId = ? AND m.kind = 'question' AND m.open = 1 ORDER BY m.id DESC LIMIT 1`,
    [doc.id],
  )
  const answers = !note && waiting !== null && (waiting.kind === 'client') === staff
  const kind = note ? 'note' : answers ? 'answer' : 'question'
  if (answers) db.run("UPDATE documentMessages SET open = 0 WHERE documentId = ? AND kind = 'question'", [doc.id])
  db.insert('documentMessages', { clientId, documentId: doc.id, kind, text, open: kind === 'question' ? 1 : 0, at: new Date().toISOString(), userId: user.id })
  writeAudit(db, user.id, clientId, kind, 'document', doc.id, { text })
  if (note) return
  const about = doc.partnerName ?? doc.title ?? doc.name
  notify(db, { clientId, to: staff ? 'client' : 'firm', permission: 'belege:read', title: `${kind === 'answer' ? 'Antwort' : 'Frage'} zu einem Beleg: ${about}`, text, href: `/m/${clientId}/belege/${doc.id}`, except: user.id })
}

export const closeQuestions = (db: Db, documentId: number): void => void db.run("UPDATE documentMessages SET open = 0 WHERE documentId = ? AND kind = 'question'", [documentId])
