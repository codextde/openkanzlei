import { z } from 'zod'
import type { Db } from '../../db.ts'
import { AppError, client, type RouteCtx, zId } from '../../module.ts'
import { positionOf } from '../../../core/audit/programme.ts'
import { fiscalYear } from '../clients/index.ts'
import { typeOf } from '../documents/mime.ts'
import { readDoc } from '../documents/access.ts'
import { saveDocument } from '../files/service.ts'
import { type AuditFile, getFile } from './file.ts'

/** Files on work papers, and the signatures of who did an area and who looked it through. */

export type SignRole = 'preparer' | 'reviewer'
export interface Sign {
  name: string
  at: string
}
export interface Paper {
  id: number
  position: string
  stepId: number | null
  documentId: number
  name: string
  size: number
  at: string
  by: string | null
}
export const papersOf = (db: Db, fileId: number): Paper[] =>
  db.all<Paper>('SELECT p.id, p.position, p.stepId, p.documentId, d.name, d.size, p.createdAt AS at, u.name AS "by" FROM auditPapers p JOIN documents d ON d.id = p.documentId LEFT JOIN users u ON u.id = p.createdBy WHERE p.fileId = ? AND d.deletedAt IS NULL ORDER BY p.id', [fileId])
export function signsOf(db: Db, fileId: number): Map<string, Record<SignRole, Sign | null>> {
  const map = new Map<string, Record<SignRole, Sign | null>>()
  for (const s of db.all<{ position: string; role: SignRole; name: string | null; at: string }>('SELECT s.position, s.role, s.at, u.name FROM auditSigns s LEFT JOIN users u ON u.id = s.userId WHERE s.fileId = ?', [fileId])) map.set(s.position, { preparer: null, reviewer: null, ...map.get(s.position), [s.role]: { name: s.name ?? 'Gelöschte Person', at: s.at } })
  return map
}
/** What has been signed does not change any more. */
export function assertUnsigned(db: Db, fileId: number, position: string): void {
  if (db.value('SELECT 1 FROM auditSigns WHERE fileId = ? AND position = ? LIMIT 1', [fileId, position])) throw new AppError('Dieser Bereich ist abgezeichnet. Zum Ändern bitte zuerst die Unterschrift zurücknehmen.')
}

function sign(db: Db, file: AuditFile, position: string, role: SignRole, userId: number): void {
  const title = positionOf(position)?.title
  const states = db.all<{ state: string }>('SELECT state FROM auditSteps WHERE fileId = ? AND position = ?', [file.id, position])
  if (!title || !states.length) throw new AppError('Diesen Bereich gibt es nicht.')
  if (role === 'preparer') {
    const open = states.filter((s) => s.state === 'open').length
    if (open) throw new AppError(`${title}: ${open === 1 ? 'Ein Schritt ist' : `${open} Schritte sind`} noch offen.`)
  } else {
    const first = db.value<number>("SELECT userId FROM auditSigns WHERE fileId = ? AND position = ? AND role = 'preparer'", [file.id, position])
    if (first === null) throw new AppError(`${title}: Bitte zuerst als Bearbeiter abzeichnen.`)
    if (first === userId) throw new AppError('Die Durchsicht braucht eine andere Person als die Bearbeitung.')
  }
  db.run('INSERT INTO auditSigns (fileId, position, role, userId, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', [file.id, position, role, userId, new Date().toISOString()])
}

