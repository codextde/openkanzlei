import { ownAccount, type Role, usualSphere } from '../../../../core/industry/nonprofit/accounts.ts'
import { noAmounts, type RuleSource, type Sphere, type SphereAmounts, type SphereShares, sphereIds, splitBySphere, type Target, targetOf } from '../../../../core/industry/nonprofit/spheres.ts'
import { type Cents, round, sum } from '../../../../core/money.ts'
import { type Db, json } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import { readRows } from '../../../rows.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { cashEntries } from '../../reports/cashBasis.ts'

export interface SphereLine {
  entryId: number
  date: string
  account: string
  name: string
  income: boolean
  role: Role | null
  /** Income positive, costs negative, without VAT. */
  amount: Cents
  /** Income with the VAT of the entry. */
  gross: Cents
  target: Target | null
  source: RuleSource | null
  text: string | null
  doc1: string | null
  cost1: string | null
  /** Percent of the VAT on it; null without VAT. */
  vatCode: string | null
}
export interface SphereBooks {
  lines: SphereLine[]
  income: SphereAmounts
  costs: SphereAmounts
  result: SphereAmounts
  gross: SphereAmounts
  open: { income: Cents; costs: Cents; count: number }
}
interface Row {
  entryId: number
  date: string
  account: string
  amount: number
  vatRole: string | null
  vatCode: string | null
  cost1: string | null
  text: string | null
  doc1: string | null
}

export const keysOf = (db: Db, clientId: number): Map<number, SphereShares> => new Map(readRows('Verteilschlüssel', db.all<{ id: number; shares: string }>('SELECT id, shares FROM npKeys WHERE clientId = ?', [clientId]), (k) => [k.id, json<SphereShares>(k.shares, {})]))
const targets = (db: Db, sql: string, clientId: number) => new Map(db.all<{ id: string | number; target: Target }>(sql, [clientId]).map((r) => [r.id, r.target]))

/** Every income and cost of a year with its sphere. Bodies with an EÜR count what was paid. */
export function sphereBooks(db: Db, c: Client, fy: FiscalYear): SphereBooks {
  const chart = getChart(db, c)
  const cash = c.profitMethod === 'euer'
  const shares = new Map<number, number>()
  if (cash) for (const e of cashEntries(db, c.id, fy)) shares.set(e.entryId, (shares.get(e.entryId) ?? 0) + e.share)
  const select = 'SELECT p.entryId, e.date, p.account, p.credit - p.debit AS amount, p.vatRole, p.vatCode, coalesce(p.cost1, e.cost1) AS cost1, e.text, e.doc1 FROM postings p JOIN entries e ON e.id = p.entryId'
  const rows = cash
    ? db.all<Row>(`${select} WHERE p.clientId = ? AND p.book IN ('all', 'tax') AND p.entryId IN (SELECT value FROM json_each(?)) ORDER BY e.date, p.id`, [c.id, JSON.stringify([...shares.keys()])])
    : db.all<Row>(`${select} WHERE p.clientId = ? AND p.fiscalYearId = ? AND p.phase <> 'open' AND p.book IN ('all', 'hgb') ORDER BY e.date, p.id`, [c.id, fy.id])
  const byEntry = targets(db, 'SELECT entryId AS id, target FROM npEntries WHERE clientId = ?', c.id)
  const byCenter = targets(db, 'SELECT nr AS id, target FROM npCenters WHERE clientId = ?', c.id)
  const byAccount = targets(db, 'SELECT account AS id, target FROM npAccounts WHERE clientId = ?', c.id)
  // A cost centre given later in the evaluation counts like the one of the entry, as long as there is only one.
  const later = new Map(db.all<{ entryId: number; cost1: string }>('SELECT entryId, min(cost1) AS cost1 FROM costAssignments WHERE clientId = ? AND cost1 IS NOT NULL GROUP BY entryId HAVING count(*) = 1', [c.id]).map((r) => [r.entryId, r.cost1]))
  const keys = keysOf(db, c.id)

  const vat = new Map<number, number>()
  const turnover = new Map<number, number>()
  const profitRows: (Row & { income: boolean })[] = []
  for (const row of rows) {
    const account = chart.get(row.account)
    if (row.vatRole === 'out' || row.vatRole === 'pending') vat.set(row.entryId, (vat.get(row.entryId) ?? 0) + row.amount)
    if (!account?.hgb?.startsWith('guv.') || account.hgb.startsWith('guv.verwendung')) continue
    const income = account.kind === 'revenue'
    if (income) turnover.set(row.entryId, (turnover.get(row.entryId) ?? 0) + row.amount)
    profitRows.push({ ...row, income })
  }
  const books: SphereBooks = { lines: [], income: noAmounts(), costs: noAmounts(), result: noAmounts(), gross: noAmounts(), open: { income: 0, costs: 0, count: 0 } }
  const add = (to: SphereAmounts, parts: SphereAmounts) => {
    for (const s of sphereIds) to[s] += parts[s]
  }
  for (const row of profitRows) {
    const share = cash ? shares.get(row.entryId)! : 1
    const amount = round(row.amount * share)
    if (amount === 0) continue
    const total = turnover.get(row.entryId) ?? 0
    const gross = row.income ? round((row.amount + (total ? ((vat.get(row.entryId) ?? 0) * row.amount) / total : 0)) * share) : 0
    const cost1 = later.get(row.entryId) ?? row.cost1
    const rule = targetOf({ entry: byEntry.get(row.entryId), center: cost1 ? byCenter.get(cost1) : null, account: byAccount.get(row.account), usual: usualSphere(c.chart, row.account) })
    books.lines.push({ entryId: row.entryId, date: row.date, account: row.account, name: chart.get(row.account)!.name, income: row.income, role: ownAccount(c.chart, row.account)?.role ?? null, amount, gross, target: rule?.target ?? null, source: rule?.source ?? null, text: row.text, doc1: row.doc1, cost1, vatCode: row.vatCode })
    if (!rule) {
      books.open.count++
      if (row.income) books.open.income += amount
      else books.open.costs -= amount
      continue
    }
    const parts = splitBySphere(amount, rule.target, keys)
    if (row.income) {
      add(books.income, parts)
      add(books.gross, splitBySphere(gross, rule.target, keys))
    } else for (const s of sphereIds) books.costs[s] -= parts[s]
    add(books.result, parts)
  }
  return books
}

/** Lines of a role in one sphere, split like the rest. */
export const ofRole = (b: SphereBooks, roles: Role[], keys: Map<number, SphereShares>, sphere: Sphere | null, value: 'amount' | 'gross' = 'amount'): Cents =>
  sum(b.lines.filter((l) => l.role && roles.includes(l.role) && l.target).map((l) => (sphere ? splitBySphere(l[value], l.target!, keys)[sphere] : l[value])))
