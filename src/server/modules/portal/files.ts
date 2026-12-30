import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { AppError, type Area, areas, client, type ClientCtx, type Ctx, fileResponse, type RouteCtx, zId } from '../../module.ts'
import { autoRun } from '../documents/flows.ts'
import { typeOf } from '../documents/mime.ts'
import { readSoon } from '../documents/reader.ts'
import { dataOf, type Doc, removeDoc, takeIn, uploadBudget } from '../documents/store.ts'
import { type DocumentKind, documentKinds, type DocumentRow, getDocument, keepUntil, openTo, readDocument, requireOpen, saveDocument } from '../files/service.ts'
import { areaNames, readableAreas, sideOf } from './rights.ts'
import { areaOfKind, folderOfKind, notify, requireStaff, shareWithClient } from './service.ts'

const kindOfFolder = Object.fromEntries(Object.entries(folderOfKind).filter(([kind]) => kind !== 'assessment').map(([kind, folder]) => [folder, kind])) as Record<string, DocumentKind>
const defaultFolders = [...Object.keys(kindOfFolder), 'Sonstiges']
const areaOfFolder = (folder: string): Area => (kindOfFolder[folder] ? areaOfKind(kindOfFolder[folder]) : 'belege')

/** POST /portal/:clientId/upload: what a client sends is in the inbox of the firm at once, even when the message to it is never sent; what it belongs to is said by the call that follows, or by `folder`. */
export async function uploadRoute(c: RouteCtx): Promise<Response> {
  const target = c.requireClient(Number(c.params.clientId), 'stammdaten:read')
  const form = await c.req.formData()
  const files = form.getAll('file').filter((f): f is File => typeof f !== 'string')
  if (files.length === 0) throw new AppError('Es ist keine Datei angekommen.')
  const folder = z.string().trim().min(1).max(60).nullable().parse(form.get('folder'))
  if (folder && !c.can(`${areaOfFolder(folder)}:read`, target.id)) throw new AppError('Für diesen Ordner fehlt das Recht.', undefined, 403)
  const kind = kindOfFolder[folder ?? '']
  const read = await Promise.all(files.map(async (f) => ({ name: f.name || 'Datei', bytes: new Uint8Array(await f.arrayBuffer()) })))
  const broken = read.find((f) => /\.pdf$/i.test(f.name) && typeOf(f.name, f.bytes) !== 'application/pdf')
  if (broken) throw new AppError(`„${broken.name}“ ist kein lesbares PDF.`)
  const side = sideOf(c.user)
  const stored = c.db.tx(() => {
    const budget = uploadBudget()
    const list = read.flatMap((f) =>
      side === 'client'
        ? takeIn(c.db, target.id, { ...f, source: 'portal', target: 'inbox', again: true, kind, folder: folder ?? 'Portal', userId: c.user.id }, budget)
        : [{ id: saveDocument(c.db, { clientId: target.id, ...f, mime: typeOf(f.name, f.bytes), kind, status: 'filed', folder: folder ?? 'Portal', date: today(), source: 'portal', userId: c.user.id }), name: f.name }])
    const ids = list.map((f) => f.id)
    if (folder) {
      for (const documentId of ids) c.db.insert('portalShares', { clientId: target.id, documentId, area: areaOfFolder(folder), folder, side, note: z.string().trim().max(500).nullable().parse(form.get('note')), createdBy: c.user.id, createdAt: new Date().toISOString() })
      notify(c.db, {
        clientId: target.id, to: side === 'firm' ? 'client' : 'firm', permission: `${areaOfFolder(folder)}:read`, except: c.user.id, href: `/m/${target.id}/austausch`,
        title: list.length === 1 ? `Neues Dokument in „${folder}“: ${list[0]!.name}` : `${list.length} neue Dokumente in „${folder}“`,
      })
    } else if (side === 'firm') setInternal(c.db, ids, true)
    if (side === 'client') for (const id of ids) autoRun(c.db, id)
    c.audit('upload', 'document', ids[0]!, { ids, folder })
    return list.map(({ id, name }) => ({ id, name }))
  })
  if (side === 'client') readSoon(c.db)
  return Response.json({ ids: stored.map((f) => f.id), files: stored })
}

/** Files of the firm stay hidden from the client until they are sent. */
const setInternal = (db: Db, ids: number[], internal: boolean) => db.run('UPDATE documents SET internal = ? WHERE id IN (SELECT value FROM json_each(?))', [internal, JSON.stringify(ids)])

