import { z } from 'zod'
import { addDays, formatDate, today } from '../../../core/dates.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { mailReady, sendMail } from '../../mail.ts'
import { AppError, type Ctx, firm, zDate, zId } from '../../module.ts'
import { notify } from '../portal/service.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { fillLetter, letterTemplate, letterValues } from './letters.ts'
import { keepSent } from './mails.ts'
import { createLetter } from './post.ts'
import { inSight, mustBeStaff, mustSee, rowOf, seen } from './rights.ts'

export interface RequestRow {
  id: number
  clientId: number
  engagementId: number | null
  title: string
  due: string
  status: 'open' | 'complete' | 'void'
  /** Days between two reminders; 0 turns them off. */
  every: number
  reminders: number
  sentAt: string | null
  remindedAt: string | null
  nextAt: string | null
  userId: number | null
  createdAt: string
  createdBy: number | null
}
export interface RequestItem {
  id: number
  requestId: number
  position: number
  title: string
  receivedAt: string | null
  note: string | null
}
export type RequestView = RequestRow & { clientName: string; clientNumber: number; email: string | null; userName: string | null; items: RequestItem[] }

const load = (c: Ctx, id: number) => rowOf<RequestRow>(c, 'documentRequests', id, 'Diese Anforderung')
const itemsOf = (db: Db, id: number) => db.all<RequestItem>('SELECT * FROM requestItems WHERE requestId = ? ORDER BY position', [id])
const missing = (db: Db, id: number) => itemsOf(db, id).filter((r) => !r.receivedAt)

/** Text and list of what is still missing, for e-mail and letter. */
function textOf(db: Db, r: RequestRow, userName: string) {
  const values = {
    ...letterValues(db, getClient(db, r.clientId), userName), betreff: r.title, frist: formatDate(r.due > today() ? r.due : addDays(today(), 7)), anfrage: formatDate((r.sentAt ?? r.createdAt).slice(0, 10)),
    unterlagen: missing(db, r.id).map((i) => `- ${i.title}`).join('\n'),
  }
  return { key: r.sentAt ? 'erinnerung' : 'unterlagen', values }
}

const sent = (db: Db, r: RequestRow) => {
  const now = new Date().toISOString()
  const base = r.due > today() ? r.due : today()
  db.update('documentRequests', r.id, { ...(r.sentAt ? { reminders: r.reminders + 1, remindedAt: now } : { sentAt: now }), nextAt: r.every ? addDays(base, r.sentAt ? r.every : 1) : null })
}

async function mailRequest(db: Db, r: RequestRow, to: string, userName: string, userId: number | null): Promise<void> {
  const { key, values } = textOf(db, r, userName)
  const text = fillLetter(letterTemplate(db, key), values)
  const own = getSetting<FirmProfile>(db, 'firm', { name: '' })
  await sendMail(db, { to, subject: text.subject, text: text.body, fromName: own.name, replyTo: own.email, sent: (message) => keepSent(db, message, { clientId: r.clientId, to, userId }) })
}

/** Reminds by e-mail where one is due; without a mail server or address the clerk gets a line instead. */
export async function remindJob(db: Db): Promise<void> {
  const due = db.all<RequestRow & { email: string | null }>("SELECT r.*, c.email FROM documentRequests r JOIN clients c ON c.id = r.clientId WHERE r.status = 'open' AND r.sentAt IS NOT NULL AND r.nextAt <= ? AND r.reminders < 3", [today()])
  for (const { email, ...r } of due) {
    if (mailReady(db) && email) {
      const name = r.userId ? (db.value<string>('SELECT name FROM users WHERE id = ?', [r.userId]) ?? '') : ''
      try {
        await mailRequest(db, r, email, name, null)
        sent(db, r)
        continue
      } catch (error) {
        console.error('practice.remind', r.id, error)
      }
    }
    if (r.userId) notify(db, { userId: r.userId, clientId: r.clientId, title: `Unterlagen fehlen noch: ${r.title}`, href: '/post?ansicht=anforderungen' })
    db.update('documentRequests', r.id, { nextAt: addDays(today(), Math.max(1, r.every)) })
  }
}

