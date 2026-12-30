import { addDays, addMonths } from '../../../core/dates.ts'
import { type Cents, sum } from '../../../core/money.ts'
import hgb from '../../../data/hgb.json' with { type: 'json' }
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { type FiscalYear, fiscalYear } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { type OpenPosting, openOpenings, openPostings } from './open.ts'
import { trackOptions } from './register.ts'
import { loadAssets } from './store.ts'
import type { AssetBook } from './types.ts'
import { accountAt, flowBetween, type Track, trackOf } from './valuation.ts'

/** Amounts of a line in the schedule of fixed assets (§ 284 Abs. 3 HGB). Cost and depreciation are positive, disposals too. */
export interface ScheduleAmounts {
  costOpening: Cents
  costAdditions: Cents
  costDisposals: Cents
  /** In plus, out minus; zero over all accounts. */
  costTransfers: Cents
  costClosing: Cents
  depreciationOpening: Cents
  /** Depreciation of the year: planned, special and unplanned. */
  depreciationYear: Cents
  /** Parts of depreciationYear. */
  special: Cents
  writeDown: Cents
  writeUps: Cents
  depreciationDisposals: Cents
  depreciationTransfers: Cents
  depreciationClosing: Cents
  bookValue: Cents
  previousBookValue: Cents
}
export interface ScheduleRow extends ScheduleAmounts {
  /** Position in the balance sheet, e.g. "aktiva.A.II.2". */
  position: string
  positionName: string
  account: string
  name: string
  assets: number
  /** Part of the amounts that the ledger holds on the account without a card in the register. */
  unregistered: ScheduleAmounts | null
}

export const noAmounts = (): ScheduleAmounts => ({
  costOpening: 0, costAdditions: 0, costDisposals: 0, costTransfers: 0, costClosing: 0, depreciationOpening: 0, depreciationYear: 0, special: 0, writeDown: 0, writeUps: 0,
  depreciationDisposals: 0, depreciationTransfers: 0, depreciationClosing: 0, bookValue: 0, previousBookValue: 0,
})
const amountKeys = Object.keys(noAmounts()) as (keyof ScheduleAmounts)[]
export const addAmounts = (into: ScheduleAmounts, more: ScheduleAmounts): ScheduleAmounts => {
  for (const key of amountKeys) into[key] += more[key]
  return into
}
const close = (r: ScheduleAmounts): ScheduleAmounts => {
  r.costClosing = r.costOpening + r.costAdditions + r.costTransfers - r.costDisposals
  r.depreciationClosing = r.depreciationOpening + r.depreciationYear - r.writeUps + r.depreciationTransfers - r.depreciationDisposals
  r.bookValue = r.costClosing - r.depreciationClosing
  r.previousBookValue = r.costOpening - r.depreciationOpening
  return r
}

/** What one asset adds to each account in a period. */
export function movementsOf(t: Track, from: string, to: string): Map<string, ScheduleAmounts> {
  const rows = new Map<string, ScheduleAmounts>()
  if ((t.gone && t.gone < from) || (t.asset.takeoverDate && t.asset.takeoverDate > to)) return rows
  const row = (account: string) => rows.get(account) ?? rows.set(account, noAmounts()).get(account)!
  const left = t.gone !== null && t.gone <= to
  const end = left ? t.gone! : to
  const opened = t.moves.filter((m) => m.date < from)
  const added = t.moves.filter((m) => m.date >= from && m.date <= end)
  if (!opened.length && !added.length) return rows
  const before = flowBetween(t, '0000-01', addMonths(from, -1))
  const written = before.plan + before.special + before.down - before.up
  if (opened.length) {
    const first = row(accountAt(t.asset, from, false))
    first.costOpening = sum(opened.map((m) => m.amount))
    first.depreciationOpening = written
  }
  for (const m of added) row(accountAt(t.asset, m.date, false)).costAdditions += m.amount
  for (const e of t.asset.events) {
    if ((e.type !== 'transfer' && e.type !== 'complete') || e.date < from || e.date > end || !e.data.from || e.data.from === e.data.to) continue
    const cost = sum(t.moves.filter((m) => m.date <= e.date).map((m) => m.amount))
    row(e.data.from).costTransfers -= cost
    row(e.data.to!).costTransfers += cost
    row(e.data.from).depreciationTransfers -= written
    row(e.data.to!).depreciationTransfers += written
  }
  const flow = flowBetween(t, from, end)
  const last = row(accountAt(t.asset, end, true))
  last.depreciationYear += flow.plan + flow.special + flow.down
  last.special += flow.special
  last.writeDown += flow.down
  last.writeUps += flow.up
  if (left) {
    last.costDisposals += sum([...opened, ...added].map((m) => m.amount))
    last.depreciationDisposals += written + flow.plan + flow.special + flow.down - flow.up
  }
  for (const r of rows.values()) close(r)
  return rows
}

