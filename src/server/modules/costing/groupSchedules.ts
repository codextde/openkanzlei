import { positionInfo, statementFigures } from '../../../core/costing/consolidation.ts'
import { quotaOf } from '../../../core/costing/methods.ts'
import { isSummed, type Stake, worn } from '../../../core/costing/stake.ts'
import { addDays } from '../../../core/dates.ts'
import { round, sum } from '../../../core/money.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { assetSchedule, type ScheduleRow } from '../assets/service.ts'
import { fiscalYearAt } from '../clients/index.ts'
import { liabilitySchedule } from '../closing/service.ts'
import { hgbStatement } from '../reports/service.ts'
import type { Company, CompanySpan } from './consolidation.ts'
import type { YearStatements } from './groupStatements.ts'
import type { Story } from './stakes.ts'

/** One line of the group's schedule of fixed assets (§ 313 Abs. 4 with § 284 Abs. 3 HGB). */
export interface GroupAsset {
  position: string
  label: string
  costOpening: number
  /** Came with a new subsidiary, at book value plus hidden reserves (§ 301 Abs. 1 HGB), or went with one that was sold. */
  scope: number
  additions: number
  disposals: number
  transfers: number
  costCurrency: number
  /** Associated companies: share of the result less write-off and payout (§ 312 Abs. 4 HGB). */
  atEquity: number
  costClosing: number
  writtenOpening: number
  /** Went with a company that left the sums. */
  writtenScope: number
  written: number
  writeUps: number
  writtenDisposals: number
  writtenTransfers: number
  writtenCurrency: number
  writtenClosing: number
  bookValue: number
  previous: number
}
const blank = (position: string): GroupAsset => ({
  position, label: positionInfo(position)?.label ?? 'Übriges Anlagevermögen', costOpening: 0, scope: 0, additions: 0, disposals: 0, transfers: 0, costCurrency: 0, atEquity: 0, costClosing: 0,
  writtenOpening: 0, writtenScope: 0, written: 0, writeUps: 0, writtenDisposals: 0, writtenTransfers: 0, writtenCurrency: 0, writtenClosing: 0, bookValue: 0, previous: 0,
})
const close = (r: GroupAsset) => {
  r.costClosing = r.costOpening + r.scope + r.additions - r.disposals + r.transfers + r.costCurrency + r.atEquity
  r.writtenClosing = r.writtenOpening + r.writtenScope + r.written - r.writeUps - r.writtenDisposals + r.writtenTransfers + r.writtenCurrency
  r.bookValue = r.costClosing - r.writtenClosing
  r.previous = r.costOpening - r.writtenOpening
}

type Slot = (position: string) => GroupAsset
const slotIn = (map: Map<string, GroupAsset>): Slot => (position) => map.get(position) ?? map.set(position, blank(position)).get(position)!
const flows = { additions: 'costAdditions', disposals: 'costDisposals', transfers: 'costTransfers', written: 'depreciationYear', writeUps: 'writeUps', writtenDisposals: 'depreciationDisposals', writtenTransfers: 'depreciationTransfers' } as const

