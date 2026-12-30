import { addMonths } from '../../../core/dates.ts'
import { splitGross, sum } from '../../../core/money.ts'
import { age, type Buckets, daysToPay, overdueDays } from '../../../core/opos/aging.ts'
import { looksLikeConsumer } from '../../../core/opos/dunning.ts'
import { type VatCode, vatRules } from '../../../core/vat/codes.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { type FiscalYear, fiscalYears } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import type { Partner } from '../ledger/service.ts'
import { givenUp, taxParts } from './clearing.ts'
import { direction, settingsOf } from './engine.ts'
import { type Item, items } from './service.ts'

export type Kind = 'customer' | 'supplier'

export interface PartnerTerms {
  creditLimit: number | null
  /** § 13 BGB: decides the interest rate and the flat fee. */
  consumer: boolean
  /** Not set by hand, only guessed from name and VAT number. */
  guessed: boolean
}
export function termsOf(db: Db, partner: Pick<Partner, 'clientId' | 'account' | 'name' | 'vatId'>): PartnerTerms {
  const row = db.one<{ creditLimit: number | null; consumer: number | null }>('SELECT creditLimit, consumer FROM opPartners WHERE clientId = ? AND account = ?', [partner.clientId, partner.account])
  const guessed = row === null || row.consumer === null
  return { creditLimit: row?.creditLimit ?? null, consumer: guessed ? looksLikeConsumer(partner.name, partner.vatId) : Boolean(row.consumer), guessed }
}

export interface AccountRow {
  account: string
  partnerId: number | null
  name: string
  count: number
  open: number
  overdue: number
  /** Payments on account and credit notes not used yet, positive. */
  credit: number
  buckets: Buckets
  /** Days of the oldest overdue item. */
  oldest: number
  level: number
  creditLimit: number | null
  blocked: boolean
}

/** One line per customer or supplier with open items. */
export function overview(db: Db, clientId: number, kind: Kind, asOf: string): AccountRow[] {
  const groups = new Map<string, Item[]>()
  for (const item of items(db, clientId, { kind, asOf })) groups.set(item.account, [...(groups.get(item.account) ?? []), item])
  const limits = new Map(db.all<{ account: string; creditLimit: number | null; dunningBlocked: number }>('SELECT p.account, o.creditLimit, p.dunningBlocked FROM partners p LEFT JOIN opPartners o ON o.clientId = p.clientId AND o.account = p.account WHERE p.clientId = ? AND p.kind = ?', [clientId, kind]).map((r) => [r.account, r]))
  return [...groups].map(([account, list]) => {
    const buckets = age(list, asOf)
    const late = list.filter((i) => i.open > 0 && i.dueDate < asOf)
    return {
      account, partnerId: list[0]!.partnerId, name: list[0]!.name, count: list.length, open: sum(list.map((i) => i.open)), overdue: sum(late.map((i) => i.open)), credit: sum(list.filter((i) => i.open < 0).map((i) => Math.abs(i.open))), buckets,
      oldest: Math.max(0, ...late.map((i) => overdueDays(i.dueDate, asOf))), level: Math.max(...list.map((i) => i.dunningLevel)), creditLimit: limits.get(account)?.creditLimit ?? null, blocked: Boolean(limits.get(account)?.dunningBlocked),
    }
  })
}

export interface MatchLine {
  id: number
  date: string
  amount: number
  /** The other item. */
  entryId: number
  doc1: string | null
  text: string | null
  type: Item['type']
  posted: string
  manual: boolean
  until: string | null
  discount: number | null
}

export function accountDetail(db: Db, client: Client, account: string, asOf: string) {
  const partner = db.one<Partner>('SELECT * FROM partners WHERE clientId = ? AND account = ?', [client.id, account])
  if (!partner) throw new AppError('Diesen Debitor oder Kreditor gibt es nicht.', undefined, 404)
  const all = items(db, client.id, { account, asOf, settled: true })
  const open = all.filter((i) => i.open !== 0)
  const paid = db.all<{ invoiced: string; due: string; paid: string; amount: number }>(
    `SELECT i.docDate AS invoiced, i.dueDate AS due, m.date AS paid, m.amount FROM opMatches m JOIN opItems d ON d.id = m.debitId JOIN opItems c ON c.id = m.creditId
       JOIN opItems i ON i.id = CASE WHEN $side = 1 THEN d.id ELSE c.id END JOIN opItems p ON p.id = CASE WHEN $side = 1 THEN c.id ELSE d.id END
     WHERE d.clientId = $clientId AND d.account = $account AND i.type = 'invoice' AND p.type = 'payment' AND m.until IS NULL AND m.date > $from AND m.date <= $asOf`,
    { clientId: client.id, account, side: direction(partner.kind), from: addMonths(asOf, -12), asOf },
  )
  const letters = db.all<{ id: number; runId: number; date: string; level: number; open: number; documentId: number | null; sentAt: string | null }>(
    'SELECT l.id, l.runId, r.date, l.level, l.open, l.documentId, l.sentAt FROM opDunningLetters l JOIN opDunningRuns r ON r.id = l.runId WHERE r.clientId = ? AND l.account = ? AND r.cancelledAt IS NULL ORDER BY r.date DESC, l.id DESC',
    [client.id, account],
  )
  return {
    partner, termDays: partner.termDays ?? settingsOf(client).termDays, terms: termsOf(db, partner), items: all.map((i) => ({ ...i, tax: taxParts(db, i) as { code: VatCode; gross: number }[], recovered: i.type === 'payment' && i.open < 0 && partner.kind === 'customer' ? (givenUp(db, client, i)?.docKey ?? null) : null })),
    open: sum(open.map((i) => i.open)), overdue: sum(open.filter((i) => i.open > 0 && i.dueDate < asOf).map((i) => i.open)), buckets: age(open, asOf), pays: daysToPay(paid), letters,
  }
}

