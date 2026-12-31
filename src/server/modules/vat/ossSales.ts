import { allocate, percentOf, round, sum } from '../../../core/money.ts'
import { ossCodes, type VatCode } from '../../../core/vat/codes.ts'
import { ossSplit } from '../../../core/vat/oss.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'

export interface OssPosting {
  postingId: number
  entryId: number
  date: string
  /** Day that decides on the period: the delivery, or the accepted payment under the import scheme (§ 13 Abs. 1 Nr. 1 Buchst. f bis h UStG); what goes back belongs to its sale. */
  day: string
  account: string
  /** Revenue account of the sale: it says whether goods or services were sold. */
  revenue: string
  code: VatCode
  country: string | null
  rate: number | null
  base: number
  /** What the customer paid, foreign tax included. */
  gross: number
  /** The invoice booked the tax beside the revenue, so the revenue holds the net amount. */
  apart: boolean
  /** From an invoice of the program, which has booked its foreign tax. */
  invoiced: boolean
  /** Goods or money back, and nobody said when the sale was. */
  undated: boolean
  /** Reversed, or the reversal itself. */
  undone: boolean
  doc1: string | null
  text: string | null
  createdAt: string
}
/** Tax accounts for the countries of the customers. */
export const foreignTax = { skr03: { goods: '1767', services: '1728' }, skr04: { goods: '3817', services: '3798' } } as const

const codes = ossCodes.map((c) => `'${c}'`).join(',')
/** Under the import scheme the payment decides, and that is the day of the booking. */
const daySold = (code: VatCode, date: string, service: string | null) => (code === 'IOSS' ? date : (service ?? date))
const dayBack = (service: string | null, date: string) => (service && service < date ? service : date)

type Raw = Omit<OssPosting, 'day' | 'gross' | 'revenue' | 'undated'> & { first: string | null; firstService: string | null; firstId: number | null; serviceDate: string | null; discount: number | null; origin: string | null }
/** Sales of all schemes, by the date of the booking. */
export function ossPostings(db: Db, client: Client, from: string, to: string): OssPosting[] {
  const tax = getChart(db, client).std(foreignTax[client.chart].goods)
  return db
    .all<Raw>(
      `SELECT p.id AS postingId, p.entryId, p.date, p.account, p.vatCode AS code, e.country, e.vatRate AS rate, p.vatBase AS base, e.doc1, e.text, e.serviceDate, e.discount, e.createdAt, o.id AS firstId, o.date AS first, o.serviceDate AS firstService,
         COALESCE(o.origin, e.origin) AS origin, COALESCE(o.origin, e.origin) LIKE 'invoice:%' AS invoiced, o.id IS NOT NULL OR EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id) AS undone,
         COALESCE(o.origin, e.origin) LIKE 'invoice:%' AND EXISTS (SELECT 1 FROM entries t WHERE t.clientId = p.clientId AND t.origin = COALESCE(o.origin, e.origin) AND t.contra = $tax) AS apart
       FROM postings p JOIN entries e ON e.id = p.entryId LEFT JOIN entries o ON o.id = e.reversalOf
       WHERE p.clientId = $clientId AND p.date BETWEEN $from AND $to AND p.phase <> 'open' AND p.book IN ('all','hgb') AND p.vatCode IN (${codes}) ORDER BY p.date, p.id`,
      { clientId: client.id, from, to, tax },
    )
    .flatMap(({ first, firstService, firstId, serviceDate, discount, origin, ...r }) => {
      const [date, service, base] = first ? [first, firstService, -r.base] : [r.date, serviceDate, r.base]
      const own = { ...r, apart: Boolean(r.apart), invoiced: Boolean(r.invoiced), undone: Boolean(r.undone), revenue: r.account, day: base < 0 ? dayBack(service, date) : daySold(r.code, date, service), undated: base < 0 && !service && !origin?.startsWith('invoice:') }
      // A cash discount or a loss says nothing about the country: it changes the sales that were paid with it.
      const sales = discount || !r.country ? settledSales(db, firstId ?? r.entryId) : []
      if (sales.length === 0) return [own]
      const parts = allocate(r.base, sales.map((s) => s.amount))
      return sales.map((s, i) => ({ ...own, base: parts[i]!, country: r.country ?? s.country, rate: r.rate ?? s.rate, day: daySold(s.code, s.date, s.service), revenue: s.revenue, undated: false }))
    })
    .map((r) => ({ ...r, gross: r.apart ? r.base + percentOf(r.base, r.rate ?? 0) : r.base }))
}