/** Files just uploaded by this person, to be attached to a message, a request or an answer; `internal` keeps them inside the firm. */
export function ownUploads(c: Ctx, clientId: number, ids: number[], to: { area?: Area; internal?: boolean; ref?: string | null } = {}): void {
  // Payroll and tax papers are for people with that right only, whatever they look like.
  const kind = ({ lohn: 'payroll', steuern: 'tax' } as Partial<Record<Area, DocumentKind>>)[to.area ?? 'belege']
  for (const id of new Set(ids)) {
    const doc = getDocument(c.db, clientId, id)
    if (doc.createdBy !== c.user.id || doc.source !== 'portal') throw new AppError('Diese Datei gibt es nicht.', undefined, 404)
    if (c.user.kind === 'staff' || doc.status !== 'new') continue
    c.db.update('documents', id, {
      ...(kind && { kind, keepUntil: keepUntil(kind, doc.date ?? today()) }), status: to.ref?.startsWith('tax:') ? 'filed' : undefined,
      data: JSON.stringify({ ...dataOf(doc), ...(kind && { autoKind: false }), handedOver: { by: c.user.id, at: new Date().toISOString() } }),
    })
  }
  if (c.user.kind === 'staff') setInternal(c.db, ids, to.internal ?? false)
}

const reachable = `
  SELECT 1 FROM portalShares WHERE documentId = $id AND clientId = $clientId AND area IN (SELECT value FROM json_each($areas))
  UNION ALL SELECT 1 FROM approvals WHERE $id IN (documentId, proofId) AND clientId = $clientId AND status <> 'withdrawn' AND area IN (SELECT value FROM json_each($areas))
  UNION ALL SELECT 1 FROM portalAttachments x JOIN portalMessages m ON m.id = x.messageId JOIN portalThreads t ON t.id = m.threadId
    WHERE x.documentId = $id AND t.clientId = $clientId AND ($staff OR m.internal = 0) AND t.area IN (SELECT value FROM json_each($areas))
  UNION ALL SELECT 1 FROM portalRequestFiles x JOIN portalRequests r ON r.id = x.requestId WHERE x.documentId = $id AND r.clientId = $clientId AND r.area IN (SELECT value FROM json_each($areas))
  LIMIT 1`

/** GET /portal/:clientId/files/:id: only what was put into the portal for this person. Notes when the other side opened it. */
export function fileRoute(c: RouteCtx): Response {
  const target = c.requireClient(Number(c.params.clientId), 'stammdaten:read')
  const id = Number(c.params.id)
  if (!Number.isInteger(id)) throw new AppError('Nicht gefunden.', undefined, 404)
  const staff = c.user.kind === 'staff'
  const doc = getDocument(c.db, target.id, id)
  const mine = doc.createdBy === c.user.id && doc.source === 'portal'
  if (!mine && c.db.value(reachable, { id, clientId: target.id, areas: readableAreas(c.db, c.user, target.id), staff }) === null) throw new AppError('Diesen Beleg gibt es nicht.', undefined, 404)
  requireOpen(c, doc)
  c.db.run('UPDATE portalShares SET seenAt = ?, seenBy = ? WHERE documentId = ? AND side = ? AND seenAt IS NULL', [new Date().toISOString(), c.user.id, id, staff ? 'client' : 'firm'])
  const inline = c.url.searchParams.get('download') !== '1' && (doc.mime === 'application/pdf' || /^image\/(png|jpeg|webp)$/.test(doc.mime))
  return fileResponse(readDocument(c.db, doc), doc.name, doc.mime, inline)
}

export interface ShareRow {
  id: number
  documentId: number
  folder: string
  side: 'firm' | 'client'
  note: string | null
  createdAt: string
  createdBy: number | null
  by: string | null
  seenAt: string | null
  seenByName: string | null
  name: string
  title: string | null
  mime: string
  size: number
}

export const sharesFor = (db: Db, clientId: number, areaList: string, userId: number): ShareRow[] =>
  db.all<ShareRow>(
    `SELECT s.id, s.documentId, s.folder, s.side, s.note, s.createdAt, s.createdBy, u.name AS by, s.seenAt, v.name AS seenByName, d.name, d.title, d.mime, d.size FROM portalShares s
     JOIN documents d ON d.id = s.documentId AND d.deletedAt IS NULL AND ${openTo(userId)} LEFT JOIN users u ON u.id = s.createdBy LEFT JOIN users v ON v.id = s.seenBy
     WHERE s.clientId = $clientId AND s.area IN (SELECT value FROM json_each($areas)) ORDER BY s.id DESC`,
    { clientId, areas: areaList },
  )