/** What settled an item, also what no longer does. */
export function itemMatches(db: Db, clientId: number, itemId: number): MatchLine[] {
  return db
    .all<Omit<MatchLine, 'manual'> & { manual: number }>(
      `SELECT m.id, m.date, m.amount, m.until, m.clearingId IS NOT NULL AS manual, o.entryId, o.type, o.date AS posted, e.doc1, e.text, e.discount
       FROM opMatches m JOIN opItems o ON o.id = CASE WHEN m.debitId = $id THEN m.creditId ELSE m.debitId END JOIN entries e ON e.id = o.entryId
       WHERE m.clientId = $clientId AND (m.debitId = $id OR m.creditId = $id) ORDER BY m.date, m.id`,
      { id: itemId, clientId },
    )
    .map((m) => ({ ...m, manual: Boolean(m.manual) }))
}

export interface Reconciliation {
  items: number
  ledger: number
  /** Accounts where both differ; amounts in the direction of the account. */
  differences: { account: string; name: string; items: number; ledger: number }[]
  /** The balance of the year before was not carried forward for so many accounts. */
  notCarried: number
  year: string
}

/** Sum of the items against the accounts of the ledger on a day. */
export function reconcile(db: Db, client: Client, kind: Kind, asOf: string): Reconciliation {
  const years = fiscalYears(db, client.id).filter((y) => y.start <= asOf)
  const year: FiscalYear | undefined = years[0]
  const sign = direction(kind)
  const rows = db.all<{ account: string; name: string; fiscalYearId: number; balance: number; carried: number }>(
    `SELECT p.account, a.name, p.fiscalYearId, SUM(p.debit - p.credit) AS balance, MAX(p.phase = 'open') AS carried FROM postings p JOIN partners a ON a.clientId = p.clientId AND a.account = p.account
     WHERE p.clientId = ? AND a.kind = ? AND p.date <= ? AND p.book IN ('all','hgb') GROUP BY p.account, p.fiscalYearId`,
    [client.id, kind, asOf],
  )
  const byAccount = new Map<string, { name: string; years: Map<number, { balance: number; carried: number }> }>()
  for (const r of rows) {
    const entry = byAccount.get(r.account) ?? { name: r.name, years: new Map() }
    entry.years.set(r.fiscalYearId, r)
    byAccount.set(r.account, entry)
  }
  const own = new Map<string, number>()
  for (const i of items(db, client.id, { kind, asOf })) own.set(i.account, (own.get(i.account) ?? 0) + i.open)
  const result: Reconciliation = { items: sum(own.values()), ledger: 0, differences: [], notCarried: 0, year: year?.name ?? '' }
  for (const [account, { name, years: sums }] of byAccount) {
    let ledger = 0
    for (const y of years) {
      const part = sums.get(y.id)
      ledger += part?.balance ?? 0
      if (part?.carried) break
      const before = years[years.indexOf(y) + 1]
      if (y === year && before && balanceUntil(sums, years.slice(1)) !== 0) result.notCarried++
    }
    ledger *= sign
    result.ledger += ledger
    if (ledger !== (own.get(account) ?? 0)) result.differences.push({ account, name, items: own.get(account) ?? 0, ledger })
  }
  return result
}

/** Balance at the end of the newest of these years, going back to the last opening balance. */
function balanceUntil(sums: Map<number, { balance: number; carried: number }>, years: FiscalYear[]): number {
  let total = 0
  for (const y of years) {
    const part = sums.get(y.id)
    total += part?.balance ?? 0
    if (part?.carried) break
  }
  return total
}

/** Ist-Versteuerung: what the accounts "Umsatzsteuer nicht fällig" hold against the tax in open items. */
export function pendingTax(db: Db, client: Client, asOf: string): { ledger: number; items: number } | null {
  if (client.vatMethod !== 'ist') return null
  const chart = getChart(db, client)
  const accounts = [...new Set(Object.values(vatRules).flatMap((r) => (r.taxPending ? [chart.std(r.taxPending[client.chart])] : [])))]
  const first = fiscalYears(db, client.id).at(-1)
  const base = [client.id, asOf]
  const ledger = db.value<number>(`SELECT COALESCE(SUM(credit - debit), 0) FROM postings WHERE clientId = ? AND date <= ? AND book IN ('all','hgb') AND account IN (${accounts.map(() => '?').join(',')}) AND (phase <> 'open' OR fiscalYearId = ?)`, [...base, ...accounts, first?.id])!
  const booked = db.value<number>("SELECT COALESCE(SUM(p.credit - p.debit), 0) FROM postings p WHERE p.clientId = ? AND p.date <= ? AND p.vatRole = 'pending' AND EXISTS (SELECT 1 FROM opItems i WHERE i.entryId = p.entryId AND i.state = 'live')", base)!
  const brought = db.all<{ amount: number; vatCode: VatCode }>("SELECT amount, vatCode FROM opItems WHERE clientId = ? AND date <= ? AND state = 'live' AND vatCode IS NOT NULL", base)
  const moved = db.value<number>('SELECT COALESCE(SUM(v.tax), 0) FROM opVat v JOIN opMatches m ON m.id = v.matchId LEFT JOIN entries e ON e.id = v.entryId WHERE m.clientId = ? AND COALESCE(e.date, m.date) <= ?', base)!
  return { ledger, items: booked + sum(brought.map((i) => splitGross(i.amount, vatRules[i.vatCode].rate).tax)) - moved }
}