/** The sales an entry paid, or had paid before it was taken back. */
function settledSales(db: Db, entryId: number): { code: VatCode; country: string; rate: number; date: string; service: string | null; revenue: string; amount: number }[] {
  const rows = db.all<ReturnType<typeof settledSales>[number] & { until: string | null }>(
    `SELECT p.vatCode AS code, s.country, s.vatRate AS rate, s.date, s.serviceDate AS service, p.account AS revenue, m.amount, m.until FROM opItems i JOIN (SELECT id, debitId AS own, creditId AS other, amount, until FROM opMatches UNION ALL SELECT id, creditId, debitId, amount, until FROM opMatches) m ON m.own = i.id
       JOIN opItems x ON x.id = m.other JOIN entries s ON s.id = x.entryId JOIN postings p ON p.entryId = s.id AND p.vatCode IN (${codes}) WHERE i.entryId = ? AND s.country IS NOT NULL AND s.discount IS NULL ORDER BY m.id`,
    [entryId],
  )
  const last = rows.some((r) => !r.until) ? null : (rows.map((r) => r.until!).sort().at(-1) ?? null)
  return rows.filter((r) => r.until === last)
}

/**
 * Money on a down payment invoice of an older version stands on the revenue account without a country, on a cash basis with Soll-Versteuerung.
 * It counts with the delivery (§ 13 Abs. 1 Nr. 1 Buchst. g UStG): with the final invoice, until then in no period.
 */
export function ossDownPayments(db: Db, sales: OssPosting[]): OssPosting[] {
  return sales.flatMap((s) => {
    if (s.country) return [s]
    const taxes = db.all<{ country: string; rate: number; day: string; weight: number }>(
      `SELECT json_extract(d.buyer, '$.country') AS country, l.rate, COALESCE(f.deliveryDate, f.periodEnd, f.date, '9999-12-31') AS day, SUM(l.net * (100 + l.rate)) AS weight
       FROM entries e LEFT JOIN entries o ON o.id = e.reversalOf JOIN salesDocs d ON d.clientId = e.clientId AND COALESCE(o.origin, e.origin) LIKE 'advance:' || d.id || ':%' JOIN salesLines l ON l.docId = d.id AND l.type = 'item'
         LEFT JOIN salesDocs f ON f.orderId = d.orderId AND f.kind = 'final' AND f.status = 'final' AND d.status = 'final' WHERE e.id = ? GROUP BY l.rate`,
      [s.entryId],
    )
    if (taxes.length === 0) return [s]
    const parts = allocate(s.gross, taxes.map((t) => round(t.weight)))
    return taxes.map(({ country, rate, day }, i) => ({ ...s, country, rate, day, undated: false, base: parts[i]!, gross: parts[i]! }))
  })
}

/** Net amount for Kz 45. What goes to customers in Germany under the import scheme is only reported there (§ 18k Abs. 4 Satz 4 UStG). */
export const inGermanReturn = (s: Pick<OssPosting, 'code' | 'country' | 'base' | 'rate' | 'apart'>): number => (s.code === 'IOSS' && s.country?.toUpperCase() === 'DE' ? 0 : s.apart ? s.base : ossSplit(s.base, s.rate ?? 0).net)
/** Version 0.4.0 took the foreign tax off once more where the invoice had booked it beside the revenue. */
export const takenTwice = (s: Pick<OssPosting, 'base' | 'rate' | 'apart'>): number => (s.apart ? s.base - ossSplit(s.base, s.rate ?? 0).net : 0)

interface Settled {
  itemId: number
  matchId: number
  amount: number
  /** The day the money came; between an invoice and what lowers it the day they met. */
  day: string
  /** Money went back for a credit note. */
  refund: boolean
}
/** From this day on the EU and the non-EU scheme go by the delivery, also under Ist-Versteuerung (§ 13 Abs. 1 Nr. 1 Buchst. f und g, § 27 Abs. 1 UStG as amended by the JStG 2026). */
const byDelivery = '2027-01-01'
/** Whether money makes its share of the tax due under Ist-Versteuerung; what came in before that day has done so already. */
export const moneyCounts = (code: VatCode, sold: string, paid = sold): boolean => code === 'IOSS' || sold < byDelivery || paid < byDelivery

