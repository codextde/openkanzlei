import { flatAccounts } from '../../../core/industry/farming/accounts.ts'
import { type FlatGroup, flatRate } from '../../../core/industry/farming/vat.ts'
import { type Account, standardNr } from '../../../core/ledger/types.ts'
import { type Cents, round, splitGross, sum } from '../../../core/money.ts'
import type { VatCode } from '../../../core/vat/codes.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { hasPack, packAccount } from '../industry/store.ts'
import { getChart } from '../ledger/chart.ts'

/**
 * Taxable in Germany, whether tax is due or not (§ 19 Abs. 2 Satz 1, § 1 Abs. 1 Nr. 1 UStG).
 * Not here: SF, exempt after § 4 Nr. 8 to 29; EUS, NSTB, OSS, taxable abroad; DREI, the first buyer's supply in a triangle is taxable where the transport ends.
 */
const counted = /^(UST|EUL|DRITT$|RC13BAUS$|KU$|LUF$)/
const numbers = {
  skr03: {
    // Exempt after § 4 Nr. 8 a to h, 9 a or 10 and more than an ancillary sale (§ 19 Abs. 2 Satz 1 Nr. 2 UStG).
    main: ['8160', '8165'],
    // The part of a margin sale that bears no tax (§§ 25, 25a UStG) carries no code.
    margin: '8193',
    // Services for free are taxable without any input tax before (§ 3 Abs. 9a Nr. 2 UStG).
    services: ['8925', '8932'],
    flatTax: '8955',
  },
  skr04: { main: ['4160', '4165'], margin: '4138', services: ['4660', '4650'], flatTax: '4695' },
} as const
const taxable = ['ein.111', 'ein.112']
const withdrawals = ['ein.106', 'ein.108']

export interface TurnoverRule {
  /** Whether a posting belongs to the total turnover. */
  counts: (account: string, code: string | null) => boolean
  /** Exempt and left out for that reason (§ 19 Abs. 2 Satz 1 Nr. 1 and 2 UStG). */
  exempt: (account: string, code: string | null) => boolean
  /** Its worth without the flat tax of a farm, which stays in the booked price (§ 24 UStG). */
  net: (account: string, code: string | null, amount: Cents, date: string) => Cents
}
/** The one place that says what § 19 Abs. 2 UStG counts: small business, till duty and the limit of § 24 UStG go by it. */
export function turnoverRule(db: Db, client: Client): TurnoverRule {
  const chart = getChart(db, client)
  const own = numbers[client.chart]
  const small = client.vatMethod === 'none'
  const groups = new Map<string, FlatGroup>(hasPack(db, client.id, 'farming') ? flatAccounts.map((a) => [packAccount(client, a.nr), a.group]) : [])
  const isFlat = (a: Account | undefined, code: string | null) => code === 'LUF' || (code === null && a?.auto === 'LUF')
  return {
    counts(nr, code) {
      const a = chart.get(nr)
      // Fixed assets (Satz 2), also under a name of the client's own.
      if (!a || a.eur === 'ein.102' || (a.kind === 'asset' && a.hgb?.startsWith('aktiva.A'))) return false
      const like = standardNr(a)
      const rule = code ?? a.auto ?? null
      // Goods taken out are only taxable where input tax was deducted (§ 3 Abs. 1b Satz 2, Abs. 9a Nr. 1 UStG).
      if (small && withdrawals.includes(a.eur ?? '')) return (own.services as readonly string[]).includes(like)
      if (rule === 'SF') return (own.main as readonly string[]).includes(like)
      if (rule) return counted.test(rule)
      return like === own.margin || (small && a.kind === 'revenue' && taxable.includes(a.eur ?? '') && !a.name.startsWith('Sonderbetriebseinnahmen'))
    },
    exempt(nr, code) {
      const a = chart.get(nr)
      return a?.kind === 'revenue' && (code ?? a.auto) === 'SF' && !(own.main as readonly string[]).includes(standardNr(a))
    },
    net: (nr, code, amount, date) => (isFlat(chart.get(nr), code) ? splitGross(amount, flatRate(groups.get(nr) ?? 'other', date)).net : amount),
  }
}

