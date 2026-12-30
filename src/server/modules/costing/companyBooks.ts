import { add, leafOf, type Mutual, type PositionInfo, type Positions } from '../../../core/costing/consolidation.ts'
import type { FlowDetails } from '../../../core/costing/groupFlow.ts'
import type { Holding } from '../../../core/costing/stakeYear.ts'
import { addDays, addMonths } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { type FiscalYear, fiscalYearAt } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { cashflow, hgbStatement, type StatementNode } from '../reports/service.ts'
import type { Company } from './consolidation.ts'
import { positionOf, yearBalances } from './positions.ts'
import type { Story } from './stakes.ts'

/** An account that stands for another company of the group. */
export interface Link {
  clientId: number
  account: string
  otherId: number
}
export interface CompanyBooks {
  /** First day of the year the figures belong to. */
  start: string
  positions: Positions
  unassigned: number
  /** Bank accounts in the red, debit minus credit: they belong to the cash fund (DRS 21 Tz. 34). */
  overdraft: number
  /** Rows that are only a note ("davon"), also part of the positions. */
  parts: Positions
}

/** Own positions of a statement as debit minus credit; the result is left in the profit and loss rows. */
export function trialBalance(db: Db, client: Client, fy: FiscalYear, to: string): CompanyBooks {
  const s = hgbStatement(db, client.id, fy, { to, size: 'gross' })
  const chart = getChart(db, client)
  const books: CompanyBooks = { start: fy.start, positions: {}, unassigned: sum(s.unassigned.map((a) => a.amount)), overdraft: 0, parts: {} }
  const read = (node: StatementNode, part: PositionInfo['part']) => {
    const factor = part === 'aktiva' ? 1 : part === 'passiva' ? -1 : -node.sign
    const own = factor * sum(node.accounts.map((a) => a.amount))
    // The use of the result is a movement inside the equity, not income or expense.
    if (own) add(books.positions, node.id.startsWith('guv.verwendung') ? 'passiva.A.IV' : leafOf(node.id), own)
    if (own && leafOf(node.id) !== node.id) add(books.parts, node.id, own)
    if (node.id.startsWith('passiva.C.2')) books.overdraft += factor * sum(node.accounts.filter((a) => chart.get(a.nr)?.bank).map((a) => a.amount))
    node.children.forEach((child) => read(child, part))
  }
  s.aktiva.forEach((n) => read(n, 'aktiva'))
  s.passiva.forEach((n) => read(n, 'passiva'))
  s.guv.forEach((n) => read(n, 'guv'))
  return books
}

/** What a year started with, for the time before the first year kept here. */
function openingBalance(db: Db, client: Client, fy: FiscalYear): CompanyBooks | null {
  const chart = getChart(db, client)
  const { accounts, carried } = yearBalances(db, client, fy, 'opening')
  const books: CompanyBooks = { start: addMonths(fy.start, -12), positions: {}, unassigned: 0, overdraft: 0, parts: {} }
  for (const [nr, balance] of accounts) {
    const account = chart.get(nr)
    const id = account && account.kind !== 'carry' ? positionOf(account, balance, client) : null
    if (id) add(books.positions, id, balance)
    if (account?.bank && id?.startsWith('passiva.C.2')) books.overdraft += balance
  }
  add(books.positions, 'passiva.A.IV', carried)
  return Object.keys(books.positions).length ? books : null
}

/** Books of a company on a day; the day before its first year shows the opening balance sheet. */
export function booksAt(db: Db, client: Client, day: string): (CompanyBooks & { fy: FiscalYear | null }) | null {
  const fy = fiscalYearAt(db, client.id, day)
  if (fy) return { ...trialBalance(db, client, fy, day), fy }
  const next = fiscalYearAt(db, client.id, addDays(day, 1))
  const opening = next && openingBalance(db, client, next)
  return opening ? { ...opening, fy: null } : null
}

/** Last year's or bought profit is equity. */
export function rolled(p: Positions): Positions {
  const result: Positions = {}
  for (const [id, amount] of Object.entries(p)) add(result, id.startsWith('guv.') ? 'passiva.A.IV' : id, amount)
  return result
}

/** Claims and debts between the companies in an opening balance sheet. */
export function openingMutual(db: Db, client: Client, day: string, links: Link[]): Mutual[] {
  const next = fiscalYearAt(db, client.id, addDays(day, 1))
  if (!next) return []
  const chart = getChart(db, client)
  const { accounts } = yearBalances(db, client, next, 'opening')
  return links.filter((l) => l.clientId === client.id).flatMap((l): Mutual[] => {
    const balance = accounts.get(l.account)
    const account = chart.get(l.account)
    const id = account && balance ? positionOf(account, balance, client) : null
    return id ? [{ owner: client.id, other: l.otherId, group: 'debts', positions: { [id]: balance! } }] : []
  })
}

