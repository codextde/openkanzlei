import type { Db } from '../../db.ts'
import type { Ctx } from '../../module.ts'
import { actsFor, insteadOf, substitutesOf } from '../system/service.ts'

/** The person who acts for a colleague on this day, or null. Everything in the practice asks here. */
export const standInFor = (db: Db, userId: number, date: string): number | null => substitutesOf(db, userId, date)[0] ?? null

/** Whose work a list for `userId` holds: their own, and in one's own list that of the absent people one stands in for. JSON for json_each, null for everybody. */
export const workOf = (c: Ctx, userId: number | undefined): string | null => (userId === undefined ? null : JSON.stringify(userId === c.user.id ? [userId, ...actsFor(c.db, userId)] : [userId]))

/** "in Vertretung für Clara Neumann", when the work belongs to somebody absent. */
export function standInNote(c: Ctx, ownerId: number | null): string | null {
  const name = insteadOf(c.db, c.user.id, ownerId)
  return name && `in Vertretung für ${name}`
}
