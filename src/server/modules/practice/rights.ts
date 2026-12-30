import { colleague, isChief, leads, ofSite, visibleClients } from '../../access.ts'
import { AppError, type Ctx, type Level } from '../../module.ts'

/** The clients a person may see in the firm's lists, and the site the person works for, as JSON for `inSight`. */
export const seen = (c: Pick<Ctx, 'db' | 'user'>): string => JSON.stringify({ clients: visibleClients(c.db, c.user, 'kanzlei:read'), site: c.user.siteId })
/**
 * SQL condition: clients in `$seen`. With the columns of the people who made a row or work on it, also what belongs to the firm itself;
 * somebody who works for one site sees of this only what colleagues of that site made or do.
 */
export const inSight = (column = 'clientId', people?: string) => {
  const own = `${column} IN (SELECT value FROM json_each($seen, '$.clients'))`
  return people ? `(${own} OR (${column} IS NULL AND (json_extract($seen, '$.site') IS NULL OR EXISTS (SELECT 1 FROM users site WHERE site.id IN (${people}) AND site.siteId = json_extract($seen, '$.site')))))` : own
}

/** Every id from the browser goes through here before it is used. */
export function mustSee(c: Ctx, clientId: number | null | undefined, level: Exclude<Level, 'none'> = 'write'): void {
  if (clientId !== null && clientId !== undefined && !c.can(`kanzlei:${level}`, clientId)) throw new AppError('Für diesen Mandanten fehlt das Recht.', undefined, 403)
}

/** Loads a row with a clientId and checks the right for it. */
export function rowOf<T extends { clientId: number | null }>(c: Ctx, table: string, id: number, name: string, level: Exclude<Level, 'none'> = 'write'): T {
  const row = c.db.one<T & { userId?: number | null; createdBy?: number | null }>(`SELECT * FROM ${table} WHERE id = ?`, [id])
  const mine = row && (row.clientId !== null ? c.can('kanzlei:read', row.clientId) : ofSite(c.db, c.user, row.userId, row.createdBy))
  if (!row || !mine) throw new AppError(`${name} gibt es nicht.`, undefined, 404)
  if (level !== 'read') mustSee(c, row.clientId, level)
  return row
}

/** The head of the firm; for one person also the head of their site. */
export function mustLead(c: Ctx, userId?: number): void {
  if (userId === undefined ? !isChief(c.user) : !leads(c.db, c.user, userId)) throw new AppError('Das darf nur die Kanzleileitung.', undefined, 403)
}
/** For what counts for the whole firm, at all sites. */
export function mustLeadFirm(c: Ctx): void {
  mustLead(c)
  if (c.user.siteId !== null) throw new AppError('Das gilt für alle Standorte und ändert nur die Leitung der gesamten Kanzlei.', undefined, 403)
}

export function mustBeStaff(c: Pick<Ctx, 'db' | 'user'>, userId: number | null | undefined): void {
  if (userId && !c.db.value(`SELECT id FROM users WHERE id = ? AND kind = 'staff' AND active = 1 AND ${colleague(c.user)}`, [userId])) throw new AppError('Diese Person arbeitet nicht in der Kanzlei.', 'userId')
}

/** Raw routes know only the person; this is the check that `firm()` does for procedures. */
export function inOffice(c: Ctx, level: Exclude<Level, 'none'> = 'read'): void {
  if (c.user.kind !== 'staff' || !c.can(`kanzlei:${level}`)) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
}
