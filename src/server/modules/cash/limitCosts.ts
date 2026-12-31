import { cashLimit, isAdvance, paysForGoods } from '../../../core/cash/limit.ts'
import { type Cents, round, sum } from '../../../core/money.ts'
import { docKey } from '../../../core/opos/match.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { settledItems } from '../opos/service.ts'
import type { Over } from './limit.ts'

/** Whether the whole amount paid in cash is refused or only what is above 10,000 euros. */
export type Share = 'whole' | 'excess'
export interface RefusedPart {
  fiscalYearId: number
  account: string
  /** tax: only the tax books know this part, such as a faster depreciation. */
  book: 'all' | 'tax'
  amount: Cents
}
export interface Refused {
  /** Costs that are not deductible, by fiscal year, account and book. */
  parts: RefusedPart[]
  /** Assets bought with it that stand in no register: their depreciation is refused later. */
  assets: string[]
  /** Paid without an invoice in the books, or ahead of it. */
  open: Cents
  /** Lines that still wait in the cash book. */
  waiting: Cents
}

const yearAt = (db: Db, clientId: number, date: string) => db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ? AND start <= ? AND "end" >= ?', [clientId, date, date])
const net = (parts: Pick<RefusedPart, 'amount'>[]) => sum(parts.map((p) => p.amount))

/** Costs, assets and advances of an entry, debit minus credit, tax left out. */
function boughtWith(db: Db, chart: Chart, entryId: number) {
  const rows = db.all<RefusedPart>("SELECT account, debit - credit AS amount, fiscalYearId, book FROM postings WHERE entryId = ? AND book IN ('all','tax')", [entryId]).flatMap((r) => {
    const a = chart.get(r.account)
    return a && paysForGoods(a, 'out') === 'yes' && (a.kind === 'expense' || a.kind === 'asset') ? [{ ...r, a }] : []
  })
  return {
    costs: rows.filter((r) => r.a.kind === 'expense').map(({ a: _, ...r }) => r),
    advances: rows.filter((r) => isAdvance(r.a)).map((r) => r.account),
    assets: rows.filter((r) => r.a.kind === 'asset' && !isAdvance(r.a)).map((r) => r.account),
  }
}

/** Depreciation booked so far on what an entry bought. */
const depreciationOf = (db: Db, clientId: number, entryId: number): RefusedPart[] =>
  db.all<RefusedPart>(
    `SELECT CASE WHEN e.side = 'S' THEN e.account ELSE e.contra END AS account, b.fiscalYearId, b.book, SUM(1.0 * b.amount * s.amount / (SELECT SUM(amount) FROM assetSources WHERE assetId = s.assetId)) AS amount
     FROM assetSources s JOIN assetBookings b ON b.clientId = s.clientId AND b.source = 'asset' AND b.refId = s.assetId JOIN entries e ON e.id = b.entryId
     WHERE s.clientId = $clientId AND s.entryId = $entryId AND b.book IN ('all','tax') AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id)
     GROUP BY 1, b.fiscalYearId, b.book`,
    { clientId, entryId },
  )
const captured = (db: Db, clientId: number, entryId: number) => db.value('SELECT 1 FROM assetSources WHERE clientId = ? AND entryId = ? AND assetId IS NOT NULL LIMIT 1', [clientId, entryId]) !== null

/** Credit notes of an invoice: the same partner names the same number. */
const creditNotes = (db: Db, clientId: number, invoiceId: number) =>
  db.all<{ entryId: number; amount: Cents }>(
    `SELECT c.entryId, ABS(c.amount) AS amount FROM opItems i JOIN opItems c ON c.clientId = i.clientId AND c.account = i.account AND c.docKey = i.docKey AND c.type = 'credit'
     WHERE i.clientId = ? AND i.entryId = ? AND i.type = 'invoice'`, [clientId, invoiceId])

/** The entry that clears an advance: it names the same number, or it is the one with the same amount. */
function clearedBy(db: Db, clientId: number, entryId: number, account: string): number | null {
  const advance = db.one<{ date: string; doc1: string | null; amount: Cents }>('SELECT date, doc1, amount FROM entries WHERE id = ?', [entryId])!
  const rows = db.all<{ id: number; date: string; doc1: string | null; amount: Cents; paid: number }>(
    `SELECT e.id, e.date, e.doc1, e.amount, (e.account = $account) = (e.side = 'S') AS paid FROM entries e
     WHERE e.clientId = $clientId AND $account IN (e.account, e.contra) AND e.phase <> 'open' AND e.reversalOf IS NULL AND e.reversal = 0 AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id) ORDER BY e.date, e.id`, { clientId, account })
  const later = rows.filter((r) => !r.paid && r.date >= advance.date)
  const named = docKey(advance.doc1) && later.find((r) => docKey(r.doc1) === docKey(advance.doc1))
  if (named) return named.id
  // Several advances of the same size are cleared in the order they were paid.
  const before = rows.filter((r) => r.paid && r.amount === advance.amount && (r.date < advance.date || (r.date === advance.date && r.id < entryId))).length
  return later.filter((r) => r.amount === advance.amount)[before]?.id ?? null
}

