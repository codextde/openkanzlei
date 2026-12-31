import { allowed, loadUser, makeCtx } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type ClientCtx, type Ctx } from '../../module.ts'
import { jsonAt } from '../../rows.ts'
import { closedName, type DocumentKind, documentKinds, openTo } from '../files/service.ts'
import { areaOfKind } from '../portal/service.ts'
import type { Doc } from './store.ts'

const allKinds = Object.keys(documentKinds) as DocumentKind[]
const allAreas = [...new Set(allKinds.map(areaOfKind))]

/** Kinds a person may see: payslips only with the payroll right, assessments with the tax right. */
export function readableKinds(c: Ctx, clientId: number): DocumentKind[] {
  const areas = new Set(allAreas.filter((area) => c.can(`${area}:read`, clientId)))
  return allKinds.filter((k) => areas.has(areaOfKind(k)))
}

/** What the firm files for itself (letters, drafts, contracts, reports) reaches the client only once it was shared. */
const forClient = `d.internal = 0 AND (d.kind IN ('invoice_in','invoice_out','receipt','cash','bank') OR d.source IN ('opos','invoicing','payments','cash','payroll','hr')
  OR d.createdBy IN (SELECT id FROM users WHERE kind = 'client') OR EXISTS (SELECT 1 FROM portalShares s WHERE s.documentId = d.id) OR EXISTS (SELECT 1 FROM approvals a WHERE a.documentId = d.id AND a.status <> 'withdrawn'))`

/** What this person may see among `documents d` of one client. The only place where this is decided. */
function sight(c: Ctx, clientId: number): string {
  const kinds = readableKinds(c, clientId).map((k) => `'${k}'`).join(',') || "''"
  const staff = c.user.kind === 'staff'
  const secret = staff && c.can('kanzlei:read', clientId) ? '' : ` AND ${jsonAt('d.data', '$.confidential', '1')} IS NOT 1`
  return `d.kind IN (${kinds})${secret}${staff ? '' : ` AND ${forClient}`} AND ${openTo(c.user.id)}`
}

/** Filter for `documents d` with $clientId: everything this person may see of the client, deleted or not. */
export const sightSql = (c: Ctx & { clientId?: number }, clientId: number = c.clientId!): string => `d.clientId = $clientId AND ${sight(c, clientId)}`

/** The same over all clients at once. Null: this person may see nothing at all. */
export function sightAllSql(c: Ctx): string | null {
  const special = new Set(c.db.all<{ clientId: number }>('SELECT clientId FROM clientAccess WHERE userId = $id UNION SELECT m.clientId FROM clientGroupMembers m JOIN clientGroupAccess g ON g.groupId = m.groupId WHERE g.userId = $id', { id: c.user.id }).map((r) => r.clientId))
  const groups = new Map<string, number[]>()
  let general: string | undefined
  for (const { id } of c.db.all<{ id: number }>('SELECT id FROM clients WHERE $siteId IS NULL OR siteId = $siteId ORDER BY id', { siteId: c.user.siteId })) {
    // Without rights of their own or from a group, all clients follow the same general rights.
    const filter = special.has(id) ? sight(c, id) : (general ??= sight(c, id))
    if (readsNothing(filter)) continue
    groups.set(filter, [...(groups.get(filter) ?? []), id])
  }
  return groups.size === 0 ? null : `(${[...groups].map(([filter, ids]) => `(d.clientId IN (${ids.join(',')}) AND ${filter})`).join(' OR ')})`
}
const readsNothing = (filter: string) => filter.startsWith("d.kind IN ('')")

export function requireReadable(c: Ctx, clientId: number, doc: { id: number }): void {
  if (!c.db.value(`SELECT 1 FROM documents d WHERE d.id = $id AND ${sightSql(c, clientId)}`, { id: doc.id, clientId })) throw new AppError('Diesen Beleg gibt es nicht.', undefined, 404)
}

/** A document that is put behind something has to be one this person may open. A link that was there before may stay. */
export function requireLink(c: Ctx, clientId: number, id: number | null | undefined, before?: number | null): void {
  if (id && id !== before) requireReadable(c, clientId, { id })
}
/** Names of linked documents reach only people who may open them. */
export function namesFor(c: Ctx, clientId: number): <T extends string | null>(id: number | null, name: T) => T | string {
  const sql = `SELECT 1 FROM documents d WHERE d.id = $id AND ${sightSql(c, clientId)}`
  return (id, name) => (id === null || name === null || c.db.value(sql, { id, clientId }) ? name : closedName)
}

/** Whether somebody else may open a document, e.g. before it is put in front of them. */
export function mayRead(db: Db, userId: number, doc: Pick<Doc, 'id' | 'clientId'>): boolean {
  const user = loadUser(db, userId)
  if (!user || user.kind === 'employee' || doc.clientId === null || !allowed(db, user, 'belege:read', doc.clientId)) return false
  return db.value(`SELECT 1 FROM documents d WHERE d.id = $id AND ${sightSql(makeCtx(db, user, doc.clientId), doc.clientId)}`, { id: doc.id, clientId: doc.clientId }) !== null
}

/** One document of the client that this person may see; deleted ones only on request. */
export function readDoc(c: ClientCtx, id: number, deleted = false): Doc {
  const doc = c.db.one<Doc>('SELECT * FROM documents WHERE id = ? AND clientId = ?', [id, c.clientId])
  if (!doc || (doc.deletedAt && !deleted)) throw new AppError('Diesen Beleg gibt es nicht.', undefined, 404)
  requireReadable(c, c.clientId, doc)
  return doc
}

export function requireStaff(c: Ctx): void {
  if (c.user.kind !== 'staff') throw new AppError('Das kann nur Ihre Kanzlei.', undefined, 403)
}
