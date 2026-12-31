import { onSettled } from '../opos/engine.ts'
import type { Db } from '../../db.ts'
import { settleGoods } from './goodsTax.ts'
import { settleTrip } from './tripsTax.ts'

/** Pieces and trips behind an entry on the account of a customer: from an invoice or from the register itself. */
function behind(db: Db, clientId: number, entryId: number): { items: number[]; trips: number[] } {
  const [kind, second, id] = (db.value<string>('SELECT origin FROM entries WHERE id = ? AND clientId = ?', [entryId, clientId]) ?? '').split(':')
  const ids = (sql: string, value: string | undefined) => db.all<{ id: number }>(sql, [clientId, Number(value)]).map((r) => r.id)
  if (kind === 'invoice') return { items: ids('SELECT DISTINCT itemId AS id FROM marginSales WHERE clientId = ? AND docId = ?', second), trips: ids('SELECT DISTINCT tripId AS id FROM marginBookings WHERE clientId = ? AND docId = ?', second) }
  if (kind === 'margin' && second === 'sale') return { items: ids('SELECT itemId AS id FROM marginSales WHERE clientId = ? AND id = ?', id), trips: [] }
  if (kind === 'margin' && second === 'booking') return { items: [], trips: ids('SELECT tripId AS id FROM marginBookings WHERE clientId = ? AND id = ?', id) }
  return { items: [], trips: [] }
}

/** Money that comes in or goes back moves the tax: under Ist-Versteuerung for goods, for trips with every down payment. */
onSettled((db, client, { debit, credit, userId }) => {
  if (credit.type !== 'payment') return
  // Money that goes back belongs to the invoice it once paid, too.
  const entries = new Set([debit.entryId, ...db.all<{ entryId: number }>('SELECT DISTINCT d.entryId FROM opMatches m JOIN opItems d ON d.id = m.debitId WHERE m.creditId = ?', [credit.id]).map((r) => r.entryId)])
  for (const { items, trips } of [...entries].map((id) => behind(db, client.id, id))) {
    settleGoods(db, client, items, userId)
    for (const id of trips) settleTrip(db, client, id, userId)
  }
})