const zSign = { fileId: zId, position: z.string().max(20), role: z.enum(['preparer', 'reviewer']) }
export const papersApi = {
  sign: client('beratung:write', zSign, (c, i) => {
    sign(c.db, getFile(c.db, c.clientId, i.fileId), i.position, i.role, c.user.id)
    c.audit('sign', 'auditFile', i.fileId, { position: i.position, role: i.role })
    return true
  }),
  /** Signs every area whose steps are done, in one go. */
  signAll: client('beratung:write', { fileId: zId, role: z.enum(['preparer', 'reviewer']) }, (c, i) => {
    const file = getFile(c.db, c.clientId, i.fileId)
    const ready = i.role === 'preparer'
      ? c.db.all<{ position: string }>("SELECT position FROM auditSteps WHERE fileId = $id GROUP BY position HAVING SUM(state = 'open') = 0 AND position NOT IN (SELECT position FROM auditSigns WHERE fileId = $id AND role = 'preparer')", { id: file.id })
      : c.db.all<{ position: string }>("SELECT position FROM auditSigns WHERE fileId = $id AND role = 'preparer' AND userId <> $user AND position NOT IN (SELECT position FROM auditSigns WHERE fileId = $id AND role = 'reviewer')", { id: file.id, user: c.user.id })
    if (!ready.length) throw new AppError(i.role === 'preparer' ? 'Kein Bereich ist fertig und noch ohne Unterschrift.' : 'Kein Bereich wartet auf Ihre Durchsicht.')
    for (const { position } of ready) sign(c.db, file, position, i.role, c.user.id)
    c.audit('sign', 'auditFile', file.id, { positions: ready.map((r) => r.position), role: i.role })
    return ready.length
  }),
  unsign: client('beratung:write', zSign, (c, i) => {
    const file = getFile(c.db, c.clientId, i.fileId)
    const gone = c.db.run("DELETE FROM auditSigns WHERE fileId = ? AND position = ? AND (role = ? OR ? = 'preparer')", [file.id, i.position, i.role, i.role]).changes
    if (gone) c.audit('unsign', 'auditFile', file.id, { position: i.position, role: i.role })
    return gone > 0
  }),
  /** Hangs a document that is already filed on an area. */
  addPaper: client('beratung:write', { fileId: zId, position: z.string().max(20), stepId: zId.nullable().default(null), documentId: zId }, (c, i) => attach(c.db, c.clientId, i.fileId, i.position, i.stepId, readDoc(c, i.documentId).id, c.user.id)),
  removePaper: client('beratung:write', { id: zId }, (c, i) => {
    const row = c.db.one<{ fileId: number; position: string; documentId: number }>('SELECT p.fileId, p.position, p.documentId FROM auditPapers p JOIN auditFiles f ON f.id = p.fileId WHERE p.id = ? AND f.clientId = ?', [i.id, c.clientId])
    if (!row) throw new AppError('Diese Datei gibt es nicht.', undefined, 404)
    getFile(c.db, c.clientId, row.fileId)
    assertUnsigned(c.db, row.fileId, row.position)
    c.audit('detach', 'auditFile', row.fileId, row)
    return c.db.remove('auditPapers', i.id) > 0
  }),
}

function attach(db: Db, clientId: number, fileId: number, position: string, stepId: number | null, documentId: number, userId: number): number {
  const file = getFile(db, clientId, fileId)
  if (!positionOf(position)) throw new AppError('Diesen Bereich gibt es nicht.')
  if (stepId !== null && !db.value('SELECT 1 FROM auditSteps WHERE id = ? AND fileId = ? AND position = ?', [stepId, file.id, position])) throw new AppError('Diesen Schritt gibt es nicht.')
  assertUnsigned(db, file.id, position)
  return db.insert('auditPapers', { fileId: file.id, position, stepId, documentId, createdAt: new Date().toISOString(), createdBy: userId })
}

/** Files one upload of the audit: only the firm sees it. */
export function keepPaper(c: RouteCtx, clientId: number, file: AuditFile, upload: File, bytes: Uint8Array, title: string): number {
  const year = fiscalYear(c.db, clientId, file.fiscalYearId)
  const id = saveDocument(c.db, { clientId, name: upload.name, mime: typeOf(upload.name, bytes), bytes, kind: 'report', status: 'filed', folder: `Prüfung ${year.name.replace('/', '-')}`, title, date: year.end, source: 'audit', userId: c.user.id })
  c.db.update('documents', id, { internal: 1 })
  return id
}
export async function uploadPaper(c: RouteCtx): Promise<Response> {
  const mandant = c.requireClient(Number(c.params.clientId), 'beratung:write')
  const file = getFile(c.db, mandant.id, Number(c.params.id))
  const form = await c.req.formData()
  const uploads = form.getAll('file').filter((f): f is File => f instanceof File)
  if (!uploads.length) throw new AppError('Es kam keine Datei an.')
  const position = String(form.get('position') ?? '')
  const stepId = Number(form.get('stepId')) || null
  const read = await Promise.all(uploads.map(async (f) => ({ f, bytes: new Uint8Array(await f.arrayBuffer()) })))
  const ids = c.db.tx(() => read.map(({ f, bytes }) => attach(c.db, mandant.id, file.id, position, stepId, keepPaper(c, mandant.id, file, f, bytes, `${positionOf(position)?.title ?? 'Prüfung'}: ${f.name}`), c.user.id)))
  c.audit('attach', 'auditFile', file.id, { position, stepId, files: uploads.map((f) => f.name) })
  return Response.json({ ids })
}
