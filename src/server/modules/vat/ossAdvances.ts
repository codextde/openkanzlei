import { ossCountry, type OssScheme, ossSchemes } from '../../../core/vat/oss.ts'
import { periodAt } from '../../../core/vat/periods.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { moneyCounts } from './ossSales.ts'

/** Money on a down payment invoice that stands in the wrong return. */
export interface OssAdvance {
  docId: number
  number: string
  day: string
  amount: number
  country: string
  name: string
  /** Final invoice that has to be cancelled first. */
  final: string | null
  /** Period of the money: `belongs` by the law, `counted` in the returns of the program; null: not yet, or in none. */
  belongs: string | null
  counted: string | null
}

/**
 * The program writes no more down payment invoices for the One-Stop-Shop. Those of before count with the final invoice, also where the money
 * decided; replaced by one invoice over the whole price they are right.
 */
export function ossAdvances(db: Db, client: Client, scheme: Exclude<OssScheme, 'nonEu'>): OssAdvance[] {
  const { code, rhythm } = ossSchemes[scheme]
  const [ist, liability] = [client.vatMethod === 'ist', client.profitMethod === 'bilanz']
  const at = (day: string | null) => (day ? periodAt(day, rhythm) : null)
  return db
    .all<{ docId: number; number: string; own: string; country: string; day: string; amount: number; final: string | null; finalDate: string | null; delivery: string | null; given: string | null }>(
      `SELECT d.id AS docId, d.number, COALESCE(d.deliveryDate, d.periodEnd, d.date) AS own, json_extract(d.buyer, '$.country') AS country, p.date AS day, m.amount,
         f.number AS final, f.date AS finalDate, COALESCE(f.deliveryDate, f.periodEnd, f.date) AS delivery, CASE WHEN t.country IS NOT NULL THEN COALESCE(t.serviceDate, t.date) END AS given
       FROM salesDocs d JOIN entries e ON e.clientId = d.clientId AND e.origin = 'invoice:' || d.id JOIN opItems i ON i.entryId = e.id JOIN opMatches m ON m.debitId = i.id AND m.until IS NULL JOIN opItems p ON p.id = m.creditId AND p.type = 'payment'
         LEFT JOIN salesDocs f ON f.orderId = d.orderId AND f.kind = 'final' AND f.status = 'final' LEFT JOIN entries t ON t.clientId = d.clientId AND t.origin = 'advance:' || d.id || ':' || p.entryId
       WHERE d.clientId = ? AND d.kind = 'advance' AND d.status = 'final' AND d.taxCase = ? ORDER BY p.date, d.id`,
      [client.id, scheme === 'import' ? 'ioss' : 'oss'],
    )
    .flatMap(({ own, finalDate, delivery, given, ...r }): OssAdvance[] => {
      const byMoney = (sold: string) => code === 'IOSS' || (ist && moneyCounts(code, sold, r.day))
      const belongs = at(byMoney(delivery ?? r.day) ? r.day : delivery)
      const counted = at(liability ? (delivery && byMoney(delivery) ? finalDate : delivery) : ist ? (byMoney(own) ? r.day : own) : (given ?? delivery))
      return belongs === counted ? [] : [{ ...r, name: ossCountry(r.country)?.name ?? r.country, belongs, counted }]
    })
}
