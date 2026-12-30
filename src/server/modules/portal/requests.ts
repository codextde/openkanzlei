import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { visibleClients } from '../../access.ts'
import type { Db } from '../../db.ts'
import { type DocumentRow, openNames } from '../files/service.ts'
import { AppError, type Area, client, type ClientCtx, self, zDate, zId } from '../../module.ts'
import { acceptAnswer, tieIfClear } from '../documents/asked.ts'
import { emit } from '../system/webhooks.ts'
import { ownUploads } from './files.ts'
import { areaNames, mustReadArea, readableAreas } from './rights.ts'
import { askClient, notify, requireStaff } from './service.ts'

interface RequestRow {
  id: number
  clientId: number
  area: Area
  kind: 'question' | 'document'
  title: string
  text: string | null
  ref: string | null
  due: string | null
  status: 'open' | 'answered' | 'done' | 'withdrawn'
  answer: string | null
  answeredBy: number | null
  answeredAt: string | null
  createdBy: number | null
  createdAt: string
  remindedAt: string | null
}
export type RequestLine = RequestRow & { by: string | null; answeredByName: string | null; files: { documentId: number; name: string; mime: string; status: DocumentRow['status'] }[] }

export function requestsFor(c: ClientCtx): RequestLine[] {
  const { db, clientId } = c
  const named = openNames(c)
  const rows = db.all<Omit<RequestLine, 'files'>>(
    `SELECT r.*, u.name AS by, a.name AS answeredByName FROM portalRequests r LEFT JOIN users u ON u.id = r.createdBy LEFT JOIN users a ON a.id = r.answeredBy
     WHERE r.clientId = $clientId AND r.status <> 'withdrawn' AND r.area IN (SELECT value FROM json_each($areas)) ORDER BY r.status = 'done', COALESCE(r.due, '9999'), r.id LIMIT 500`,
    { clientId, areas: readableAreas(db, c.user, clientId) },
  )
  const files = Map.groupBy(db.all<RequestLine['files'][number] & { requestId: number }>('SELECT x.requestId, x.documentId, d.name, d.mime, d.status FROM portalRequestFiles x JOIN portalRequests r ON r.id = x.requestId JOIN documents d ON d.id = x.documentId WHERE r.clientId = ? AND d.deletedAt IS NULL', [clientId]), (f) => f.requestId)
  return rows.map((r) => ({ ...r, files: (files.get(r.id) ?? []).map((f) => ({ ...f, name: named(f.documentId, f.name) })) }))
}

export interface MissingItem {
  id: number
  list: string
  title: string
  due: string
  receivedAt: string | null
}
/** Open lists of missing documents the firm keeps in its post book; the client ticks them off by uploading. */
export const missingItems = (db: Db, clientId: number): MissingItem[] =>
  db.all<MissingItem>(
    `SELECT i.id, r.title AS list, i.title, r.due, i.receivedAt FROM requestItems i JOIN documentRequests r ON r.id = i.requestId
     WHERE r.clientId = ? AND r.status = 'open' AND r.sentAt IS NOT NULL ORDER BY r.due, r.id, i.position`,
    [clientId],
  )

function load(c: ClientCtx, id: number): RequestRow {
  const row = c.db.one<RequestRow>("SELECT * FROM portalRequests WHERE id = ? AND clientId = ? AND status <> 'withdrawn'", [id, c.clientId])
  if (!row) throw new AppError('Diese Anfrage gibt es nicht.', undefined, 404)
  mustReadArea(c, row.area, c.clientId)
  return row
}

function requireClientSide(c: ClientCtx): void {
  if (c.user.kind !== 'client') throw new AppError('Antworten kann hier nur der Mandant.', undefined, 403)
}

