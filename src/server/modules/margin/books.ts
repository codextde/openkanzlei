import { today } from '../../../core/dates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { sum } from '../../../core/money.ts'
import type { SaleEvent } from '../../../core/vat/margin.ts'
import { periodAt } from '../../../core/vat/periods.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { fiscalYearAt } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { deleteEntry, type EntryRow, post } from '../ledger/service.ts'

/** plain: the part without tax. taxed: the margin, the account splits the tax off. free: § 25 Abs. 2 UStG. */
const accounts = {
  skr03: { plain: '8193', taxed: '8191', free: '8194', goods: '3200', services: '3100', prepaid: '1510', clearing: '1593', advance: '1710', advance19: '1718', advance7: '1711', sales19: '8400', sales7: '8300', abroad: '8338', input19: '1576', input7: '1571', importTax: '1588' },
  skr04: { plain: '4138', taxed: '4136', free: '4139', goods: '5200', services: '5900', prepaid: '1180', clearing: '1495', advance: '3250', advance19: '3272', advance7: '3260', sales19: '4400', sales7: '4300', abroad: '4338', input19: '1406', input7: '1401', importTax: '1433' },
} as const
export type Role = keyof (typeof accounts)['skr03']
export const accountOf = (db: Db, client: Client): ((role: Role) => string) => {
  const chart = getChart(db, client)
  return (role) => chart.std(accounts[client.chart][role])
}

/** An entry as it should be: `amount` stands on the debit side of `account`, a negative one on the credit side. */
export interface Wanted extends Pick<EntryInput, 'account' | 'contra' | 'taxKey' | 'doc1' | 'documentId' | 'serviceDate' | 'text' | 'reversal'> {
  origin: string
  date: string
  amount: number
}
const signed = (e: Pick<EntryRow, 'side' | 'amount' | 'reversal'>) => (e.side === 'S' ? 1 : -1) * (e.reversal ? -e.amount : e.amount)
/** The day itself, or today when its fiscal year is closed or missing. */
const openDay = (db: Db, client: Client, day: string) => (fiscalYearAt(db, client.id, day)?.status === 'open' ? day : today())

/** Whether the tax office has the return for this day, for its month or quarter or for the year. */
const isFiled = (db: Db, client: Client, day: string): boolean =>
  Boolean(db.value("SELECT 1 FROM vatReturns WHERE clientId = ? AND status = 'filed' AND ((kind = 'ustva' AND period IN (?, ?)) OR (kind = 'ust' AND period = ?))", [client.id, periodAt(day, 'month'), periodAt(day, 'quarter'), day.slice(0, 4)]))

/**
 * Brings the entries below the prefixes to what is wanted: a second run changes nothing. Open entries that differ are replaced, locked ones
 * stay and get the difference. With `late`, for entries with tax, those of a filed return stay as well, and it says where the difference goes:
 * `own`: to its own day, a sale typed late belongs into the return of its month; `filed`: to today when that return is filed; `known`: always
 * to today, because it counts when it is known.
 */