/** Fixed assets of a company in a part of the year, as the group sees them: it bought them at what they were worth on `basis`, earlier depreciation is not its own. */
function assetsOfSpan(db: Db, x: Company, s: CompanySpan): Map<string, GroupAsset> {
  const rows = new Map<string, GroupAsset>()
  const slot = slotIn(rows)
  const { books: { fy, average, closing } } = s
  if (!fy) return rows
  const { basis } = s.stake
  const day = addDays(basis, basis === fiscalYearAt(db, x.id, basis)?.start ? 0 : -1)
  const bought = fiscalYearAt(db, x.id, day)
  const atStart = basis === bought?.start
  const start = bought ? assetSchedule(db, x.id, bought.id, 'hgb', day) : []
  const worth = (r: ScheduleRow) => (atStart ? r.costOpening - r.depreciationOpening : r.bookValue)
  const worn = (r: ScheduleRow) => (atStart ? r.depreciationOpening : r.depreciationClosing)
  const now = assetSchedule(db, x.id, fy.id, 'hgb', s.to)
  const early = s.from > fy.start ? assetSchedule(db, x.id, fy.id, 'hgb', addDays(s.from, -1)) : null
  const opening = s.startBooks?.closing ?? x.member?.equityRate ?? 1
  const put = (list: ScheduleRow[], factor: number) => {
    for (const r of list) for (const [own, theirs] of Object.entries(flows) as [keyof typeof flows, (typeof flows)[keyof typeof flows]][]) slot(r.position)[own] += Math.round((factor * r[theirs]) / average)
  }
  put(now, 1)
  if (early) put(early, -1)
  if (s.from === basis) for (const r of start) slot(r.position).costOpening += Math.round(worth(r) / opening)
  else {
    for (const r of early ?? now) {
      slot(r.position).costOpening += Math.round((early ? r.costClosing : r.costOpening) / opening)
      slot(r.position).writtenOpening += Math.round((early ? r.depreciationClosing : r.depreciationOpening) / opening)
    }
    for (const r of start) {
      slot(r.position).costOpening -= Math.round(worn(r) / opening)
      slot(r.position).writtenOpening -= Math.round(worn(r) / opening)
    }
  }
  if (x.foreign) for (const position of new Set([...now, ...start].map((r) => r.position))) {
    // What the other rates change is the gap between the closing at the new rate and everything before it.
    const own = now.filter((r) => r.position === position)
    const before = sum(start.filter((r) => r.position === position).map(worn))
    const r = slot(position)
    close(r)
    r.costCurrency += Math.round((sum(own.map((o) => o.costClosing)) - before) / closing) - r.costClosing
    r.writtenCurrency += Math.round((sum(own.map((o) => o.depreciationClosing)) - before) / closing) - r.writtenClosing
  }
  for (const r of rows.values()) close(r)
  return rows
}

/** The part of a joint venture. Opening and closing values are rounded like the balance sheet, the largest movement takes the odd cent. */
function partOf(r: GroupAsset, quota: number): GroupAsset {
  if (quota === 1) return r
  const part = Object.fromEntries(Object.entries(r).map(([key, v]) => [key, typeof v === 'number' ? round(v * quota) : v])) as unknown as GroupAsset
  part.writtenOpening = part.costOpening - round(r.previous * quota)
  const writtenClosing = part.costClosing - round(r.bookValue * quota)
  const settle = (target: number, moves: [key: keyof typeof flows | 'costCurrency' | 'writtenCurrency', sign: 1 | -1][], opening: number) => {
    const [key, sign] = moves.toSorted((a, b) => Math.abs(part[b[0]]) - Math.abs(part[a[0]]))[0]!
    part[key] += sign * (target - opening - sum(moves.map(([k, s]) => s * part[k])))
  }
  settle(part.costClosing, [['additions', 1], ['disposals', -1], ['transfers', 1], ['costCurrency', 1]], part.costOpening)
  settle(writtenClosing, [['written', 1], ['writeUps', -1], ['writtenDisposals', -1], ['writtenTransfers', 1], ['writtenCurrency', 1]], part.writtenOpening)
  close(part)
  return part
}

/** The parent's own schedule. */
function addParent(db: Db, x: Company, end: string, slot: Slot) {
  for (const r of x.fy ? assetSchedule(db, x.id, x.fy.id, 'hgb', end) : []) {
    const target = slot(r.position)
    for (const [own, theirs] of Object.entries(flows) as [keyof typeof flows, (typeof flows)[keyof typeof flows]][]) target[own] += r[theirs]
    target.costOpening += r.costOpening
    target.writtenOpening += r.depreciationOpening
  }
}
/** Assets that came or went with a change of the group's circle stand in columns of their own. */
function addCompany(db: Db, x: Company | undefined, before: Company | undefined, y: YearStatements, slot: Slot) {
  // A purchase or sale on the first day finds the state of last year.
  const leaving = before?.until === y.before.end && (!x || x.spans[0]!.event) ? before.spans.at(-1)! : null
  if (before && leaving) for (const r of assetsOfSpan(db, before, leaving).values()) {
    const part = partOf(r, leaving.quota)
    const target = slot(r.position)
    target.costOpening += part.costClosing
    target.writtenOpening += part.writtenClosing
    target.scope -= part.costClosing
    target.writtenScope -= part.writtenClosing
  }
  for (const s of x?.spans ?? []) for (const r of assetsOfSpan(db, x!, s).values()) {
    const part = partOf(r, s.quota)
    const target = slot(r.position)
    for (const key of [...Object.keys(flows) as (keyof typeof flows)[], 'costCurrency', 'writtenCurrency'] as const) target[key] += part[key]
    target[s.event ? 'scope' : 'costOpening'] += part.costOpening
    target[s.event ? 'writtenScope' : 'writtenOpening'] += part.writtenOpening
    if (s.to === y.end) continue
    target.scope -= part.costClosing
    target.writtenScope -= part.writtenClosing
  }
}