export const requestApi = {
  requests: client('stammdaten:read', {}, (c) => ({ rows: requestsFor(c), missing: c.can('belege:read') ? missingItems(c.db, c.clientId) : [] })),
  /** Several questions or documents at once, one per line of the form. */
  ask: client('stammdaten:read', { kind: z.enum(['question', 'document']), area: z.enum(areaNames).default('belege'), titles: z.array(z.string().trim().min(2).max(300)).min(1, 'Was brauchen Sie?').max(50), text: z.string().trim().max(5000).optional(), due: zDate.nullable().default(null) }, (c, i) => {
    requireStaff(c.user)
    mustReadArea(c, i.area, c.clientId)
    const ids = i.titles.map((title) => askClient(c.db, { clientId: c.clientId, kind: i.kind, area: i.area, title, text: i.text, due: i.due, userId: c.user.id }))
    c.audit('ask', 'request', ids[0]!, { titles: i.titles, due: i.due })
    return { ids }
  }),
  answer: client('stammdaten:read', { id: zId, answer: z.string().trim().max(10_000).optional(), documentIds: z.array(zId).max(50).default([]) }, (c, i) => {
    requireClientSide(c)
    const r = load(c, i.id)
    if (r.status === 'done') throw new AppError('Diese Anfrage ist schon erledigt.')
    if (r.kind === 'question' && !i.answer) throw new AppError('Bitte schreiben Sie eine Antwort.', 'answer')
    if (r.kind === 'document' && !i.documentIds.length && !i.answer) throw new AppError('Bitte laden Sie die Unterlage hoch oder schreiben Sie, warum es sie nicht gibt.', 'answer')
    ownUploads(c, c.clientId, i.documentIds, { area: r.area, ref: r.ref })
    for (const documentId of i.documentIds) c.db.run('INSERT OR IGNORE INTO portalRequestFiles VALUES (?, ?)', [r.id, documentId])
    c.db.update('portalRequests', r.id, { status: 'answered', answer: i.answer || r.answer, answeredBy: c.user.id, answeredAt: new Date().toISOString() })
    for (const documentId of i.documentIds) tieIfClear(c.db, documentId)
    const line = { clientId: c.clientId, title: `Antwort: ${r.title}`, href: /^entry:/.test(r.ref ?? '') && i.documentIds.length ? `/m/${c.clientId}/belege/${i.documentIds[0]}` : `/m/${c.clientId}/anfragen`, except: c.user.id }
    notify(c.db, r.createdBy ? { ...line, userId: r.createdBy } : { ...line, to: 'firm', permission: `${r.area}:read` })
    emit(c.db, 'request.answered', c.clientId, { requestId: r.id, ref: r.ref, documentIds: i.documentIds })
    return true
  }),
  /** Firm: accept the answer, ask again with a reason, or take the request back. */
  setRequest: client('stammdaten:read', { id: zId, status: z.enum(['done', 'open', 'withdrawn']), text: z.string().trim().max(5000).optional() }, (c, i) => {
    requireStaff(c.user)
    const r = load(c, i.id)
    const files = i.status === 'done' && r.status === 'answered' ? acceptAnswer(c.db, r.id, c.user.id, c.can('rewe:write')) : null
    c.db.update('portalRequests', r.id, { status: i.status, text: i.text })
    if (i.status === 'open') notify(c.db, { clientId: c.clientId, to: 'client', permission: `${r.area}:read`, title: `Rückfrage: ${r.title}`, href: `/m/${c.clientId}/anfragen` })
    c.audit(i.status, 'request', r.id, files ?? undefined)
    return files
  }),
  /** The client hands in one line of a list of missing documents. */
  deliverItem: client('belege:read', { id: zId, documentIds: z.array(zId).min(1).max(50) }, (c, i) => {
    requireClientSide(c)
    const item = c.db.one<{ title: string; requestId: number; userId: number | null }>("SELECT i.title, i.requestId, r.userId FROM requestItems i JOIN documentRequests r ON r.id = i.requestId WHERE i.id = ? AND r.clientId = ? AND r.status = 'open'", [i.id, c.clientId])
    if (!item) throw new AppError('Diese Unterlage wird nicht mehr gebraucht.', undefined, 404)
    ownUploads(c, c.clientId, i.documentIds, { area: 'belege' })
    const at = new Date().toISOString()
    for (const documentId of i.documentIds) {
      if (!c.db.value('SELECT 1 FROM portalShares WHERE documentId = ?', [documentId])) c.db.insert('portalShares', { clientId: c.clientId, documentId, area: 'belege', folder: 'Sonstiges', side: 'client', note: item.title, createdBy: c.user.id, createdAt: at })
    }
    c.db.run('UPDATE requestItems SET receivedAt = ?, receivedBy = ? WHERE id = ?', [at, c.user.id, i.id])
    if (!c.db.value('SELECT 1 FROM requestItems WHERE requestId = ? AND receivedAt IS NULL', [item.requestId])) c.db.update('documentRequests', item.requestId, { status: 'complete' })
    const line = { clientId: c.clientId, title: `Unterlage erhalten: ${item.title}`, href: `/m/${c.clientId}/austausch`, except: c.user.id }
    notify(c.db, item.userId ? { ...line, userId: item.userId } : { ...line, to: 'firm', permission: 'belege:read' })
    return true
  }),

  /** What the firm waits for at all clients: answers to look at, open requests, open approvals. */
  waiting: self({}, (c) => {
    requireStaff(c.user)
    const seen = visibleClients(c.db, c.user, 'stammdaten:read')
    const may = new Map(seen.map((id) => [id, new Set(JSON.parse(readableAreas(c.db, c.user, id)) as Area[])]))
    const visible = JSON.stringify(seen)
    type Line = { id: number; clientId: number; clientName: string; clientNumber: number; area: Area; title: string; due: string | null; at: string; status: string; kind: 'question' | 'document' | 'approval' }
    return c.db
      .all<Line>(
        `SELECT * FROM (
           SELECT r.id, r.clientId, c.name AS clientName, c.number AS clientNumber, r.area, r.title, r.due, COALESCE(r.answeredAt, r.createdAt) AS at, r.status, r.kind FROM portalRequests r JOIN clients c ON c.id = r.clientId
           WHERE r.status IN ('open','answered') AND r.clientId IN (SELECT value FROM json_each($visible))
         UNION ALL SELECT a.id, a.clientId, c.name, c.number, a.area, a.title, a.due, a.requestedAt, a.status, 'approval' FROM approvals a JOIN clients c ON c.id = a.clientId
           WHERE a.status = 'open' AND a.clientId IN (SELECT value FROM json_each($visible)))
         ORDER BY status = 'open', due IS NULL, due, at LIMIT 1000`,
        { visible },
      )
      .filter((l) => may.get(l.clientId)!.has(l.area))
  }),
}

/** Reminds the client three days before the date and then once a week. */
export function remindRequests(db: Db): void {
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
  const due = db.all<RequestRow>(
    "SELECT * FROM portalRequests WHERE status = 'open' AND due IS NOT NULL AND date(due, '-3 days') <= $today AND (remindedAt < $week OR (remindedAt IS NULL AND createdAt < $day))",
    { today: today(), week: ago(7), day: ago(1) },
  )
  for (const r of due) {
    notify(db, { clientId: r.clientId, to: 'client', permission: `${r.area}:read`, title: `Erinnerung, bitte bis ${formatDate(r.due)}: ${r.title}`, href: `/m/${r.clientId}/anfragen` })
    db.update('portalRequests', r.id, { remindedAt: new Date().toISOString() })
  }
}
