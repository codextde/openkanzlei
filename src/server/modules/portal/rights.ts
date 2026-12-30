import { allowed } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Area, areas, type ClientCtx, type Ctx, type User } from '../../module.ts'

export const areaNames = Object.keys(areas) as [Area, ...Area[]]

/** Areas a person may read at this client, as JSON for `area IN (SELECT value FROM json_each($areas))`. */
export const readableAreas = (db: Db, user: User, clientId: number): string => JSON.stringify(areaNames.filter((a) => allowed(db, user, `${a}:read`, clientId)))

export function mustReadArea(c: Ctx, area: Area, clientId: number): void {
  if (!c.can(`${area}:read`, clientId)) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
}

/** Whether this person may release something for the client. */
export const mayApprove = (c: ClientCtx): boolean => c.user.kind === 'client' && c.db.value<number>('SELECT approve FROM clientAccess WHERE userId = ? AND clientId = ?', [c.user.id, c.clientId]) === 1

export const sideOf = (user: User): 'firm' | 'client' => (user.kind === 'staff' ? 'firm' : 'client')
