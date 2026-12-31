import { addDays, today } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { openItems } from '../opos/service.ts'
import { type BankBalance, bankBalance } from './balance.ts'
import { euroOf, paymentSql, toPayment } from './payments.ts'

export interface Liquidity extends BankBalance {
  /** Next 30 days, overdue included. */
  incoming: number
  outgoing: number
}

/** Money now (without trust accounts), and what is due in the next 30 days: open items and payments on the list that settle none. */
export function liquidity(db: Db, client: Client): Liquidity {
  const now = today()
  const end = addDays(now, 30)
  const planned = readRows('Zahlung', db.all<Parameters<typeof toPayment>[0]>(`SELECT * FROM (${paymentSql} WHERE p.clientId = ?) WHERE status <> 'paid' AND date <= ?`, [client.id, end]), toPayment)
  const settled = new Set(planned.flatMap((p) => p.items.map((i) => i.entryId)))
  const due = openItems(db, client.id).filter((i) => !settled.has(i.entryId) && i.dueDate <= end)
  // A credit note makes the same side smaller, as in the list of open items.
  const total = (kind: 'customer' | 'supplier', payment: 'debit' | 'transfer') => sum(due.filter((i) => i.kind === kind).map((i) => i.open)) + sum(planned.filter((p) => p.kind === payment).map((p) => euroOf(db, p) ?? 0))
  return { ...bankBalance(db, client, now), incoming: total('customer', 'debit'), outgoing: total('supplier', 'transfer') }
}
