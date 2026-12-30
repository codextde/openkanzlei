import { type VatAccounts, vatAccounts } from '../../../core/public/vat.ts'
import type { Db } from '../../db.ts'
import type { Books } from './base.ts'

/** The accounts for VAT with what the town has chosen itself; null while it files no returns. */
export const vatPlaces = (b: Books): VatAccounts | null => (b.config.vat ? { ...vatAccounts[b.profile.state]!, ...pick(b.config.vat) } : null)
const pick = ({ received, refunded, paid, remitted }: NonNullable<Books['config']['vat']>) => ({ received, refunded, paid, remitted })

/** A business of the municipality files nothing itself. */
export const takeVat = (db: Db, booksId: number): void => void db.run("UPDATE clients SET vatPeriod = 'none' WHERE id = ?", [booksId])

/** Accounts that hold tax, not income or cost. */
export const taxAccounts = (b: Books): string[] => {
  const p = vatPlaces(b)
  return p ? [p.input, p.output, p.pending, p.adjust, p.office] : []
}
/** Where the money of a tax account stands in the finance statement. */
export function vatFlow(b: Books, account: string, incoming: boolean): string | null {
  const p = vatPlaces(b)
  if (!p) return null
  if (account === p.office) return incoming ? p.refunded : p.remitted
  if (account === p.output || account === p.pending) return p.received
  return account === p.input || account === p.adjust ? p.paid : null
}
