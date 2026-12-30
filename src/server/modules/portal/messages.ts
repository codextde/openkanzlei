import { z } from 'zod'
import { visibleClients } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Area, areas, client, type ClientCtx, self, type User, zId } from '../../module.ts'
import { openNames } from '../files/service.ts'
import { emit } from '../system/webhooks.ts'
import { ownUploads } from './files.ts'
import { areaNames, mustReadArea, readableAreas, sideOf } from './rights.ts'
import { mayRead, notify, peopleOf, requireStaff, tell } from './service.ts'

interface ThreadRow {
  id: number
  clientId: number
  area: Area
  subject: string
  status: 'open' | 'done'
  assignedTo: number | null
  createdAt: string
  lastAt: string
  lastFrom: 'firm' | 'client'
}
export interface ThreadLine extends ThreadRow {
  clientName: string
  clientNumber: number
  assignedName: string | null
  lastText: string | null
  lastBy: string | null
  unread: number
}

const threadSql = `SELECT t.*, c.name AS clientName, c.number AS clientNumber, a.name AS assignedName, m.text AS lastText, mu.name AS lastBy,
    (SELECT COUNT(*) FROM portalMessages x WHERE x.threadId = t.id AND x.id > COALESCE(r.messageId, 0) AND x.userId IS NOT $userId AND ($staff OR x.internal = 0)) AS unread
  FROM portalThreads t JOIN clients c ON c.id = t.clientId LEFT JOIN users a ON a.id = t.assignedTo LEFT JOIN portalReads r ON r.threadId = t.id AND r.userId = $userId
  LEFT JOIN portalMessages m ON m.id = (SELECT MAX(id) FROM portalMessages x WHERE x.threadId = t.id AND ($staff OR x.internal = 0)) LEFT JOIN users mu ON mu.id = m.userId`

const viewer = (user: User) => ({ userId: user.id, staff: user.kind === 'staff' })

function loadThread(c: ClientCtx, id: number): ThreadRow {
  const row = c.db.one<ThreadRow>('SELECT * FROM portalThreads WHERE id = ? AND clientId = ?', [id, c.clientId])
  if (!row) throw new AppError('Diese Unterhaltung gibt es nicht.', undefined, 404)
  mustReadArea(c, row.area, c.clientId)
  return row
}

export const threadsOf = (db: Db, user: User, clientId: number): ThreadLine[] =>
  db.all<ThreadLine>(`${threadSql} WHERE t.clientId = $clientId AND t.area IN (SELECT value FROM json_each($areas)) ORDER BY t.lastAt DESC LIMIT 200`, { ...viewer(user), clientId, areas: readableAreas(db, user, clientId) })

const markRead = (db: Db, userId: number, threadId: number) =>
  db.run('INSERT INTO portalReads (threadId, userId, messageId, at) SELECT $threadId, $userId, MAX(id), $at FROM portalMessages WHERE threadId = $threadId ON CONFLICT(threadId, userId) DO UPDATE SET messageId = excluded.messageId, at = excluded.at WHERE excluded.messageId > messageId', { threadId, userId, at: new Date().toISOString() })

interface NewMessage {
  clientId: number
  threadId?: number
  subject?: string
  area?: Area
  text: string
  documentIds?: number[]
  internal?: boolean
}