/** Goodwill and hidden reserves that stand in the balance sheet, by position: cost and what is written off. */
function layersOf(stake: Stake | null, day: string): { position: string; cost: number; written: number }[] {
  if (!stake || !isSummed(stake.method)) return []
  return ([['goodwill', 'aktiva.A.I.3'], ['reserves', 'aktiva.A.II.2']] as const).map(([kind, position]) => {
    const list = stake.layers.filter((l) => l.kind === kind && l.amount > 0)
    return { position, cost: sum(list.map((l) => l.amount)), written: sum(list.map((l) => worn(l, day))) }
  })
}

/** Shares of the parent as the group shows them: gone for companies in the sums, at their value for associated companies. */
function addShares(y: YearStatements, story: Story, slot: Slot) {
  const { clientId } = story.member
  const row = y.now.holdings.get(clientId)!
  const then = y.before.stories.find((s) => s.member.clientId === clientId)?.stake ?? null
  const rowThen = y.before.holdings.get(clientId) ?? row
  /** What the group shows in the row of the shares above their cost. */
  const above = (s: Stake | null) => (s ? (s.method === 'cost' ? s.value : 0) - s.cost : 0)
  slot(rowThen).costOpening += above(then)
  const [now, start] = [slot(row), slot(rowThen)]
  const equity = slot('aktiva.A.III.2a')
  const isEquity = (s: Stake | null) => s?.method === 'equity'
  const associate = y.now.associates.find((a) => a.clientId === clientId)
  if (associate) {
    equity.costOpening += associate.opening
    equity.atEquity += associate.value - associate.opening - associate.added + associate.removed
  }
  let left = above(story.stake) - above(then)
  const move = (r: GroupAsset, key: 'additions' | 'disposals' | 'scope' | 'transfers', amount: number) => {
    r[key] += amount
    left -= key === 'disposals' ? -amount : amount
  }
  for (const { event: e, paid } of y.events.filter((g) => g.story.member.clientId === clientId)) {
    const [was, is] = [isEquity(e.before) ? e.was.value : 0, isEquity(e.stake) ? e.is.value : 0]
    const summed = isSummed(e.before?.method) || isSummed(e.stake?.method)
    if (summed) equity.scope += is - was
    else if (e.sale) {
      // What was sold leaves at its value, the rest moves to the row of its method.
      const rest = e.is.value
      if (was) (equity.disposals += was - rest, equity.transfers += is - rest)
    } else if (is) (equity.additions += paid, equity.transfers += is - was - paid)
    if (e.sale) move(now, 'disposals', (!summed && !was ? e.was.value - e.is.value : 0) - e.costSold)
    else if (e.stake?.method !== 'cost') move(now, 'additions', -paid)
  }
  if (row !== rowThen && then && story.stake) {
    const moved = Math.min(-above(then), -above(story.stake))
    now.transfers -= moved
    start.transfers += moved
  }
  now[isEquity(story.stake) || isEquity(then) ? 'transfers' : 'scope'] += left
}

/** Purchases of tangible and intangible assets while a company was in the sums. */
export function additionsOf(db: Db, x: Company, end: string): number {
  const rows = new Map<string, GroupAsset>()
  if (!x.member) addParent(db, x, end, slotIn(rows))
  const all = [...rows.values(), ...x.spans.flatMap((s) => [...assetsOfSpan(db, x, s).values()].map((r) => partOf(r, s.quota)))]
  return sum(all.filter((r) => /^aktiva\.A\.II?\./.test(r.position)).map((r) => r.additions))
}

