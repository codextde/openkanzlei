import { today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'

/**
 * Substitutes. A colleague who stands in sees and does the work of the absent person, with their own rights only:
 * a client they may not open stays closed. Every module asks here, nobody keeps a second list.
 */

/** Who stands in for this person on that day. */
export const substitutesOf = (db: Db, userId: number, date = today()): number[] =>
  db.all<{ id: number }>('SELECT DISTINCT s.substituteId AS id FROM substitutes s JOIN users u ON u.id = s.substituteId AND u.active = 1 WHERE s.userId = ? AND s.start <= ? AND s."end" >= ? ORDER BY s.id', [userId, date, date]).map((r) => r.id)

/** The absent people somebody stands in for on that day, without themselves. */
export const actsFor = (db: Db, userId: number, date = today()): number[] =>
  db.all<{ id: number }>('SELECT DISTINCT userId AS id FROM substitutes WHERE substituteId = ? AND start <= ? AND "end" >= ? ORDER BY userId', [userId, date, date]).map((r) => r.id)

/** For the log: the name of the person this work belongs to, when somebody does it in their place. */
export function insteadOf(db: Db, userId: number, ownerId: number | null | undefined, date = today()): string | null {
  if (!ownerId || ownerId === userId || !actsFor(db, userId, date).includes(ownerId)) return null
  return db.value<string>('SELECT name FROM users WHERE id = ?', [ownerId])
}