/** Adds a message, opens the thread when it is new, and tells the other side. */
export function writeMessage(db: Db, user: User, m: NewMessage): number {
  const side = sideOf(user)
  const at = new Date().toISOString()
  const threadId = m.threadId ?? db.insert('portalThreads', { clientId: m.clientId, area: m.area ?? 'stammdaten', subject: m.subject, createdAt: at, createdBy: user.id, lastAt: at, lastFrom: side })
  const messageId = db.insert('portalMessages', { threadId, clientId: m.clientId, userId: user.id, side, internal: m.internal ?? false, text: m.text, at })
  for (const documentId of new Set(m.documentIds)) db.insert('portalAttachments', { messageId, documentId })
  if (!m.internal) db.update('portalThreads', threadId, { lastAt: at, lastFrom: side, status: 'open' })
  markRead(db, user.id, threadId)
  const thread = db.one<ThreadRow>('SELECT * FROM portalThreads WHERE id = ?', [threadId])!
  const line = { clientId: m.clientId, title: `${m.internal ? 'Interne Notiz' : 'Nachricht'}: ${thread.subject}`, href: `/m/${m.clientId}/nachrichten/${threadId}`, except: user.id }
  if (side === 'client' && thread.assignedTo) tell(db, [thread.assignedTo], line, (id) => mayRead(db, id, m.clientId, `${thread.area}:read`))
  else if (!m.internal || thread.assignedTo) notify(db, m.internal ? { ...line, userId: thread.assignedTo } : { ...line, to: side === 'firm' ? 'client' : 'firm', permission: `${thread.area}:read` })
  if (side === 'client') emit(db, 'message.received', m.clientId, { threadId, messageId })
  return threadId
}

const zText = z.string().trim().max(20_000)

