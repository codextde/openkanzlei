import { today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { type DeadlineInput, finishDeadline, setDeadline } from '../practice/service.ts'

interface Known {
  ref: string
  status: 'open' | 'check' | 'done' | 'void'
  doneBy: number | null
}
/**
 * Keeps one deadline of the book in step with its reason. When the reason goes away the entry is closed without a name; if it
 * comes back, a new entry follows, because closed ones are history. What a person ticked off stays so, unless `again` is set.
 */
export function keepDeadline(db: Db, wanted: DeadlineInput | null, base: string, o: { userId?: number | null; again?: boolean } = {}): void {
  const known = db.all<Known>("SELECT ref, status, doneBy FROM deadlines WHERE ref = $base OR ref LIKE $base || ':%' ORDER BY id DESC", { base })
  const open = known.find((d) => d.status === 'open')
  if (!wanted) return open && finishDeadline(db, open.ref, o.userId ?? null)
  if (wanted.due < today() && !open) return
  const last = known[0]
  if (!open && last && !o.again && (last.status === 'void' || last.doneBy !== null)) return
  setDeadline(db, { ...wanted, ref: open?.ref ?? (last ? `${base}:${known.length + 1}` : base) })
}
