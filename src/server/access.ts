import type { Db } from './db.ts'
import { json } from './db.ts'
import { type Area, AppError, areas, type Client, type Ctx, type Level, levelRank, type Permission, type Permissions, type User } from './module.ts'
import { jsonAt } from './rows.ts'

interface UserRow {
  id: number
  email: string
  name: string
  kind: User['kind']
  role: User['role']
  allClients: number
  perms: string
  active: number
  siteId: number | null
}

/** An administrator of one site is a partner everywhere else, so that nothing of the whole firm opens by accident. */
export function loadUser(db: Db, id: number): User | null {
  const row = db.one<UserRow>('SELECT id, email, name, kind, role, allClients, perms, active, siteId FROM users WHERE id = ?', [id])
  if (!row?.active) return null
  const siteAdmin = row.siteId !== null && row.role === 'admin'
  return { id: row.id, email: row.email, name: row.name, kind: row.kind, role: siteAdmin ? 'partner' : row.role, allClients: Boolean(row.allClients), perms: json<Permissions>(row.perms, {}), siteId: row.siteId, siteAdmin }
}

export const isChief = (user: User) => user.kind === 'staff' && (user.role === 'admin' || user.role === 'partner')

/** Only the areas a Mandant may ever get, whatever is stored. */
const clientAreas: Area[] = ['stammdaten', 'belege', 'rewe', 'bank', 'auftrag', 'lohn', 'steuern', 'abschluss']

const strongest = (list: Permissions[]): Permissions =>
  list.reduce((all, perms) => ({ ...all, ...Object.fromEntries((Object.entries(perms) as [Area, Level][]).filter(([area, level]) => levelRank[level] >= levelRank[all[area] ?? 'none'])) }), {})

/**
 * The clients where a person has this right, all of them or the one given. Every check and every list goes through here.
 * Staff of a site see its clients only. What is set for a client counts before what is set for its groups, and that before the general rights.
 */
function granted(db: Db, user: User, permission: Permission, only: number | null): number[] {
  const [area, level] = permission.split(':') as [Area, Level]
  const reaches = (perms: Permissions) => levelRank[perms[area] ?? 'none'] >= levelRank[level]
  const rows = db.all<{ id: number; own: string | null; groups: string }>(
    `SELECT c.id, a.perms AS own, (SELECT json_group_array(json(g.perms)) FROM clientGroupMembers m JOIN clientGroupAccess g ON g.groupId = m.groupId WHERE m.clientId = c.id AND g.userId = $userId) AS groups
     FROM clients c LEFT JOIN clientAccess a ON a.clientId = c.id AND a.userId = $userId WHERE ($only IS NULL OR c.id = $only) AND ($siteId IS NULL OR c.siteId = $siteId) ORDER BY c.number`,
    { userId: user.id, only, siteId: user.kind === 'staff' ? user.siteId : null })
  return rows.filter((row) => {
    const own = row.own === null ? null : json<Permissions>(row.own, {})
    if (user.kind === 'client') return own !== null && clientAreas.includes(area) && reaches(own)
    if (user.kind !== 'staff') return false
    if (isChief(user)) return true
    const groups = json<Permissions[]>(row.groups, [])
    return (own !== null || groups.length > 0 || user.allClients) && reaches({ ...user.perms, ...strongest(groups), ...own })
  }).map((row) => row.id)
}

/** Without a client: whether a person of the firm has the right in general. */
export function allowed(db: Db, user: User, permission: Permission, clientId?: number): boolean {
  if (clientId !== undefined) return granted(db, user, permission, clientId).length > 0
  const [area, level] = permission.split(':') as [Area, Level]
  return isChief(user) || (user.kind === 'staff' && levelRank[user.perms[area] ?? 'none'] >= levelRank[level])
}

/** For lists over all clients a person may see: `WHERE clientId IN (…)`. */
export const visibleClients = (db: Db, user: User, permission: Permission): number[] => granted(db, user, permission, null)

/** What a person may do in each area of a client. */
export const levelsAt = (db: Db, user: User, clientId: number): Record<Area, Level> =>
  Object.fromEntries((Object.keys(areas) as Area[]).map((area) => [area, (['commit', 'write', 'read'] as const).find((level) => allowed(db, user, `${area}:${level}`, clientId)) ?? 'none'])) as Record<Area, Level>

/** SQL condition on a row of `users`: colleagues who may work on a client of this person. Those of another site are not among them; whoever works for all sites is. */
export const colleague = (user: User, users = 'users'): string => (user.siteId === null ? '1' : `(${users}.siteId IS NULL OR ${users}.siteId = ${Number(user.siteId)})`)

/** SQL condition on a row of `users`: people of the own site; everybody for whoever works for all sites. For hours, absences, times on offer and whatever else a list says about people. */
export const atSite = (user: User, users = 'users'): string => (user.siteId === null ? '1' : `${users}.siteId IS ${Number(user.siteId)}`)

const work = { clientAccess: 'userId', engagements: 'userId', firmTasks: 'userId', deadlines: 'userId', postItems: 'userId', taxReturns: 'userId' }
/** SQL condition on a row of `users`: whom a list over the whole firm names. Of the people who work for all sites only those who already look after a client of the own one. */
export function known(user: User, users = 'users'): string {
  if (user.siteId === null) return '1'
  const site = Number(user.siteId)
  const looksAfter = Object.entries(work).map(([table, column]) => `EXISTS (SELECT 1 FROM ${table} w JOIN clients s ON s.id = w.clientId WHERE w.${column} = ${users}.id AND s.siteId = ${site})`)
  return `(${atSite(user, users)} OR (${users}.siteId IS NULL AND (${[...looksAfter, `EXISTS (SELECT 1 FROM clients s WHERE s.siteId = ${site} AND ${jsonAt('s.settings', '$."practice.crm".leadId')} = ${users}.id)`].join(' OR ')})))`
}

/** Whether `user` is the head of this person: of everybody, or of the people of the own site. */
export const leads = (db: Db, user: User, userId: number): boolean => isChief(user) && ofSite(db, user, userId)

/** SQL condition for rows without a client: made by somebody of the same site; everything for whoever works for all sites. */
export const madeHere = (user: User, column: string): string => (user.siteId === null ? '1' : `EXISTS (SELECT 1 FROM users site WHERE site.id = ${column} AND site.siteId = ${Number(user.siteId)})`)

/** Whether something of the firm without a client belongs to the site of `user`: one of these people made it or works on it. */
export const ofSite = (db: Db, user: User, ...people: (number | null | undefined)[]): boolean =>
  user.siteId === null || people.some((id) => id && db.value('SELECT 1 FROM users WHERE id = ? AND siteId = ?', [id, user.siteId]) !== null)

export function getClient(db: Db, id: number): Client {
  const row = db.one<Client>('SELECT * FROM clients WHERE id = ?', [id])
  if (!row) throw new AppError('Diesen Mandanten gibt es nicht.', undefined, 404)
  return row
}

export function writeAudit(db: Db, userId: number | null, clientId: number | null, action: string, entity: string, entityId: number | string | null, data?: unknown): void {
  db.insert('auditLog', { at: new Date().toISOString(), userId, clientId, action, entity, entityId: entityId === null ? null : String(entityId), data: data === undefined ? null : JSON.stringify(data) })
}

export function makeCtx(db: Db, user: User, clientId?: number): Ctx {
  return {
    db,
    user,
    can: (permission, id) => allowed(db, user, permission, id ?? clientId),
    audit: (action, entity, id, data) => writeAudit(db, user.id, clientId ?? null, action, entity, id, data),
  }
}