/**
 * Ist-Versteuerung holds for the schemes, too, for what was delivered before 2027: what stands on the account of a customer counts with the
 * money, in its share. What goes back lowers the period in which the sale counted.
 */
export function ossReceived(db: Db, client: Client, sales: OssPosting[]): OssPosting[] {
  if (client.vatMethod !== 'ist' || sales.length === 0) return sales
  const chart = getChart(db, client)
  const items = Map.groupBy(
    db.all<{ id: number; entryId: number; account: string; amount: number }>(`SELECT id, entryId, account, ABS(amount) AS amount FROM opItems WHERE clientId = ? AND state = 'live' AND entryId IN (SELECT entryId FROM postings WHERE clientId = ? AND vatCode IN (${codes}))`, [client.id, client.id]).filter((i) => chart.isPersonal(i.account)),
    (i) => i.entryId,
  )
  const half = (own: string, other: string) =>
    `SELECT i.id AS itemId, m.id AS matchId, m.amount, CASE WHEN x.type = 'payment' AND i.type <> 'payment' THEN x.date WHEN i.type = 'payment' AND x.type <> 'payment' THEN i.date ELSE m.date END AS day, i.type <> 'payment' AND x.type = 'payment' AND x.amount > 0 AS refund
     FROM opItems i JOIN opMatches m ON m.${own} = i.id AND m.until IS NULL JOIN opItems x ON x.id = m.${other} WHERE i.clientId = $id AND i.entryId IN (SELECT entryId FROM postings WHERE clientId = $id AND vatCode IN (${codes}))`
  const settled = Map.groupBy(db.all<Settled>(`${half('debitId', 'creditId')} UNION ALL ${half('creditId', 'debitId')} ORDER BY matchId`, { id: client.id }), (m) => m.itemId)
  return sales.flatMap((s) => {
    const item = items.get(s.entryId)?.[0]
    const byMoney = moneyCounts(s.code, s.day)
    if (!byMoney && s.base < 0) return [s]
    if (!item) return [{ ...s, day: s.base > 0 && byMoney ? s.date : s.day }]
    let [before, amount] = [{ base: 0, gross: 0 }, 0]
    const parts = (settled.get(item.id) ?? []).map((m) => {
      amount += m.amount
      const now = { base: round((s.base * amount) / item.amount), gross: round((s.gross * amount) / item.amount) }
      const part = { ...s, base: now.base - before.base, gross: now.gross - before.gross, day: m.refund ? (paidOn(db, client.id, s.entryId) ?? s.day) : m.day, undated: false }
      before = now
      return part
    })
    if (byMoney) return parts
    // Money of before 2027 had made its tax due already; the delivery brings the rest.
    const early = parts.filter((p) => moneyCounts(s.code, s.day, p.day))
    return [...early, { ...s, base: s.base - sum(early.map((p) => p.base)), gross: s.gross - sum(early.map((p) => p.gross)) }].filter((p) => p.gross !== 0)
  })
}
/** When the customer had paid the invoice that a credit note lowers. */
const paidOn = (db: Db, clientId: number, entryId: number): string | null =>
  db.value<string>(
    `SELECT MAX(c.date) FROM entries n JOIN salesDocs d ON n.origin = 'invoice:' || d.id JOIN entries s ON s.clientId = n.clientId AND s.origin = 'invoice:' || d.sourceId
       JOIN opItems i ON i.entryId = s.id JOIN opMatches m ON m.debitId = i.id AND m.until IS NULL JOIN opItems c ON c.id = m.creditId AND c.type = 'payment' WHERE n.id = ? AND n.clientId = ?`,
    [entryId, clientId],
  )

/** Foreign tax that is still part of the revenue, for one account. */
export const taxInside = (sales: OssPosting[]): number => sum(sales.map((s) => (s.apart ? 0 : ossSplit(s.gross, s.rate ?? 0).tax)))
