import { today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { actsFor } from '../system/service.ts'

export interface Seat {
  userId: number
  /** The person this seat belongs to when somebody stands in for them. */
  forUserId: number | null
}
/**
 * For whom somebody may decide in a stage: for themselves, or for a person they stand in for. Everybody decides once and every seat counts once,
 * so that four eyes stay two people.
 */
export function seatOf(db: Db, people: number[], votes: Seat[], userId: number, day = today()): Seat | null {
  if (votes.some((v) => v.userId === userId)) return null
  const taken = new Set(votes.map((v) => v.forUserId ?? v.userId))
  if (people.includes(userId) && !taken.has(userId)) return { userId, forUserId: null }
  const absent = actsFor(db, userId, day).find((id) => people.includes(id) && !taken.has(id))
  return absent === undefined ? null : { userId, forUserId: absent }
}
