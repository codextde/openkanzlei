import { addMonths, endOfMonth, formatMonth } from '../../../core/dates.ts'
import type { Book, EntryInput } from '../../../core/ledger/types.ts'
import { allocate, type Cents, sum } from '../../../core/money.ts'
import { getClient, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { type FiscalYear, fiscalYear } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { deleteEntry, getEntry, post } from '../ledger/service.ts'
import { type DueKind, expenseAccount, standardAccount } from './accounts.ts'
import { grantsDue } from './grants.ts'
import { leasesDue } from './leases.ts'
import { disagioDue } from './loans.ts'
import { trackOptions } from './register.ts'
import { loadAssets } from './store.ts'
import { type Asset, type AssetBook, mainBook } from './types.ts'
import { accountAt, costCenterAt, flowBetween, methodOf, planOf, trackOf, type TrackOptions } from './valuation.ts'

export type DueSource = 'asset' | 'grant' | 'lease' | 'loan'
/** An amount that belongs to the year and is not booked yet. Negative: too much was booked. */
export interface DueItem {
  source: DueSource
  refId: number
  number: string
  name: string
  kind: DueKind
  /** Book of the entry: "all" for the common amount, "tax" for the difference to it, "calc" for cost accounting. */
  book: Exclude<Book, 'hgb'>
  debit: string
  credit: string
  cost1: string | null
  cost2: string | null
  amount: Cents
}
export interface DueOptions {
  /** Last day that counts, normally the end of a month. */
  to?: string
}

type Booked = Map<string, Cents>
export const bookedKey = (source: DueSource, refId: number, kind: string, book: string) => `${source}:${refId}:${kind}:${book}`

/** What was booked in the year and not reversed. */
export function bookedAmounts(db: Db, clientId: number, fiscalYearId: number): Booked {
  const rows = db.all<{ source: DueSource; refId: number; kind: string; book: string; amount: number }>(
    `SELECT source, refId, kind, book, SUM(amount) AS amount FROM assetBookings b WHERE clientId = ? AND fiscalYearId = ?
       AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = b.entryId) GROUP BY source, refId, kind, book`, [clientId, fiscalYearId])
  return new Map(rows.map((r) => [bookedKey(r.source, r.refId, r.kind, r.book), r.amount]))
}

/** Splits an amount over the cost centres of the asset. */
function byCostCenter(asset: Asset, amount: Cents, date: string): { cost1: string | null; cost2: string | null; amount: Cents }[] {
  const place = costCenterAt(asset, date)
  if (!asset.costSplit.length) return [{ cost1: place.cost1, cost2: place.cost2, amount }]
  const parts = allocate(amount, asset.costSplit.map((s) => s.share))
  return asset.costSplit.map((s, i) => ({ cost1: s.cost1, cost2: place.cost2, amount: parts[i]! }))
}

interface DueContext {
  db: Db
  client: Client
  chart: Chart
  fy: FiscalYear
  to: string
  options: TrackOptions
  booked: Booked
}

function assetDue(c: DueContext, asset: Asset): DueItem[] {
  const main = mainBook(c.client)
  const other: AssetBook = 'tax'
  const items: DueItem[] = []
  const planned = (book: AssetBook) => {
    const t = trackOf(asset, book, c.options)
    return { ...flowBetween(t, c.fy.start, c.to), reduction: -sum(t.moves.filter((m) => m.reduction && m.date >= c.fy.start && m.date <= c.to).map((m) => m.amount)) || 0 }
  }
  const account = accountAt(asset, c.to, true)
  const add = (kind: DueKind, book: DueItem['book'], plan: Cents, method: string, special?: string) => {
    const amount = plan - (c.booked.get(bookedKey('asset', asset.id, kind, book)) ?? 0)
    if (amount === 0) return
    const expense = book === 'calc' ? standardAccount(c.chart, 'calc') : expenseAccount(c.chart, { ...asset, account }, kind, method, special)
    const credit = book === 'calc' ? standardAccount(c.chart, 'calcContra') : account
    const [debit, contra] = kind === 'up' ? [credit, expense] : [expense, credit]
    for (const part of byCostCenter(asset, amount, c.to)) if (part.amount) items.push({ source: 'asset', refId: asset.id, number: asset.number, name: asset.name, kind, book, debit, credit: contra, ...part })
  }
  const kinds = ['reduction', 'plan', 'special', 'down', 'up'] as const
  const base = planned(main)
  const { plan } = planOf(asset, main)
  for (const kind of kinds) add(kind, 'all', base[kind], methodOf(asset, main), plan.special?.kind)
  // Tax entries carry only the difference, so that cost accounting sees the commercial amount
  if (main === 'hgb' && (asset.plans.tax || asset.events.some((e) => e.data.books) || asset.parts.some((p) => p.plans.tax))) {
    const tax = planned(other)
    for (const kind of kinds) add(kind, 'tax', tax[kind] - base[kind], methodOf(asset, other), planOf(asset, other).plan.special?.kind)
  }
  if (asset.plans.calc) {
    const calc = planned('calc')
    add('plan', 'calc', calc.plan + calc.special + calc.down - calc.up, methodOf(asset, 'calc'))
  }
  return items
}

/** Depreciation, dissolved grants, spread lease payments and disagio of the year up to a day that are not booked yet. */
export function depreciationDue(db: Db, clientId: number, fiscalYearId: number, options: DueOptions = {}): DueItem[] {
  const client = getClient(db, clientId)
  const fy = fiscalYear(db, clientId, fiscalYearId)
  const to = !options.to || options.to > fy.end ? fy.end : endOfMonth(options.to)
  if (to < fy.start) throw new AppError(`Der Monat liegt nicht im Wirtschaftsjahr ${fy.name}.`, 'to')
  const c: DueContext = { db, client, chart: getChart(db, client), fy, to, options: trackOptions(db, client), booked: bookedAmounts(db, clientId, fiscalYearId) }
  const assets = loadAssets(db, clientId)
  return [
    ...assets.filter((a) => a.acquired <= to && !(a.takeoverDate && a.takeoverDate > to) && !(a.disposalDate && a.disposalDate < fy.start && methodOf(a, mainBook(client)) !== 'pool')).flatMap((a) => assetDue(c, a)),
    ...grantsDue(c, assets),
    ...leasesDue(c),
    ...disagioDue(c),
  ]
}
export type { DueContext }

const kindText: Record<DueKind, string> = {
  plan: 'Abschreibung', special: 'Sonderabschreibung', reduction: 'Kürzung § 7g Abs. 2 EStG', down: 'Außerplanmäßige Abschreibung', up: 'Zuschreibung', grant: 'Auflösung Zuschuss', lease: 'Leasingsonderzahlung', disagio: 'Disagio',
}

export interface EntryDraft {
  entry: EntryInput
  items: DueItem[]
}
/** Puts the open amounts together to entries: one per pair of accounts, cost centre and book, or one per asset. */
export function entriesFor(items: DueItem[], date: string, options: { perAsset?: boolean; phase: 'run' | 'close'; origin: string; text?: string }): EntryDraft[] {
  const groups = new Map<string, DueItem[]>()
  for (const i of items) {
    const key = [i.debit, i.credit, i.book, i.kind, i.cost1, i.cost2, options.perAsset || i.source !== 'asset' ? `${i.source}${i.refId}` : ''].join('|')
    groups.set(key, [...(groups.get(key) ?? []), i])
  }
  const period = options.phase === 'close' ? date.slice(0, 4) : formatMonth(date)
  return [...groups.values()].flatMap((list): EntryDraft[] => {
    const amount = sum(list.map((i) => i.amount))
    if (amount === 0) return []
    const [i] = list as [DueItem]
    const single = list.length === 1 || options.perAsset
    const text = options.text ?? `${kindText[i.kind]} ${single ? `${i.number} ${i.name}`.trim() : period}`
    return [{ items: list, entry: { date, amount: Math.abs(amount), side: amount > 0 ? 'S' : 'H', account: i.debit, contra: i.credit, taxKey: null, text: text.slice(0, 60), cost1: i.cost1, cost2: i.cost2, book: i.book, phase: options.phase, origin: options.origin } }]
  })
}

/** Remembers which entry carries which amount. */
export function rememberBookings(db: Db, clientId: number, fiscalYearId: number, drafts: EntryDraft[], entryIds: number[], link: { runId?: number; eventId?: number }): void {
  drafts.forEach((d, n) => {
    for (const i of d.items) db.insert('assetBookings', { clientId, fiscalYearId, source: i.source, refId: i.refId, kind: i.kind, book: i.book, amount: i.amount, runId: link.runId ?? null, eventId: link.eventId ?? null, entryId: entryIds[n]! })
  })
}

export interface RunOptions extends DueOptions {
  /** month: during the year. year: one run at the end, marked as a year-end entry. */
  mode?: 'month' | 'year'
  /** One entry per asset instead of one per account and cost centre. */
  perAsset?: boolean
  /** Books every month up to `to` on its own date. */
  eachMonth?: boolean
  userId?: number | null
}
export interface RunResult {
  runIds: number[]
  entryIds: number[]
  /** Total expense booked. */
  total: Cents
}

const monthEnds = (fy: FiscalYear, to: string): string[] =>
  Array.from({ length: 12 }, (_, m) => endOfMonth(addMonths(fy.start, m))).filter((d) => d <= to)

/** Books what is due up to `to`. Does nothing when everything is booked. */
export function bookDepreciation(db: Db, clientId: number, fiscalYearId: number, options: RunOptions = {}): RunResult {
  return db.tx(() => {
    const fy = fiscalYear(db, clientId, fiscalYearId)
    const mode = options.mode ?? 'year'
    const last = mode === 'year' || !options.to || options.to > fy.end ? fy.end : endOfMonth(options.to)
    const result: RunResult = { runIds: [], entryIds: [], total: 0 }
    for (const to of options.eachMonth && mode === 'month' ? monthEnds(fy, last) : [last]) {
      const items = depreciationDue(db, clientId, fiscalYearId, { to })
      if (!items.length) continue
      const runId = db.insert('assetRuns', { clientId, fiscalYearId, to, mode, perAsset: options.perAsset ?? false, createdAt: new Date().toISOString(), createdBy: options.userId ?? null })
      const drafts = entriesFor(items, to, { perAsset: options.perAsset, phase: mode === 'year' ? 'close' : 'run', origin: `asset:run:${runId}` })
      const ids = post(db, clientId, drafts.map((d) => d.entry), { origin: 'assets', userId: options.userId ?? null })
      rememberBookings(db, clientId, fiscalYearId, drafts, ids, { runId })
      const total = sum(items.map((i) => (i.kind === 'up' || i.kind === 'grant' ? -i.amount : i.amount)))
      db.update('assetRuns', runId, { total })
      writeAudit(db, options.userId ?? null, clientId, 'book', 'assetRun', runId, { to, mode, entries: ids.length, total })
      result.runIds.push(runId)
      result.entryIds.push(...ids)
      result.total += total
    }
    return result
  })
}

/** Takes a run back while none of its entries is locked. */
export function undoRun(db: Db, clientId: number, runId: number, userId: number | null = null): void {
  db.tx(() => {
    const row = db.one<{ id: number; mode: string }>('SELECT id, mode FROM assetRuns WHERE id = ? AND clientId = ?', [runId, clientId])
    if (!row) throw new AppError('Diesen Lauf gibt es nicht.')
    const ids = db.all<{ entryId: number }>('SELECT DISTINCT entryId FROM assetBookings WHERE runId = ? AND clientId = ?', [runId, clientId]).map((r) => r.entryId)
    if (row.mode !== 'adopted') {
      if (ids.some((id) => getEntry(db, clientId, id).journalNo !== null)) throw new AppError('Buchungen dieses Laufs sind festgeschrieben. Eine Korrektur geht nur noch mit Stornobuchungen im Journal.')
      for (const id of ids) deleteEntry(db, clientId, id, userId)
    }
    db.run('DELETE FROM assetBookings WHERE runId = ? AND clientId = ?', [runId, clientId])
    db.remove('assetRuns', runId)
    writeAudit(db, userId, clientId, 'undo', 'assetRun', runId)
  })
}