export const messageApi = {
  threads: client('stammdaten:read', {}, (c) => threadsOf(c.db, c.user, c.clientId)),
  thread: client('stammdaten:read', { id: zId }, (c, i) => {
    const thread = loadThread(c, i.id)
    const staff = c.user.kind === 'staff'
    const named = openNames(c)
    const files = Map.groupBy(
      c.db.all<{ messageId: number; documentId: number; name: string; mime: string; size: number }>('SELECT a.messageId, a.documentId, d.name, d.mime, d.size FROM portalAttachments a JOIN portalMessages m ON m.id = a.messageId JOIN documents d ON d.id = a.documentId WHERE m.threadId = ?', [i.id]).map((f) => ({ ...f, name: named(f.documentId, f.name) })),
      (f) => f.messageId,
    )
    const messages = c.db
      .all<{ id: number; userId: number | null; name: string | null; side: 'firm' | 'client'; internal: number; text: string; at: string }>('SELECT m.id, m.userId, u.name, m.side, m.internal, m.text, m.at FROM portalMessages m LEFT JOIN users u ON u.id = m.userId WHERE m.threadId = $id AND ($staff OR m.internal = 0) ORDER BY m.id', { id: i.id, staff })
      .map((m) => ({ ...m, internal: Boolean(m.internal), mine: m.userId === c.user.id, files: files.get(m.id) ?? [] }))
    const other = staff ? "'client'" : "'staff'"
    const read = c.db.one<{ messageId: number; at: string }>(`SELECT r.messageId, r.at FROM portalReads r JOIN users u ON u.id = r.userId WHERE r.threadId = ? AND u.kind = ${other} ORDER BY r.messageId DESC LIMIT 1`, [i.id])
    const mine = c.db.value<number>('SELECT messageId FROM portalReads WHERE threadId = ? AND userId = ?', [i.id, c.user.id]) ?? 0
    return { ...thread, areaName: areas[thread.area], messages, readUpTo: read?.messageId ?? 0, readAt: read?.at ?? null, unread: messages.filter((m) => m.id > mine && !m.mine).length }
  }),
  readThread: client('stammdaten:read', { id: zId }, (c, i) => {
    loadThread(c, i.id)
    markRead(c.db, c.user.id, i.id)
    c.db.run('UPDATE notices SET readAt = ? WHERE userId = ? AND readAt IS NULL AND href = ?', [new Date().toISOString(), c.user.id, `/m/${c.clientId}/nachrichten/${i.id}`])
    return true
  }),
  startThread: client('stammdaten:read', { subject: z.string().trim().min(2, 'Betreff fehlt').max(160), area: z.enum(areaNames).default('stammdaten'), text: zText, documentIds: z.array(zId).max(20).default([]) }, (c, i) => {
    mustReadArea(c, i.area, c.clientId)
    if (!i.text && !i.documentIds.length) throw new AppError('Die Nachricht ist leer.', 'text')
    ownUploads(c, c.clientId, i.documentIds, { area: i.area })
    if (c.user.kind === 'staff' && peopleOf(c.db, c.clientId, 'client', `${i.area}:read`).length === 0) throw new AppError('Beim Mandanten hat niemand Zugang zu diesem Bereich. Bitte zuerst unter „Personen und Rechte“ einladen.')
    return { id: writeMessage(c.db, c.user, { clientId: c.clientId, ...i }) }
  }),
  reply: client('stammdaten:read', { id: zId, text: zText, documentIds: z.array(zId).max(20).default([]), internal: z.boolean().default(false) }, (c, i) => {
    const { area } = loadThread(c, i.id)
    if (i.internal) requireStaff(c.user)
    if (!i.text && !i.documentIds.length) throw new AppError('Die Nachricht ist leer.', 'text')
    ownUploads(c, c.clientId, i.documentIds, { area, internal: i.internal })
    writeMessage(c.db, c.user, { clientId: c.clientId, threadId: i.id, text: i.text, documentIds: i.documentIds, internal: i.internal })
    return true
  }),
  setThread: client('stammdaten:read', { id: zId, status: z.enum(['open', 'done']).optional(), assignedTo: zId.nullable().optional() }, (c, i) => {
    requireStaff(c.user)
    const thread = loadThread(c, i.id)
    if (i.assignedTo && !(c.db.value("SELECT 1 FROM users WHERE id = ? AND kind = 'staff'", [i.assignedTo]) && mayRead(c.db, i.assignedTo, c.clientId, `${thread.area}:read`))) throw new AppError('Diese Person darf den Mandanten nicht sehen.', 'assignedTo')
    c.db.update('portalThreads', i.id, { status: i.status, assignedTo: i.assignedTo })
    if (i.assignedTo && i.assignedTo !== thread.assignedTo) notify(c.db, { userId: i.assignedTo, clientId: c.clientId, except: c.user.id, title: `Ihnen zugewiesen: ${thread.subject}`, href: `/m/${c.clientId}/nachrichten/${i.id}` })
    c.audit('update', 'thread', i.id, { status: i.status, assignedTo: i.assignedTo })
    return true
  }),
  colleagues: client('stammdaten:read', {}, (c) => {
    requireStaff(c.user)
    return c.db.all<{ id: number; name: string }>("SELECT id, name FROM users WHERE kind = 'staff' AND active = 1 AND id IN (SELECT value FROM json_each(?)) ORDER BY name", [JSON.stringify(peopleOf(c.db, c.clientId, 'firm'))])
  }),

  /** All clients in one list, for the firm. */
  inbox: self({ state: z.enum(['waiting', 'mine', 'open', 'done']).default('waiting') }, (c, i) => {
    requireStaff(c.user)
    const visible = visibleClients(c.db, c.user, 'stammdaten:read')
    const areaOf = new Map(visible.map((id) => [id, new Set(JSON.parse(readableAreas(c.db, c.user, id)) as Area[])]))
    const all = c.db
      .all<ThreadLine>(`${threadSql} WHERE t.clientId IN (SELECT value FROM json_each($visible)) AND (t.status = 'open' OR $done) ORDER BY t.lastAt DESC LIMIT 1000`, { ...viewer(c.user), visible: JSON.stringify(visible), done: i.state === 'done' })
      .filter((t) => areaOf.get(t.clientId)!.has(t.area))
    const waiting = (t: ThreadLine) => t.status === 'open' && t.lastFrom === 'client'
    const mine = (t: ThreadLine) => t.status === 'open' && t.assignedTo === c.user.id
    const pick = { waiting, mine, open: (t: ThreadLine) => t.status === 'open', done: (t: ThreadLine) => t.status === 'done' }[i.state]
    return { rows: all.filter(pick), counts: { waiting: all.filter(waiting).length, mine: all.filter(mine).length, open: all.filter((t) => t.status === 'open').length } }
  }),
}