export function reconcile(db: Db, client: Client, prefixes: string[], wanted: Wanted[], userId: number | null, late?: 'own' | 'filed' | 'known'): void {
  const chart = getChart(db, client)
  const key = (e: { origin?: string | null; account: string; contra: string }) => `${e.origin}|${e.account}|${e.contra}`
  const goals = new Map(wanted.filter((w) => w.amount !== 0).map((w) => ({ ...w, account: chart.get(w.account)?.nr ?? w.account, contra: chart.get(w.contra)?.nr ?? w.contra })).map((w) => [key(w), w]))
  const have = Map.groupBy(prefixes.flatMap((p) => db.all<EntryRow>('SELECT * FROM entries WHERE clientId = ? AND origin >= ? AND origin < ? ORDER BY id', [client.id, p, `${p}~`])), key)
  const months = new Map<string, boolean>()
  const filed = (day: string): boolean => {
    const month = day.slice(0, 7)
    if (late && !months.has(month)) months.set(month, isFiled(db, client, day))
    return months.get(month) ?? false
  }
  const make: EntryInput[] = []
  for (const k of new Set([...have.keys(), ...goals.keys()])) {
    const entries = have.get(k) ?? []
    const stays = entries.some((e) => e.journalNo !== null || filed(e.date))
    const last = entries.at(-1)
    const w: Wanted = goals.get(k) ?? { origin: last!.origin!, account: last!.account, contra: last!.contra, taxKey: last!.taxKey, doc1: last!.doc1, text: last!.text, date: last!.date, amount: 0 }
    const open = entries.filter((e) => e.journalNo === null && !filed(e.date))
    const right = sum(entries.map(signed)) === w.amount && open.every((e) => (e.taxKey ?? null) === (w.taxKey ?? null) && (e.doc1 ?? null) === (w.doc1 ?? null))
    const elsewhere = stays || filed(w.date) || openDay(db, client, w.date) !== w.date
    if (right && (elsewhere || (open.length === Number(w.amount !== 0) && open.every((e) => e.date === w.date)))) continue
    const day = openDay(db, client, elsewhere && (late === 'known' || (late === 'filed' && filed(w.date))) ? today() : w.date)
    // A difference booked in another month before stays there.
    const replaced = late && elsewhere ? open.filter((e) => e.date.slice(0, 7) === day.slice(0, 7)) : open
    for (const e of replaced) deleteEntry(db, client.id, e.id, userId)
    const rest = entries.filter((e) => !replaced.includes(e))
    const amount = w.amount - sum(rest.map(signed))
    const reversal = Boolean(w.reversal) && rest.length === 0
    if (amount !== 0) make.push({ ...w, reversal, date: day, amount: Math.abs(amount), side: amount > 0 !== reversal ? 'S' : 'H', text: w.text?.slice(0, 60) })
  }
  if (make.length) post(db, client.id, make, { userId, origin: 'vat' })
}

/** The day the money counts, and what a cash discount takes off the price. */
interface Receipt {
  creditId: number
  amount: number
  day: string
  /** The money went back, to the customer or to another invoice; a cancelled invoice alone does not do that. */
  back: string | null
  discount: number
  paid: number
}
/** What customers paid on these entries: money in, money back, and cash discount as a lower price. `share`: part of the entries that belongs to one sale. */
export function receipts(db: Db, client: Client, entryIds: number[], share: number): SaleEvent[] {
  if (entryIds.length === 0) return []
  const rows = db.all<Receipt>(
    `SELECT c.entryId AS creditId, m.amount, c.date AS day, COALESCE(e.discount, 0) AS discount, e.amount AS paid,
       CASE WHEN m.until IS NULL OR (SELECT amount FROM opItems WHERE id = m.endedBy) > 0 THEN m.until ELSE (SELECT MIN(x.date) FROM opMatches x WHERE x.creditId = m.creditId AND x.id > m.id) END AS back
     FROM opMatches m JOIN opItems d ON d.id = m.debitId JOIN opItems c ON c.id = m.creditId JOIN entries e ON e.id = c.entryId
     WHERE m.clientId = ? AND c.type = 'payment' AND COALESCE(e.origin, '') NOT GLOB 'invoice:*' AND COALESCE(e.origin, '') NOT GLOB 'margin:*' AND d.entryId IN (${entryIds.map(Number).join(',')}) ORDER BY c.date, m.id`,
    [client.id],
  )
  return [...Map.groupBy(rows, (r) => r.creditId)].flatMap(([id, list]) => {
    const part = (rs: Receipt[], of: (r: Receipt) => number) => Math.round(sum(rs.map(of)) * share)
    const off = (r: Receipt) => (r.amount * r.discount) / (r.paid + r.discount)
    const back = list.filter((r) => r.back)
    const event = (key: string, date: string, rs: Receipt[], sign: 1 | -1): SaleEvent[] => (rs.length === 0 ? [] : [
      { key, date, received: sign * part(rs, (r) => r.amount - off(r)) },
      ...(part(rs, off) ? [{ key: `${key}:skonto`, date, price: -sign * part(rs, off) }] : []),
    ])
    return [...event(`paid:${id}`, list[0]!.day, list, 1), ...event(`back:${id}`, back[0]?.back ?? '', back, -1)]
  })
}
export const entriesFrom = (db: Db, client: Client, origin: string): number[] => db.all<{ id: number }>('SELECT id FROM entries WHERE clientId = ? AND origin = ?', [client.id, origin]).map((e) => e.id)