export const requestApi = {
  requests: firm('kanzlei:read', { clientId: zId.optional(), state: z.enum(['open', 'all']).default('open') }, (c, i) => {
    const rows = c.db.all<Omit<RequestView, 'items'>>(
      `SELECT r.*, c.name AS clientName, c.number AS clientNumber, c.email, u.name AS userName FROM documentRequests r JOIN clients c ON c.id = r.clientId LEFT JOIN users u ON u.id = r.userId
       WHERE ${inSight('r.clientId')} AND ($clientId IS NULL OR r.clientId = $clientId) AND ($state = 'all' OR r.status = 'open') ORDER BY r.status <> 'open', r.due, r.id DESC LIMIT 1000`,
      { seen: seen(c), clientId: i.clientId, state: i.state },
    )
    const items = Map.groupBy(c.db.all<RequestItem>('SELECT * FROM requestItems ORDER BY position'), (r) => r.requestId)
    return { mailReady: mailReady(c.db), rows: rows.map((r): RequestView => ({ ...r, items: items.get(r.id) ?? [] })) }
  }),
  saveRequest: firm(
    'kanzlei:write',
    { id: zId.optional(), clientId: zId, engagementId: zId.nullable().optional(), title: z.string().trim().min(3, 'Wofür fehlen die Unterlagen?').max(160), due: zDate, every: z.number().int().min(0).max(60).default(7), userId: zId.nullable(), items: z.array(z.string().trim().min(1).max(300)).min(1, 'Bitte mindestens eine Unterlage nennen').max(100) },
    (c, { id, items, ...i }) => {
      mustSee(c, i.clientId)
      mustBeStaff(c, i.userId)
      if (id) {
        const before = load(c, id)
        if (before.status !== 'open') throw new AppError('Diese Anforderung ist abgeschlossen.')
        if (before.clientId !== i.clientId) throw new AppError('Der Mandant einer Anforderung bleibt. Bitte eine neue anlegen.', 'clientId')
        c.db.update('documentRequests', id, i)
      } else id = c.db.insert('documentRequests', { ...i, createdAt: new Date().toISOString(), createdBy: c.user.id })
      const old = new Map(itemsOf(c.db, id).map((r) => [r.title, r]))
      c.db.run('DELETE FROM requestItems WHERE requestId = ?', [id])
      items.forEach((title, position) => c.db.insert('requestItems', { requestId: id, position, title, receivedAt: old.get(title)?.receivedAt, note: old.get(title)?.note }))
      c.audit('save', 'documentRequest', id, { ...i, items })
      return { id }
    },
  ),
  receiveItem: firm('kanzlei:write', { id: zId, received: z.boolean() }, (c, i) => {
    const item = c.db.one<RequestItem>('SELECT * FROM requestItems WHERE id = ?', [i.id])
    if (!item) throw new AppError('Diese Unterlage gibt es nicht.', undefined, 404)
    load(c, item.requestId)
    c.db.run('UPDATE requestItems SET receivedAt = ?, receivedBy = ? WHERE id = ?', [i.received ? new Date().toISOString() : null, i.received ? c.user.id : null, i.id])
    const complete = missing(c.db, item.requestId).length === 0
    c.db.update('documentRequests', item.requestId, { status: complete ? 'complete' : 'open' })
    return { complete }
  }),
  closeRequest: firm('kanzlei:write', { id: zId }, (c, i) => {
    load(c, i.id)
    c.audit('close', 'documentRequest', i.id)
    return c.db.update('documentRequests', i.id, { status: 'void' }) > 0
  }),
  /** First request or reminder as a letter; it lands in the outgoing mail as a draft. */
  letterRequest: firm('kanzlei:write', { id: zId }, (c, i) => {
    const r = load(c, i.id)
    const { key, values } = textOf(c.db, r, c.user.name)
    if (!values.unterlagen) throw new AppError('Es fehlt nichts mehr.')
    const postId = createLetter(c.db, { clientId: r.clientId, templateKey: key, values, userId: c.user.id, userName: c.user.name })
    sent(c.db, r)
    return { postId }
  }),
  mailRequest: firm('kanzlei:write', { id: zId, to: z.email('Die E-Mail-Adresse stimmt nicht.') }, async (c, i) => {
    const r = load(c, i.id)
    if (missing(c.db, r.id).length === 0) throw new AppError('Es fehlt nichts mehr.')
    await mailRequest(c.db, r, i.to, c.user.name, c.user.id)
    c.db.tx(() => (sent(c.db, r), c.audit('mail', 'documentRequest', r.id, { to: i.to })))
    return true
  }),
}
