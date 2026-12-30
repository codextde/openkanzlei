import type { Book } from '../../../core/ledger/types.ts'
import type { Cents } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { fiscalYears } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { underConstruction } from './accounts.ts'
import { loadAssets } from './store.ts'
import { mainBook } from './types.ts'
import { accountAt } from './valuation.ts'

export interface OpenPosting {
  entryId: number
  account: string
  accountName: string
  date: string
  text: string | null
  document: string | null
  documentId: number | null
  /** What of the posting has no asset yet; minus on the credit side. */
  amount: Cents
  /** addition: a purchase. depreciation: written off by hand. transfer: between two asset accounts. minus: credit note or disposal. opening: opening balance without assets. */
  kind: 'addition' | 'depreciation' | 'transfer' | 'minus' | 'opening'
  partner: string | null
  cost1: string | null
  construction: boolean
}

const assetAccounts = (chart: Chart) => new Set(chart.all().filter((a) => a.asset).map((a) => a.nr))

/** Postings on asset accounts that the register does not know, as they stood on a day. */
export function openPostings(db: Db, client: Client, until = '9999-12-31', books: Book[] = ['all', 'hgb', 'tax']): OpenPosting[] {
  const chart = getChart(db, client)
  const assets = assetAccounts(chart)
  const rows = db.all<{ entryId: number; account: string; amount: number; date: string; text: string | null; doc1: string | null; documentId: number | null; a: string; b: string; cost1: string | null; taken: number; written: number }>(
    `SELECT p.entryId, p.account, SUM(p.debit - p.credit) AS amount, e.date, e.text, e.doc1, e.documentId, e.account AS a, e.contra AS b, e.cost1,
       COALESCE((SELECT SUM(amount) FROM assetSources s WHERE s.clientId = p.clientId AND s.entryId = p.entryId AND s.account = p.account), 0) AS taken,
       COALESCE((SELECT SUM(amount) FROM assetBookings k WHERE k.clientId = p.clientId AND k.entryId = p.entryId), 0) AS written
     FROM postings p JOIN entries e ON e.id = p.entryId
     WHERE p.clientId = $client AND p.phase <> 'open' AND p.date <= $until AND p.book IN (SELECT value FROM json_each($books)) AND p.account IN (SELECT value FROM json_each($accounts)) AND (e.origin IS NULL OR e.origin NOT LIKE 'asset:%')
       AND e.reversalOf IS NULL AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id AND r.date <= $until)
     GROUP BY p.entryId, p.account ORDER BY e.date, p.entryId`, { client: client.id, until, books: JSON.stringify(books), accounts: JSON.stringify([...assets]) })
  return rows.filter((r) => assets.has(r.account)).flatMap((r): OpenPosting[] => {
    const amount = r.amount - r.taken + r.written
    if (amount === 0) return []
    const other = chart.get(r.a === r.account ? r.b : r.a)
    const kind = other && assets.has(other.nr) ? 'transfer' : amount > 0 ? 'addition' : other?.hgb === 'guv.7a' || other?.hgb === 'guv.12' ? 'depreciation' : 'minus'
    return [{
      entryId: r.entryId, account: r.account, accountName: chart.get(r.account)!.name, date: r.date, text: r.text, document: r.doc1, documentId: r.documentId, amount, kind,
      partner: other?.partnerId ? other.name : null, cost1: r.cost1, construction: underConstruction(chart, r.account),
    }]
  })
}

/** Opening balances of the first year that no asset with taken-over value explains. */
export function openOpenings(db: Db, client: Client): { account: string; accountName: string; amount: Cents; date: string }[] {
  const chart = getChart(db, client)
  const first = fiscalYears(db, client.id).at(-1)
  if (!first) return []
  const assets = loadAssets(db, client.id).filter((a) => a.takeoverDate === first.start)
  const rows = db.all<{ account: string; amount: number }>("SELECT account, SUM(debit - credit) AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase = 'open' AND book <> 'calc' AND book <> 'tax' GROUP BY account", [client.id, first.id])
  const balance = new Map(rows.filter((r) => chart.get(r.account)?.asset).map((r) => [r.account, r.amount]))
  for (const a of assets.filter((x) => !x.parentId)) {
    const account = accountAt(a, first.start, false)
    balance.set(account, (balance.get(account) ?? 0) - (a.plans[mainBook(client)]?.takeover?.value ?? 0))
  }
  return [...balance].filter(([, amount]) => amount !== 0).map(([account, amount]) => ({ account, accountName: chart.get(account)?.name ?? '', amount, date: first.start }))
}
