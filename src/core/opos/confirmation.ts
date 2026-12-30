import type { IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'

/** open, late: no answer yet. resolved: the difference is explained, or gone with a booking of ours. */
export type ConfirmationState = 'open' | 'late' | 'agreed' | 'differs' | 'resolved'

export interface ConfirmationAnswer {
  /** As written in the letter. */
  balance: Cents
  /** The same day in the books as they are now. */
  now: Cents
  theirBalance: Cents | null
  answeredAt: IsoDate | null
  resolved: boolean
  replyBy: IsoDate
}

export function confirmationState(c: ConfirmationAnswer, day: IsoDate): ConfirmationState {
  if (c.answeredAt === null || c.theirBalance === null) return day > c.replyBy ? 'late' : 'open'
  if (c.theirBalance === c.balance) return 'agreed'
  return c.resolved || c.theirBalance === c.now ? 'resolved' : 'differs'
}
