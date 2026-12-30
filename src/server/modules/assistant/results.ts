import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { plain } from '../../../core/handbook/markdown.ts'
import { type Db, json } from '../../db.ts'
import { AppError, client, type ClientCtx, zId } from '../../module.ts'
import { reportPdf } from '../../pdf.ts'
import { requireStaff } from '../documents/access.ts'
import { saveDocument } from '../files/service.ts'
import { letterValues } from '../practice/letters.ts'
import { getChat } from './chat.ts'
import { markdownContent } from './markdownPdf.ts'

/** What becomes of an answer: a note in the client's documents, or a letter to go on with. */
const zAddress = z.object({ name: z.string().max(200), contact: z.string().max(120).nullable().optional(), street: z.string().max(120).nullable().optional(), zip: z.string().max(12).nullable().optional(), city: z.string().max(80).nullable().optional() }).partial()
const zDraft = { office: z.boolean(), to: zAddress, subject: z.string().trim().max(200), body: z.string().max(30_000) }
interface DraftRow {
  id: number
  clientId: number
  userId: number
  office: number
  address: string
  subject: string
  body: string
  createdAt: string
  updatedAt: string
}
const draftRow = (c: ClientCtx, id: number): DraftRow => {
  const row = c.db.one<DraftRow>('SELECT * FROM assistantDrafts WHERE id = ? AND clientId = ?', [id, c.clientId])
  if (!row) throw new AppError('Diesen Entwurf gibt es nicht mehr.', undefined, 404)
  return row
}
export const dropDraft = (db: Db, clientId: number, id: number): void => void db.run('DELETE FROM assistantDrafts WHERE id = ? AND clientId = ?', [id, clientId])

function answerOf(c: ClientCtx, messageId: number): { answer: string; question: string } {
  const row = c.db.one<{ chatId: number; answer: string | null; question: string }>('SELECT chatId, answer, question FROM assistantMessages WHERE id = ?', [messageId])
  if (!row?.answer || !getChat(c, row.chatId)) throw new AppError('Diese Antwort gibt es nicht.', undefined, 404)
  return { answer: row.answer, question: row.question }
}

const greets = /^(sehr geehrte|liebe[rs]?\b|guten (tag|morgen)|hallo\b)/im
/** Splits a letter as it came from the model; anything else gets salutation and closing around it. */
export function letterFrom(text: string, values: Record<string, string>): { subject: string; body: string } {
  const clean = plain(text).replace(/^#{1,6}\s+/gm, '').replace(/^\s*[*•]\s+/gm, '- ').trim()
  const [first = '', ...rest] = clean.split('\n')
  if (greets.test(clean)) {
    const titled = !greets.test(first)
    return { subject: titled ? first.replace(/^betreff:?\s*/i, '').trim().slice(0, 200) : '', body: (titled ? rest.join('\n') : clean).trim() }
  }
  return { subject: '', body: `${values.anrede},\n\n${clean}\n\nMit freundlichen Grüßen\n\n${values.unterzeichner}` }
}

export const resultApi = {
  /** For the firm only, as a PDF that the search finds. */
  saveNote: client('belege:write', { messageId: zId, title: z.string().trim().min(3, 'Titel fehlt').max(120) }, async (c, i) => {
    requireStaff(c)
    const { answer, question } = answerOf(c, i.messageId)
    const bytes = await reportPdf(c.db, c.client, { title: 'Notiz', subtitle: i.title, content: { stack: [...markdownContent(answer), { text: `Entstanden mit der KI am ${formatDate(today())} von ${c.user.name}. Frage: ${question.replace(/\s+/g, ' ').slice(0, 400)}`, style: 'muted', margin: [0, 14, 0, 0] }], fontSize: 10 } })
    return c.db.tx(() => {
      const id = saveDocument(c.db, { clientId: c.clientId, name: `Notiz ${i.title.replace(/[/\\:*?"<>|]+/g, ' ').slice(0, 100)}.pdf`, mime: 'application/pdf', bytes, kind: 'other', status: 'filed', folder: 'Notizen', title: i.title, date: today(), text: `${i.title}\n${plain(answer)}`, source: 'assistant', userId: c.user.id })
      c.db.update('documents', id, { internal: 1 })
      c.audit('note', 'document', id, { title: i.title })
      return { id }
    })
  }),
  draftFromAnswer: client('belege:write', { messageId: zId }, (c, i) => {
    requireStaff(c)
    const { subject, body } = letterFrom(answerOf(c, i.messageId).answer, letterValues(c.db, c.client, c.user.name))
    const at = new Date().toISOString()
    return { id: c.db.insert('assistantDrafts', { clientId: c.clientId, userId: c.user.id, office: false, subject, body, createdAt: at, updatedAt: at }) }
  }),
  drafts: client('belege:write', {}, (c) => {
    requireStaff(c)
    return c.db.all<Pick<DraftRow, 'id' | 'subject' | 'office' | 'updatedAt'> & { author: string }>('SELECT d.id, d.subject, d.office, d.updatedAt, u.name AS author FROM assistantDrafts d JOIN users u ON u.id = d.userId WHERE d.clientId = ? ORDER BY d.updatedAt DESC', [c.clientId]).map((d) => ({ ...d, office: Boolean(d.office) }))
  }),
  draft: client('belege:write', { id: zId }, (c, i) => {
    requireStaff(c)
    const { address, office, ...row } = draftRow(c, i.id)
    return { ...row, office: Boolean(office), to: json<z.output<typeof zAddress>>(address, {}) }
  }),
  saveDraft: client('belege:write', { id: zId.optional(), ...zDraft }, (c, { id, to, ...i }) => {
    requireStaff(c)
    const row = { ...i, address: JSON.stringify(to), updatedAt: new Date().toISOString() }
    if (id) c.db.update('assistantDrafts', draftRow(c, id).id, row)
    else id = c.db.insert('assistantDrafts', { ...row, clientId: c.clientId, userId: c.user.id, createdAt: row.updatedAt })
    return { id }
  }),
  removeDraft: client('belege:write', { id: zId }, (c, i) => {
    requireStaff(c)
    dropDraft(c.db, c.clientId, draftRow(c, i.id).id)
    return true
  }),
}
