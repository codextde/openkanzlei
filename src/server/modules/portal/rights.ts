import { allowed } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Area, areas, type ClientCtx, type Ctx, levelRank, type Permissions, type User } from '../../module.ts'

export const areaNames = Object.keys(areas) as [Area, ...Area[]]

/** Areas a person may read at this client, as JSON for `area IN (SELECT value FROM json_each($areas))`. */
export const readableAreas = (db: Db, user: User, clientId: number): string => JSON.stringify(areaNames.filter((a) => allowed(db, user, `${a}:read`, clientId)))

export function mustReadArea(c: Ctx, area: Area, clientId: number): void {
  if (!c.can(`${area}:read`, clientId)) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
}

/** Whether this person may release something for the client. */
export const mayApprove = (c: ClientCtx): boolean => c.user.kind === 'client' && c.db.value<number>('SELECT approve FROM clientAccess WHERE userId = ? AND clientId = ?', [c.user.id, c.clientId]) === 1

export const sideOf = (user: User): 'firm' | 'client' => (user.kind === 'staff' ? 'firm' : 'client')

export interface Access {
  perms: Permissions
  approve: boolean
  manage: boolean
}
function accessOf(c: ClientCtx, userId: number): Access | null {
  const row = c.db.one<{ perms: string; approve: number; manage: number }>("SELECT a.perms, a.approve, a.manage FROM clientAccess a JOIN users u ON u.id = a.userId WHERE a.userId = ? AND a.clientId = ? AND u.kind = 'client'", [userId, c.clientId])
  return row && { perms: json<Permissions>(row.perms, {}), approve: Boolean(row.approve), manage: Boolean(row.manage) }
}
export const within = (perms: Permissions, limit: Permissions) => (Object.entries(perms) as [Area, keyof typeof levelRank][]).every(([area, level]) => levelRank[level] <= levelRank[limit[area] ?? 'none'])

const everything: Access = { perms: Object.fromEntries(areaNames.map((area) => [area, 'commit'])), approve: true, manage: true }
/** The administration of the firm may do for a client what its own administrator may, without a limit. */
export const accessHere = (c: ClientCtx): Access | null => (c.user.kind === 'client' ? accessOf(c, c.user.id) : c.user.kind === 'staff' && (c.user.role === 'admin' || c.user.siteAdmin) ? everything : null)
/** Rights of the person who manages the access of their own company. */
export function manager(c: ClientCtx): Access {
  const own = accessHere(c)
  if (!own?.manage) throw new AppError('Zugänge verwaltet für dieses Unternehmen eine andere Person. Bitte fragen Sie Ihre Kanzlei.', undefined, 403)
  return own
}
/** Managers change only colleagues who may do no more than they themselves. */
export function colleague(c: ClientCtx, own: Access, userId: number): Access {
  const other = userId === c.user.id ? null : accessOf(c, userId)
  if (!other) throw new AppError('Diese Person gibt es hier nicht.', undefined, 404)
  if (other.manage || !within(other.perms, own.perms)) throw new AppError('Diesen Zugang kann nur Ihre Kanzlei ändern.', undefined, 403)
  return other
}
