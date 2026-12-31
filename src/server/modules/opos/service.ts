import { today } from '../../../core/dates.ts'
import { percentOf } from '../../../core/money.ts'
import type { ItemType } from '../../../core/opos/match.ts'
import type { Db } from '../../db.ts'
import './engine.ts'

export interface OpenItem {
  /** The entry that opened the item. */
  entryId: number
  account: string
  partnerId: number | null
  name: string
  kind: 'customer' | 'supplier'
  date: string
  dueDate: string
  doc1: string | null
  text: string | null
  /** Positive: they owe us (customer) or we owe them (supplier). Credit notes and overpayments are negative. */
  amount: number
  paid: number
  open: number
  discountUntil: string | null
  /** Cash discount in cents that is still possible. */
  discount: number
  dunningLevel: number
  documentId: number | null
}
export interface OpenItemQuery {
  kind?: 'customer' | 'supplier'
  account?: string
  /** State on this day; today when missing. */
  asOf?: string
}

export interface Item extends OpenItem {
  id: number
  type: ItemType
  /** Day in the ledger; `date` is the day of the invoice. */
  posted: string
  deferred: boolean
  noAuto: boolean
  dunningBlocked: boolean
  collectionAt: string | null
  note: string | null
  vatCode: string | null
}

/** Items of the client as they stood on a day, settled ones only when asked for. */
export function items(db: Db, clientId: number, query: OpenItemQuery & { settled?: boolean } = {}): Item[] {
  const asOf = query.asOf ?? today()
  const settled = (side: 'debitId' | 'creditId') => `(SELECT COALESCE(SUM(m.amount), 0) FROM opMatches m WHERE m.${side} = i.id AND m.date <= $asOf AND (m.until IS NULL OR m.until > $asOf))`
  // Settled today, but open on the day asked for: some of its payments came later or were taken back.
  const openThen = 'clientId = $clientId AND (date > $asOf OR until IS NOT NULL)'
  const rows = db.all<Omit<Item, 'open' | 'discount' | 'paid' | 'deferred' | 'noAuto' | 'dunningBlocked'> & { cleared: number; discountPercent: number | null; deferredTo: string | null; noAuto: number; dunningBlocked: number }>(
    `SELECT i.id, i.entryId, i.account, i.type, p.id AS partnerId, p.name, p.kind, i.date AS posted, i.docDate AS date, COALESCE(i.deferredTo, i.dueDate) AS dueDate, i.deferredTo, e.doc1, e.text, e.documentId,
       CASE p.kind WHEN 'customer' THEN i.amount ELSE -i.amount END AS amount, CASE WHEN i.amount > 0 THEN ${settled('debitId')} ELSE ${settled('creditId')} END AS cleared,
       i.discountUntil, i.discountPercent, i.dunningLevel, i.noAuto, i.dunningBlocked, i.collectionAt, i.note, i.vatCode
     FROM opItems i JOIN partners p ON p.clientId = i.clientId AND p.account = i.account JOIN entries e ON e.id = i.entryId
     WHERE i.clientId = $clientId AND i.state = 'live' AND i.date <= $asOf AND ($kind IS NULL OR p.kind = $kind) AND ($account IS NULL OR i.account = $account)
       ${query.settled ? '' : `AND (i.rest <> 0 OR i.id IN (SELECT debitId FROM opMatches WHERE ${openThen}) OR i.id IN (SELECT creditId FROM opMatches WHERE ${openThen}))`}
     ORDER BY i.account, i.date, i.id`,
    { clientId, asOf, kind: query.kind, account: query.account },
  )
  return rows.flatMap(({ cleared, discountPercent, deferredTo, ...row }) => {
    const paid = row.amount < 0 ? -cleared : cleared
    const open = row.amount - paid
    if (open === 0 && !query.settled) return []
    const possible = discountPercent !== null && row.discountUntil !== null && row.discountUntil >= asOf && open > 0
    return [{ ...row, paid, open, discount: possible ? percentOf(open, discountPercent) : 0, deferred: deferredTo !== null, noAuto: Boolean(row.noAuto), dunningBlocked: Boolean(row.dunningBlocked) }]
  })
}

/** Items that are not settled on a day. */
export const openItems = (db: Db, clientId: number, query: OpenItemQuery = {}): OpenItem[] => items(db, clientId, query)

/** Credit limit of each customer that has one, and what is open there now. */
export const creditLimits = (db: Db, clientId: number): Map<string, { limit: number; open: number }> =>
  new Map(
    db.all<{ account: string; limit: number; open: number }>(
      `SELECT p.account, p.creditLimit AS "limit", COALESCE((SELECT SUM(i.rest) FROM opItems i WHERE i.clientId = p.clientId AND i.account = p.account AND i.state = 'live'), 0) AS open FROM opPartners p WHERE p.clientId = ? AND p.creditLimit IS NOT NULL`,
      [clientId],
    ).map(({ account, ...r }) => [account, r]),
  )
/** null: no limit. */
export const setCreditLimit = (db: Db, clientId: number, account: string, limit: number | null): void =>
  void db.run('INSERT INTO opPartners (clientId, account, creditLimit) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET creditLimit = excluded.creditLimit', [clientId, account, limit])

export interface SettledItem {
  /** The payment. */
  entryId: number
  itemId: number
  /** Invoice behind it; for a balance carried forward the one of the year before, null when that is not known. */
  invoiceId: number | null
  /** What this payment settled, and the whole invoice. */
  amount: number
  gross: number
}
/** Invoices that payments settle today. */
export function settledItems(db: Db, clientId: number, entryIds: number[]): SettledItem[] {
  return db.all<SettledItem>(
    `SELECT p.entryId, i.id AS itemId, m.amount, COALESCE(ABS(b.amount), ABS(i.amount)) AS gross, CASE i.type WHEN 'opening' THEN b.entryId ELSE i.entryId END AS invoiceId
     FROM opItems p JOIN opMatches m ON (m.debitId = p.id OR m.creditId = p.id) AND m.until IS NULL JOIN opItems i ON i.id = CASE WHEN m.debitId = p.id THEN m.creditId ELSE m.debitId END
       LEFT JOIN opItems b ON b.id = (SELECT MAX(o.id) FROM opItems o WHERE i.type = 'opening' AND o.clientId = i.clientId AND o.account = i.account AND o.docKey = i.docKey AND o.type = 'invoice' AND o.state = 'carried')
     WHERE p.clientId = ? AND p.entryId IN (SELECT value FROM json_each(?)) ORDER BY m.id`,
    [clientId, JSON.stringify(entryIds)],
  )
}