export function groupAssets(db: Db, y: YearStatements): GroupAsset[] {
  const rows = new Map<string, GroupAsset>()
  const slot = slotIn(rows)
  for (const x of y.now.companies) {
    if (!x.member) addParent(db, x, y.end, slot)
    for (const s of x.spans) for (const [position, amount] of [['aktiva.A.I.3', s.goodwill], ['aktiva.A.II.2', s.reserves]] as const) slot(position).written += amount
  }
  for (const story of y.now.stories) {
    const of = (list: Company[]) => list.find((c) => c.id === story.member.clientId)
    addCompany(db, of(y.now.companies), of(y.before.companies), y, slot)
    for (const { position, cost, written } of layersOf(story.atStart, y.before.end)) (slot(position).costOpening += cost, slot(position).writtenOpening += written)
    for (const { step, before, stake } of story.events) {
      const eve = addDays(step.day, -1)
      for (const [list, sign] of [[layersOf(before, eve), -1], [layersOf(stake, eve), 1]] as const) for (const { position, cost, written } of list) (slot(position).scope += sign * cost, slot(position).writtenScope += sign * written)
    }
    addShares(y, story, slot)
  }
  for (const { debit, credit, amount } of y.now.adjustments) {
    if (debit.startsWith('aktiva.A')) slot(debit)[credit.startsWith('guv.') ? 'writeUps' : 'additions'] += amount
    if (credit.startsWith('aktiva.A')) slot(credit)[debit.startsWith('guv.') ? 'written' : 'disposals'] += amount
  }
  for (const r of rows.values()) close(r)
  return [...rows.values()].filter((r) => Object.entries(r).some(([key, v]) => typeof v === 'number' && v !== 0 && key !== 'position')).sort((a, b) => a.position.localeCompare(b.position))
}
export const assetTotal = (rows: GroupAsset[]): GroupAsset => {
  const total = { ...blank('aktiva.A'), label: 'Summe' }
  for (const r of rows) for (const key of Object.keys(total) as (keyof GroupAsset)[]) if (key !== 'position' && key !== 'label') total[key] += r[key]
  return total
}

export interface GroupDebt {
  position: string
  label: string
  upTo1: number
  from1To5: number
  over5: number
  secured: number
  total: number
  previous: number
}
/** Debts by remaining term (§ 268 Abs. 5, § 314 Abs. 1 Nr. 1 HGB). Long terms come from the companies, what the group owes nobody else for falls out of the short ones. */
export function groupDebts(db: Db, y: YearStatements, skip: (clientId: number, account: string) => boolean): { rows: GroupDebt[]; securities: string[] } {
  const now = statementFigures(y.now.group)
  const before = statementFigures(y.before.group)
  const rows = new Map<string, GroupDebt>()
  const securities = new Set<string>()
  for (const id of Object.keys(now)) {
    if (!/^passiva\.C\.\d$/.test(id) || (!now[id] && !before[id])) continue
    rows.set(id, { position: id, label: positionInfo(id)!.label, upTo1: 0, from1To5: 0, over5: 0, secured: 0, total: now[id]!, previous: before[id] ?? 0 })
  }
  for (const x of y.now.companies) {
    if (!x.fy || x.until !== y.end) continue
    const rate = (x.foreign?.closing ?? 1) / quotaOf(x.member)
    for (const l of liabilitySchedule(db, getClient(db, x.id), x.fy, hgbStatement(db, x.id, x.fy, { to: y.end, size: 'gross' }))) {
      const row = rows.get(l.position)
      if (!row || skip(x.id, l.nr)) continue
      for (const key of ['from1To5', 'over5', 'secured'] as const) row[key] += Math.round(l[key] / rate)
      if (l.secured && l.security) securities.add(l.security)
    }
  }
  for (const r of rows.values()) r.upTo1 = r.total - r.from1To5 - r.over5
  return { rows: [...rows.values()], securities: [...securities] }
}