/** Takes an own file back, unless somebody has worked on it or it belongs to something. */
function withdrawUpload(c: ClientCtx, id: number): void {
  const doc = c.db.one<Doc>('SELECT * FROM documents WHERE id = ? AND clientId = ?', [id, c.clientId])
  if (!doc || !['new', 'filed'].includes(doc.status) || dataOf(doc).touched || c.db.value('SELECT 1 FROM portalAttachments WHERE documentId = $id UNION ALL SELECT 1 FROM portalRequestFiles WHERE documentId = $id UNION ALL SELECT 1 FROM portalShares WHERE documentId = $id LIMIT 1', { id })) return
  removeDoc(c.db, c.client, doc, 'Vor dem Absenden zurückgenommen', c.user.id)
}

export const fileApi = {
  shares: client('stammdaten:read', {}, (c) => {
    const list = readableAreas(c.db, c.user, c.clientId)
    const rows = sharesFor(c.db, c.clientId, list, c.user.id)
    return { rows, folders: [...new Set([...defaultFolders, ...rows.map((r) => r.folder)])].filter((f) => c.can(`${areaOfFolder(f)}:read`)) }
  }),
  /** Documents of the client that are not in the portal yet. */
  shareable: client('belege:read', { text: z.string().max(100).default('') }, (c, i) => {
    requireStaff(c.user)
    return c.db
      .all<Pick<DocumentRow, 'id' | 'name' | 'title' | 'kind' | 'date' | 'mime'>>(
        `SELECT id, name, title, kind, date, mime FROM documents d WHERE clientId = $clientId AND deletedAt IS NULL AND ${openTo(c.user.id)} AND NOT EXISTS (SELECT 1 FROM portalShares s WHERE s.documentId = d.id)
         AND (name LIKE $text ESCAPE '\\' OR title LIKE $text ESCAPE '\\' OR partnerName LIKE $text ESCAPE '\\') ORDER BY id DESC LIMIT 60`,
        { clientId: c.clientId, text: `%${i.text.replace(/[\\%_]/g, '\\$&')}%` },
      )
      .filter((d) => c.can(`${areaOfKind(d.kind)}:read`))
      .map((d) => ({ ...d, kindName: documentKinds[d.kind] }))
  }),
  shareDocument: client('belege:read', { documentId: zId, folder: z.string().trim().min(1).max(60).optional(), note: z.string().trim().max(500).optional() }, (c, i) => {
    requireStaff(c.user)
    const doc = getDocument(c.db, c.clientId, i.documentId)
    requireOpen(c, doc)
    if (!c.can(`${areaOfKind(doc.kind)}:read`)) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
    const id = shareWithClient(c.db, { ...i, clientId: c.clientId, userId: c.user.id })
    c.audit('share', 'document', doc.id, { folder: i.folder })
    return { id }
  }),
  /** Takes a document out of the portal; it stays in the archive. */
  unshare: client('stammdaten:read', { id: zId }, (c, i) => {
    const share = c.db.one<{ documentId: number; side: string; createdBy: number | null; seenAt: string | null; area: Area }>('SELECT * FROM portalShares WHERE id = ? AND clientId = ?', [i.id, c.clientId])
    if (!share || !c.can(`${share.area}:read`)) throw new AppError('Dieses Dokument gibt es nicht.', undefined, 404)
    if (c.user.kind !== 'staff' && (share.createdBy !== c.user.id || share.seenAt)) throw new AppError('Zurücknehmen geht nur bei eigenen Dateien, die die Kanzlei noch nicht geöffnet hat.')
    c.db.remove('portalShares', i.id)
    c.audit('unshare', 'document', share.documentId)
    if (c.user.kind !== 'staff') withdrawUpload(c, share.documentId)
    return true
  }),
  /** A file that was chosen by mistake, before the message or the answer is sent. */
  dropUpload: client('stammdaten:read', { id: zId }, (c, i) => {
    ownUploads(c, c.clientId, [i.id], { internal: true })
    withdrawUpload(c, i.id)
    return true
  }),
  areas: client('stammdaten:read', {}, (c) => areaNames.filter((a) => c.can(`${a}:read`) && !['beratung', 'kanzlei'].includes(a)).map((a) => ({ value: a, label: areas[a] }))),
}
