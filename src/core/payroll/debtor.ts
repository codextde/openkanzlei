import { addDays, addMonths, type IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'
import { nextWorkday, type Place } from '../tax/deadlines.ts'
import { type Claim, shareClaims } from './attach.ts'

/** The employer has to answer within two weeks from the service of the garnishment (§ 840 Abs. 1, § 222 ZPO; gesetze-im-internet.de, read on 29.12.2026). */
export const debtorDue = (served: IsoDate, place: Place): IsoDate => nextWorkday(addDays(served, 14), place)

/** Month a claim is paid off when the pay stays as it is; null when it has no end or nothing can be attached. */
export function payoffMonth(claims: Claim[], net: Cents, cash: Cents, month: string, id: number): string | null {
  const open = new Map(claims.map((c) => [c.id, c.open]))
  if (open.get(id) == null) return null
  // Fifty years: longer than anybody works, short enough for a loop.
  for (let n = 0; n < 600; n++) {
    const shares = shareClaims(net, cash, claims.map((c) => ({ ...c, open: open.get(c.id)! })), month, String)
    if (!shares.length) return null
    for (const { claim, amount } of shares) if (claim.open !== null) open.set(claim.id, claim.open - amount)
    if (open.get(id) === 0) return addMonths(`${month}-01`, n).slice(0, 7)
  }
  return null
}
