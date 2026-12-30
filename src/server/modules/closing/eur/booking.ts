import { allocate } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { bookDrafts, type HelperScope, helperState, type HelperState, type Plan, scopeOf } from '../helpers/frame.ts'
import { type OverdrawnInterest, overdrawnInterest } from './interest.ts'

const helper = 'eur'

/** Moves the refused interest to its own account, so that tax balance sheet and returns add it back. */
function planOf(s: HelperScope, r: OverdrawnInterest): Plan {
  const refused = s.chart.std(s.client.chart === 'skr03' ? '2113' : '7313')
  const open = r.accounts.filter((a) => !a.partner && a.amount > a.fixed)
  const parts = allocate(r.joint, open.map((a) => a.amount - a.fixed))
  return { steps: [], notes: [], drafts: open.map((a, i) => ({ key: a.nr, debit: refused, credit: a.nr, amount: parts[i]!, text: 'Nicht abziehbare Schuldzinsen § 4 Abs. 4a EStG' })) }
}

/** The entries for a client with a balance sheet and what of them is booked. */
export const overdrawnBooking = (db: Db, client: Client, fy: FiscalYear, r: OverdrawnInterest): HelperState => {
  const s = scopeOf(db, client, fy)
  return helperState(s, helper, planOf(s, r))
}

export function bookOverdrawn(db: Db, client: Client, fy: FiscalYear, userId: number | null): number {
  if (client.profitMethod !== 'bilanz') throw new AppError('Bei der Einnahmenüberschussrechnung steht der Betrag in der Anlage EÜR. Zu buchen ist nichts.')
  const r = overdrawnInterest(db, client, fy)
  if (!r) throw new AppError('Bei dieser Rechtsform gibt es keine Überentnahmen.')
  const s = scopeOf(db, client, fy)
  return bookDrafts(s, helper, planOf(s, r), userId)
}
