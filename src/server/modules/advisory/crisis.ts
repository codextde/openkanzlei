import { z } from 'zod'
import { assessCrisis, crisisFindings, crisisLetter } from '../../../core/advisory/crisis.ts'
import { today, year } from '../../../core/dates.ts'
import { AppError, client, type Ctx, zDate, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { createLetter } from '../practice/post.ts'
import { letterValues } from '../practice/letters.ts'
import { suggest } from './books.ts'
import { getCase } from './cases.ts'

export interface Notice {
  id: number
  caseId: number | null
  date: string
  findings: string[]
  postId: number | null
  /** draft: the letter has not left the firm. gone: the draft was deleted. */
  state: 'sent' | 'draft' | 'gone'
  documentId: number | null
  confirmedOn: string | null
  note: string | null
  person: string | null
}
function mustWrite(c: Ctx & { clientId: number }): void {
  if (!c.can('kanzlei:write', c.clientId)) throw new AppError('Für die Post der Kanzlei fehlt das Recht.', undefined, 403)
}
function crisisCase(c: Ctx & { clientId: number }, id: number) {
  const row = getCase(c.db, c.clientId, id)
  if (row.kind !== 'crisis') throw new AppError('Das ist kein Krisencheck.')
  return row.input
}

export const crisisApi = {
  /** The figures of today's books, for a check that is already there. */
  crisisFigures: client('beratung:read', {}, (c) => suggest(c.db, c.client, 'crisis')),
  notices: client('beratung:read', {}, (c) =>
    readRows('Hinweis zur Krise', c.db.all<Omit<Notice, 'findings' | 'state'> & { findings: string; status: string | null }>(
      `SELECT n.id, n.caseId, n.date, n.findings, n.postId, n.confirmedOn, n.note, u.name AS person, p.status, p.documentId FROM advisoryNotices n LEFT JOIN users u ON u.id = n.createdBy LEFT JOIN postItems p ON p.id = n.postId WHERE n.clientId = ? ORDER BY n.id DESC`, [c.clientId]), ({ status, findings, ...n }): Notice => ({ ...n, findings: JSON.parse(findings) as string[], state: status === 'done' ? 'sent' : status ? 'draft' : 'gone' }))),
  noticeDraft: client('beratung:read', { caseId: zId }, (c, i) => {
    mustWrite(c)
    const input = crisisCase(c, i.caseId)
    const { anrede } = letterValues(c.db, c.client, c.user.name)
    return { subject: 'Hinweis auf einen möglichen Insolvenzgrund', body: `${crisisLetter(input, assessCrisis(input), { salutation: anrede!, company: c.client.name, year: String(year(input.date)) })}\n\nMit freundlichen Grüßen\n\n\n${c.user.name}` }
  }),
  /** The letter goes through the firm's post book; the log keeps what was said, even when the check is deleted. */
  sendNotice: client('beratung:write', { caseId: zId, subject: z.string().trim().min(3, 'Betreff fehlt').max(200), body: z.string().trim().min(50, 'Der Text ist zu kurz').max(12_000) }, (c, i) => {
    mustWrite(c)
    const input = crisisCase(c, i.caseId)
    return c.db.tx(() => {
      const postId = createLetter(c.db, { clientId: c.clientId, templateKey: null, subject: i.subject, body: i.body, userId: c.user.id, userName: c.user.name })
      const id = c.db.insert('advisoryNotices', { clientId: c.clientId, caseId: i.caseId, date: today(), findings: JSON.stringify(crisisFindings(input, assessCrisis(input))), body: i.body, postId, createdAt: new Date().toISOString(), createdBy: c.user.id })
      c.audit('notice', 'advisoryCase', i.caseId, { id, postId })
      return { id, postId }
    })
  }),
  confirmNotice: client('beratung:write', { id: zId, confirmedOn: zDate.nullable(), note: z.string().trim().max(1000).nullable() }, (c, i) => {
    mustWrite(c)
    if (!c.db.value('SELECT id FROM advisoryNotices WHERE id = ? AND clientId = ?', [i.id, c.clientId])) throw new AppError('Diesen Hinweis gibt es nicht.', undefined, 404)
    if (i.confirmedOn && i.confirmedOn > today()) throw new AppError('Der Tag liegt in der Zukunft.', 'confirmedOn')
    c.db.update('advisoryNotices', i.id, { confirmedOn: i.confirmedOn, note: i.note })
    c.audit('confirm', 'advisoryNotice', i.id, i)
    return true
  }),
}