interface Claim {
  entryId: number
  gross: Cents
  cash: Cents
  paidOn: string
}
/** What § 4 Abs. 5 Satz 1 Nr. 14 EStG refuses of payments above the limit: the costs behind the invoices, or of the entry itself. On the cash basis they belong to the year of the payment. */
export function refusedCosts(db: Db, client: Client, over: Over, share: Share): Refused {
  const chart = getChart(db, client)
  const result: Refused = { parts: [], assets: [], open: 0, waiting: 0 }
  const claims: Claim[] = []
  const claim = (c: Claim, depth = 0): void => {
    const [advance] = boughtWith(db, chart, c.entryId).advances
    if (!advance) return void claims.push(c)
    const next = depth < 5 ? clearedBy(db, client.id, c.entryId, advance) : null
    if (next === null) return void (result.open += c.cash)
    settle(next, c.cash, c.paidOn, depth + 1)
  }
  /** Follows an entry to the invoices it settles. A discount is part of what is settled, but nobody paid it. */
  const settle = (entryId: number, cash: Cents, paidOn: string, depth: number): void => {
    const entry = db.one<{ account: string; contra: string; amount: Cents }>('SELECT account, contra, amount FROM entries WHERE id = ?', [entryId])!
    const { costs, assets, advances } = boughtWith(db, chart, entryId)
    if (net(costs) > 0 || assets.length || (depth === 0 && advances.length)) return claim({ entryId, gross: entry.amount, cash, paidOn }, depth)
    const items = settledItems(db, client.id, [entryId])
    const settled = sum(items.map((i) => i.amount))
    const paid = settled > entry.amount ? cash / settled : cash / entry.amount
    for (const i of items) if (i.invoiceId !== null) claim({ entryId: i.invoiceId, gross: i.gross, cash: i.amount * paid, paidOn }, depth)
    result.open += Math.max(0, cash - paid * sum(items.filter((i) => i.invoiceId !== null).map((i) => i.amount)))
  }
  let back = over.returned
  for (const p of over.payments) {
    if (p.back) continue
    if (p.amount < 0) back -= p.amount
    else if (!p.ledger.length) result.waiting += p.amount
    else for (const id of p.ledger) settle(id, db.value<Cents>('SELECT amount FROM entries WHERE id = ?', [id])!, p.date, 0)
  }

  const cash = sum(claims.map((c) => c.cash))
  const kept = cash ? Math.max(0, 1 - back / cash) : 0
  const above = share === 'whole' ? 1 : (over.total - cashLimit.amount) / over.total
  for (const c of claims) {
    const { costs, assets } = boughtWith(db, chart, c.entryId)
    // An advance that is set off names the invoice as well, but takes no costs back.
    const credits = creditNotes(db, client.id, c.entryId).map((n) => ({ ...n, costs: -net(boughtWith(db, chart, n.entryId).costs) })).filter((n) => n.costs > 0)
    const given = sum(credits.map((n) => n.costs))
    const gross = c.gross - sum(credits.map((n) => n.amount))
    const part = gross > 0 ? Math.min(1, (c.cash * kept) / gross) * above : 0
    const left = net(costs) > 0 ? Math.max(0, 1 - given / net(costs)) : 0
    const paidIn = client.profitMethod === 'euer' ? yearAt(db, client.id, c.paidOn) : null
    for (const r of costs) result.parts.push({ ...r, fiscalYearId: paidIn ?? r.fiscalYearId, amount: r.amount * part * left })
    if (!assets.length || !part) continue
    for (const r of depreciationOf(db, client.id, c.entryId)) result.parts.push({ ...r, amount: r.amount * part })
    if (!captured(db, client.id, c.entryId)) result.assets.push(...assets.map((nr) => `${nr} ${chart.get(nr)!.name}`))
  }
  result.open = round(result.open)
  result.parts = [...Map.groupBy(result.parts, (p) => `${p.fiscalYearId}|${p.account}|${p.book}`).values()].map((list) => ({ ...list[0]!, amount: round(net(list)) })).filter((p) => p.amount > 0)
  return result
}
