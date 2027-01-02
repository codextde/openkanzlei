import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { AppError, firm, zDate, zId } from '../../module.ts'
import { isChief } from '../../access.ts'
import { berlinDay } from '../../rows.ts'
import { noteKinds } from './kinds.ts'
import { mailsOf } from './mails.ts'
import { inSight, mustBeStaff, mustSee, rowOf, seen } from './rights.ts'
import { addTask } from './tasks.ts'

export const noteSchema = `
  CREATE TABLE clientNotes (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), date TEXT NOT NULL, kind TEXT NOT NULL, person TEXT, subject TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
    taskId INTEGER REFERENCES firmTasks(id) ON DELETE SET NULL, createdAt TEXT NOT NULL, createdBy INTEGER, changedAt TEXT);
  CREATE INDEX clientNotesByClient ON clientNotes(clientId, date);
  CREATE INDEX clientNotesByDate ON clientNotes(date);`

export interface NoteRow {
  id: number
  clientId: number
  date: string
  kind: keyof typeof noteKinds
  /** Who it was on the client's side. */
  person: string | null
  subject: string
  text: string
  /** The follow-up. */
  taskId: number | null
  createdAt: string
  createdBy: number | null
  changedAt: string | null
}
export type NoteView = NoteRow & { clientName: string; clientNumber: number; userName: string | null; followUp: string | null; followDone: number | null }

export function addNote(db: Db, { followUp, ...n }: Pick<NoteRow, 'clientId' | 'date' | 'kind' | 'person' | 'subject' | 'text' | 'createdBy'> & { followUp?: { due: string; userId: number | null } | null }): number {
  const taskId = followUp ? followUpTask(db, n, followUp) : null
  return db.insert('clientNotes', { ...n, taskId, createdAt: new Date().toISOString() })
}
const followUpTask = (db: Db, n: Pick<NoteRow, 'clientId' | 'subject' | 'text' | 'createdBy'>, f: { due: string; userId: number | null }) =>
  addTask(db, { clientId: n.clientId, title: `Nachfassen: ${n.subject}`, text: n.text || null, due: f.due, userId: f.userId ?? n.createdBy, link: `/mandanten?id=${n.clientId}`, createdBy: n.createdBy })

/** Everything that went back and forth with a client, from all the places it is kept in. */
export interface Contact {
  source: 'post' | 'mailing' | 'invoice' | 'mail'
  id: number
  date: string
  title: string
  detail: string | null
  href: string | null
  /** A mail only this person sees. */
  private?: boolean
}
const history = `
  SELECT 'post' AS source, id, date, subject AS title, CASE direction WHEN 'in' THEN 'Eingang: ' ELSE 'Ausgang: ' END || partner AS detail, '/post?id=' || id AS href FROM postItems WHERE clientId = $id AND status <> 'draft'
  UNION ALL SELECT 'mailing', r.id, ${berlinDay('r.sentAt')}, m.subject, 'Rundschreiben an ' || r.email, '/mandanten?ansicht=rundschreiben&rundschreiben=' || m.id FROM mailingRecipients r JOIN mailings m ON m.id = r.mailingId WHERE r.clientId = $id AND r.state = 'sent'
  UNION ALL SELECT 'invoice', id, date, CASE kind WHEN 'credit' THEN 'Storno ' WHEN 'advance' THEN 'Vorschuss ' ELSE 'Rechnung ' END || number, NULLIF(title, 'Rechnung'), '/honorare?id=' || id FROM feeInvoices WHERE clientId = $id AND status = 'issued'`

export const noteApi = {
  notes: firm('kanzlei:read', { clientId: zId.optional(), userId: zId.optional(), search: z.string().trim().max(100).optional(), open: z.boolean().default(false) }, (c, i) => {
    if (i.clientId) mustSee(c, i.clientId, 'read')
    return c.db.all<NoteView>(
      `SELECT n.*, c.name AS clientName, c.number AS clientNumber, u.name AS userName, t.due AS followUp, t.status = 'done' AS followDone FROM clientNotes n JOIN clients c ON c.id = n.clientId LEFT JOIN users u ON u.id = n.createdBy LEFT JOIN firmTasks t ON t.id = n.taskId
       WHERE ${inSight('n.clientId')} AND ($clientId IS NULL OR n.clientId = $clientId) AND ($userId IS NULL OR n.createdBy = $userId) AND ($open = 0 OR t.status <> 'done')
       AND ($search IS NULL OR n.subject LIKE $search OR n.text LIKE $search OR n.person LIKE $search OR c.name LIKE $search) ORDER BY n.date DESC, n.id DESC LIMIT 2000`,
      { seen: seen(c), clientId: i.clientId, userId: i.userId, open: Number(i.open), search: i.search ? `%${i.search}%` : null })
  }),
  clientHistory: firm('kanzlei:read', { clientId: zId }, (c, i) => {
    mustSee(c, i.clientId, 'read')
    return [...c.db.all<Contact>(`${history} ORDER BY date DESC LIMIT 300`, { id: i.clientId }), ...mailsOf(c, i.clientId)].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 300)
  }),
  saveNote: firm('kanzlei:write', { id: zId.optional(), clientId: zId, date: zDate, kind: z.enum(Object.keys(noteKinds) as [keyof typeof noteKinds]), person: z.string().trim().max(120).nullable(), subject: z.string().trim().min(2, 'Worum ging es?').max(200), text: z.string().trim().max(20_000), followUp: z.object({ due: zDate, userId: zId.nullable() }).nullable().optional() }, (c, { id, followUp, ...i }) => {
    mustSee(c, i.clientId)
    if (i.date > today()) throw new AppError('Das Gespräch liegt in der Zukunft. Dafür gibt es Aufgaben.', 'date')
    if (followUp && followUp.due < i.date) throw new AppError('Die Wiedervorlage liegt vor dem Gespräch.', 'due')
    mustBeStaff(c, followUp?.userId)
    if (!id) {
      const noteId = addNote(c.db, { ...i, person: i.person || null, createdBy: c.user.id, followUp })
      c.audit('create', 'note', noteId)
      return { id: noteId }
    }
    const row = rowOf<NoteRow>(c, 'clientNotes', id, 'Diese Notiz')
    if (row.clientId !== i.clientId) throw new AppError('Diese Notiz gehört zu einem anderen Mandanten.')
    if (row.createdBy !== c.user.id && !isChief(c.user)) throw new AppError('Notizen ändert nur, wer sie geschrieben hat.', undefined, 403)
    const taskId = row.taskId ?? (followUp ? followUpTask(c.db, { ...i, createdBy: c.user.id }, followUp) : null)
    if (row.taskId && followUp) c.db.run("UPDATE firmTasks SET due = ?, userId = ? WHERE id = ? AND status <> 'done'", [followUp.due, followUp.userId, row.taskId])
    c.db.update('clientNotes', id, { ...i, person: i.person || null, taskId, changedAt: new Date().toISOString() })
    c.audit('update', 'note', id, { before: row })
    return { id }
  }),
  removeNote: firm('kanzlei:write', { id: zId }, (c, i) => {
    const row = rowOf<NoteRow>(c, 'clientNotes', i.id, 'Diese Notiz')
    if (row.createdBy !== c.user.id && !isChief(c.user)) throw new AppError('Notizen löscht nur, wer sie geschrieben hat.', undefined, 403)
    c.audit('delete', 'note', i.id, row)
    return c.db.remove('clientNotes', i.id) > 0
  }),
}