interface Sold {
  account: string
  code: VatCode | null
  date: string | null
  amount: Cents
}
/** Total turnover of a calendar year (§ 19 Abs. 2 UStG): taxed sales as the client is taxed, when booked or when paid (§ 20 UStG), exempt ones as they are booked. */
export function totalTurnover(db: Db, client: Client, year: number): Cents {
  const rule = turnoverRule(db, client)
  const chart = getChart(db, client)
  const revenue = chart.all().filter((a) => a.kind === 'revenue')
  const flatTaxNr = numbers[client.chart].flatTax
  const params = { id: client.id, from: `${year}-01-01`, to: `${year}-12-31` }
  const lists = { ...params, sales: JSON.stringify(revenue.filter((a) => rule.counts(a.nr, null) || standardNr(a) === flatTaxNr).map((a) => a.nr)), flat: JSON.stringify(revenue.filter((a) => a.auto === 'LUF').map((a) => a.nr)) }
  const read = (amount: string, where: string) =>
    db.all<Sold>(
      `SELECT p.account, p.vatCode AS code, CASE WHEN p.vatCode = 'LUF' OR p.account IN (SELECT value FROM json_each($flat)) THEN p.date END AS date, SUM(${amount}) AS amount
       FROM postings p JOIN entries e ON e.id = p.entryId LEFT JOIN entries o ON o.id = e.reversalOf
       WHERE p.clientId = $id AND p.date BETWEEN $from AND $to AND p.phase <> 'open' AND p.book IN ('all','hgb') AND ${where}
         AND COALESCE(o.origin, e.origin, '') NOT LIKE 'oss:%' AND COALESCE(o.origin, e.origin, '') NOT LIKE 'farm:vat:%'
       GROUP BY 1, 2, 3`,
      lists,
    )
  // Without a code the account says what it is; foreign tax that leaves the revenue and the tax a farm owes on drinks are no turnover of their own.
  const rows = [
    ...read("CASE WHEN p.vatCode = 'LUF' THEN p.credit - p.debit ELSE p.vatBase END", "p.vatCode IS NOT NULL AND p.vatRole <> 'pending'").filter((r) => rule.counts(r.account, r.code)),
    ...read('p.credit - p.debit', `p.vatCode IS NULL AND p.fiscalYearId IN (SELECT id FROM fiscalYears WHERE clientId = $id AND start <= $to AND "end" >= $from) AND p.account IN (SELECT value FROM json_each($sales))`),
  ]
  const isFlatTax = (r: Sold) => standardNr(chart.get(r.account)!) === flatTaxNr
  // Some firms book the flat tax on an account of its own, next to the net price.
  const flat = rows.some((r) => r.date !== null)
  return sum(rows.filter((r) => flat || !isFlatTax(r)).map((r) => rule.net(r.account, isFlatTax(r) ? 'LUF' : r.code, r.amount, r.date ?? params.to))) - assetsPaid(db, client, params)
}

/** Exempt sales the total turnover leaves out, so that a person can say whether they are the main business. */
export function exemptSales(db: Db, client: Client, year: number): Cents {
  const rule = turnoverRule(db, client)
  const accounts = getChart(db, client).all().filter((a) => rule.exempt(a.nr, null)).map((a) => a.nr)
  return db.value<number>("SELECT COALESCE(SUM(credit - debit), 0) FROM postings WHERE clientId = ? AND date BETWEEN ? AND ? AND phase <> 'open' AND book IN ('all','hgb') AND account IN (SELECT value FROM json_each(?))", [client.id, `${year}-01-01`, `${year}-12-31`, JSON.stringify(accounts)])!
}

/** Fixed assets sold on invoice by a client taxed when paid: the base stands on the tax account, so only the invoice knows what was sold. */
function assetsPaid(db: Db, client: Client, params: { id: number; from: string; to: string }): Cents {
  const sales = getChart(db, client).all().filter((a) => a.eur === 'ein.102' && a.auto).map((a) => a.nr)
  return round(db.value<number>(
    `SELECT SUM(v.net * (SELECT 1.0 * SUM(CASE WHEN p.account IN (SELECT value FROM json_each($sales)) THEN p.credit - p.debit ELSE 0 END) / NULLIF(SUM(p.credit - p.debit), 0) FROM postings p WHERE p.vatRole = 'base' AND p.vatCode = v.code
         AND p.entryId = COALESCE((SELECT b.entryId FROM opItems b WHERE i.type = 'opening' AND b.clientId = i.clientId AND b.account = i.account AND b.docKey = i.docKey AND b.type = 'invoice' AND b.state = 'carried' ORDER BY b.id DESC LIMIT 1), i.entryId)))
     FROM opItems i JOIN opVat v ON v.itemId = i.id JOIN entries e ON e.id = v.entryId
     WHERE i.clientId = $id AND e.date BETWEEN $from AND $to`,
    { ...params, sales: JSON.stringify(sales) },
  ) ?? 0)
}