/** What a company shows towards the others: balances of linked accounts, and the income and expense of entries on them. */
export function mutualOf(db: Db, client: Client, fy: FiscalYear, to: string, links: Link[], from: string): Mutual[] {
  const chart = getChart(db, client)
  const result = new Map<string, Mutual>()
  const slot = (other: number, group: Mutual['group']) => {
    const key = `${other}:${group}`
    if (!result.has(key)) result.set(key, { owner: client.id, other, group, positions: {} })
    return result.get(key)!.positions
  }
  for (const other of new Set(links.filter((l) => l.clientId === client.id).map((l) => l.otherId))) {
    const accounts = JSON.stringify(links.filter((l) => l.clientId === client.id && l.otherId === other).map((l) => l.account))
    // Without booked opening balances the balance runs on from the first year kept here.
    const opened = db.value("SELECT 1 FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase = 'open' LIMIT 1", [client.id, fy.id]) !== null
    for (const r of db.all<{ account: string; balance: number }>(
      `SELECT account, SUM(debit - credit) AS balance FROM postings WHERE clientId = $clientId AND book IN ('all','hgb') AND date <= $to AND account IN (SELECT value FROM json_each($accounts))
         AND (fiscalYearId = $fy OR ($opened = 0 AND date < $start AND (phase <> 'open' OR fiscalYearId = (SELECT MIN(fiscalYearId) FROM postings WHERE clientId = $clientId)))) GROUP BY account`,
      { clientId: client.id, fy: fy.id, to, accounts, opened: Number(opened), start: fy.start },
    )) {
      const account = chart.get(r.account)
      const id = account && r.balance ? positionOf(account, r.balance, client) : null
      if (id && !id.startsWith('guv')) add(slot(other, 'debts'), id, r.balance)
    }
    for (const r of db.all<{ account: string; amount: number }>(
      `SELECT p.account, SUM(p.debit - p.credit) AS amount FROM postings p WHERE p.clientId = $clientId AND p.fiscalYearId = $fy AND p.phase <> 'open' AND p.book IN ('all','hgb') AND p.date BETWEEN $from AND $to
         AND (p.account IN (SELECT value FROM json_each($accounts)) OR p.entryId IN (SELECT id FROM entries WHERE clientId = $clientId AND fiscalYearId = $fy AND (account IN (SELECT value FROM json_each($accounts)) OR contra IN (SELECT value FROM json_each($accounts)))))
       GROUP BY p.account`,
      { clientId: client.id, fy: fy.id, from, to, accounts },
    )) {
      const hgb = chart.get(r.account)?.hgb
      if (!hgb?.startsWith('guv.') || !r.amount) continue
      const id = leafOf(hgb)
      add(slot(other, /^guv\.(9|1[0-3])/.test(id) ? 'financial' : 'operating'), id, r.amount)
    }
  }
  return [...result.values()]
}

/** Paid out of earlier profits in a period: what left the reserves and the profit carried forward. Moves between them cancel out. */
export function distributedOf(db: Db, client: Client, fy: FiscalYear, from: string, to: string): number {
  const chart = getChart(db, client)
  return Math.max(0, sum(db.all<{ account: string; amount: number }>("SELECT account, SUM(debit - credit) AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase <> 'open' AND book IN ('all','hgb') AND date BETWEEN ? AND ? GROUP BY account", [client.id, fy.id, from, to])
    .filter((r) => /^(passiva\.A\.(III|IV|RL)|guv\.verwendung)/.test(chart.get(r.account)?.hgb ?? '')).map((r) => r.amount)))
}

/** How the books of a company are read. A group whose parent keeps its books by other rules brings its own reader. */
export interface Reader {
  at: typeof booksAt
  upTo: typeof trialBalance
  mutual: typeof mutualOf
  openingMutual: typeof openingMutual
  distributed: typeof distributedOf
  details: typeof addDetails
  /** Entries for companies held through others that are not wholly owned; takes the part of the result out of the holder's minority. */
  tiers: (stories: Story[], companies: Company[], holdings: Map<number, Holding>) => Positions
}
export const noDetails = (): FlowDetails => ({ written: { intangible: 0, tangible: 0, financial: 0 }, disposed: { intangible: 0, tangible: 0, financial: 0 }, disposalGain: 0, loansTaken: 0, otherLoans: 0, unwinding: { expense: 0, income: 0 }, associates: { change: 0, received: 0 } })
/** Adds the details of one company in a period. `factor` takes the days before the purchase off again or translates. */
export function addDetails(d: FlowDetails, db: Db, client: Client, fy: FiscalYear, to: string, skip: Set<string>, factor: number): void {
  const chart = getChart(db, client)
  const { rows } = cashflow(db, client.id, fy, { to })
  const position = (nr: string) => chart.get(nr)?.hgb ?? ''
  const of = (id: string, test: (position: string, nr: string) => boolean = () => true) => Math.round(factor * sum((rows.find((r) => r.id === id)?.accounts ?? []).filter((a) => test(position(a.nr), a.nr)).map((a) => a.amount)))
  for (const [name, prefix] of [['intangible', 'aktiva.A.I.'], ['tangible', 'aktiva.A.II.'], ['financial', 'aktiva.A.III.']] as const) {
    d.written[name] += of('depreciation', (p) => p.startsWith(prefix))
    d.disposed[name] += of('disposals', (p) => p.startsWith(prefix))
  }
  d.disposalGain -= of('disposalGain')
  d.loansTaken += of('loansTaken', (_, nr) => !skip.has(nr))
  const other = (p: string, nr: string) => p.startsWith('passiva.C.8') && !skip.has(nr)
  d.otherLoans += of('loansTaken', other) + of('loansRepaid', other)
  d.unwinding.expense -= of('interestPaid', (p) => p === 'guv.13.az')
  d.unwinding.income += of('interestReceived', (p) => p === 'guv.11.az')
}
export const hgbReader: Reader = { at: booksAt, upTo: trialBalance, mutual: mutualOf, openingMutual, distributed: distributedOf, details: addDetails, tiers: () => ({}) }
