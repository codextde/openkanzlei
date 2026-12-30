import { isA, under } from './accounts.ts'
import { byPrefix, placeOf, type StateProfile } from './state.ts'

/**
 * Finance account (class 6 or 7) for money that moves against `account`: income and expense have a twin with the same
 * digits, balance sheet accounts a pair for receipts and payments. null when nobody can tell from the account alone.
 */
export function financeAccount(profile: StateProfile, exists: (nr: string) => boolean, account: string, incoming: boolean): string | null {
  const pair = byPrefix(profile.flows, account)
  if (pair) return pair[incoming ? 0 : 1]
  if (!under(profile.twins, account)) return null
  const start = profile.classes[isA(profile, 'income', account) ? 'receipt' : 'payment'][0]!
  // An account the municipality added itself falls back to the official one next to it.
  const group = start + account.slice(1, 3)
  for (const nr of [start + account.slice(1), `${group}1`, `${group}9`, `${group}0`]) if (exists(nr)) return nr
  return null
}
/** Does the row of this finance account belong to the current administration? */
export function isCurrent(profile: StateProfile, nr: string): boolean {
  const row = profile.finance[placeOf(profile.finance, nr)]?.nr
  return Boolean(row) && (profile.rows.currentBeside?.includes(row!) || [profile.rows.currentIn, profile.rows.currentOut].some((sum) => profile.finance.find((r) => r.nr === sum)!.of!.includes(row!)))
}