const labels = new Map<string, string>()
const walk = (nodes: { id: string; label: string; children?: unknown }[]) => {
  for (const n of nodes) {
    labels.set(n.id, n.label)
    if (n.children) walk(n.children as typeof nodes)
  }
}
walk(hgb.aktiva as never)
export const positionName = (id: string): string => labels.get(id) ?? 'Übriges Anlagevermögen'
export const positionOf = (chart: Chart, account: string): string => chart.get(account)?.hgb ?? 'aktiva.A'

export function loadTracks(db: Db, clientId: number, book: AssetBook): Track[] {
  const options = trackOptions(db, getClient(db, clientId))
  return loadAssets(db, clientId).map((a) => trackOf(a, book, options))
}

/** What the ledger holds on asset accounts and no card explains: purchases, credit notes, transfers and depreciation by hand, opening balances. */
function unregistered(db: Db, client: Client, fy: FiscalYear, book: 'hgb' | 'tax', day: string): Map<string, ScheduleAmounts> {
  const rows = new Map<string, ScheduleAmounts>()
  const row = (account: string) => rows.get(account) ?? rows.set(account, noAmounts()).get(account)!
  for (const o of openOpenings(db, client)) if (o.amount > 0) row(o.account).costOpening += o.amount
  const key = (p: OpenPosting) => `${p.entryId}:${p.account}`
  const old = new Map(openPostings(db, client, addDays(fy.start, -1), ['all', book]).map((p) => [key(p), p]))
  for (const p of old.values()) row(p.account)[p.kind === 'depreciation' ? 'depreciationOpening' : 'costOpening'] += p.kind === 'depreciation' ? -p.amount : p.amount
  for (const p of openPostings(db, client, day, ['all', book])) {
    if (old.delete(key(p))) continue
    const r = row(p.account)
    if (p.kind === 'transfer') r.costTransfers += p.amount
    else if (p.kind === 'depreciation') r.depreciationYear -= p.amount
    else if (p.amount > 0) r.costAdditions += p.amount
    else r.costDisposals -= p.amount
  }
  // Older ones that are gone by now were reversed in the year
  for (const p of old.values()) row(p.account)[p.kind === 'depreciation' ? 'writeUps' : 'costDisposals'] += Math.abs(p.amount)
  for (const r of rows.values()) close(r)
  return rows
}

/** Schedule of fixed assets by position and account. Amounts without a card are part of it, so that the total agrees with the balance sheet. */
export function assetSchedule(db: Db, clientId: number, fiscalYearId: number, book: AssetBook = 'hgb', to?: string): ScheduleRow[] {
  const client = getClient(db, clientId)
  const fy = fiscalYear(db, clientId, fiscalYearId)
  const chart = getChart(db, client)
  const day = to && to < fy.end ? to : fy.end
  const rows = new Map<string, ScheduleRow>()
  const row = (account: string) => {
    const position = positionOf(chart, account)
    return rows.get(account) ?? rows.set(account, { ...noAmounts(), position, positionName: positionName(position), account, name: chart.get(account)?.name ?? '', assets: 0, unregistered: null }).get(account)!
  }
  for (const t of loadTracks(db, clientId, book))
    for (const [account, amounts] of movementsOf(t, fy.start, day)) {
      const r = row(account)
      addAmounts(r, amounts)
      r.assets++
    }
  if (book === 'hgb' || book === 'tax')
    for (const [account, amounts] of unregistered(db, client, fy, book, day)) {
      const r = row(account)
      addAmounts(r, amounts)
      r.unregistered = amounts
    }
  return [...rows.values()].sort((a, b) => a.position.localeCompare(b.position) || a.account.localeCompare(b.account))
}

