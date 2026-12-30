import { add, type Positions } from '../../../core/costing/consolidation.ts'
import { quotaOf } from '../../../core/costing/methods.ts'
import { isSummed, type Stake, worn } from '../../../core/costing/stake.ts'
import { equityEntries, equitySpan, type EquitySpan, type Holding, type SaleResult } from '../../../core/costing/stakeYear.ts'
import { percentOf, round, sum } from '../../../core/money.ts'
import { type Member, memberOn } from './members.ts'
import type { Story } from './stakes.ts'

/** Goods from the other company that are still there at the end of a year. */
export interface StockRow {
  id: number
  year: string
  sellerId: number
  buyerId: number
  position: string
  amount: number
  margin: number
}
/** Share of the group in profits on goods that lie in the group (from the associated company) or there (from the group). */
export interface EquityInterim {
  up: { position: string; amount: number }[]
  down: number
  /** Did not fit into the value of the holding any more. */
  over: number
}
/** Associated companies: their books are not added up, only equity and result count. Every amount is the share of the group. */
export interface Associate extends Omit<EquitySpan, 'opening'> {
  clientId: number
  name: string
  member: Member
  stake: Stake | null
  holding: Holding
  opening: number
  /** Came in by a purchase or from another method, and what left that way. */
  added: number
  removed: number
  /** Change of the profits on goods sold to the company that are not earned yet. */
  interim: number
  /** The same for both directions, as it stands in the result. */
  interimResult: number
  /** What of it stands open at the end. */
  interimOpen: number
  /** What the shares cost above the share in the equity, and the goodwill in it (§ 312 Abs. 1 Satz 2 HGB); negative when bought below. */
  difference: number
  goodwill: number
  goodwillLeft: number
  /** Payout the parent shows as income; `dividends` is what the company paid it. */
  claimed: number
  /** False when neither figures nor books exist for the year; the value then only bears the write-offs. */
  known: boolean
}

/** Profits with an associated company, the group's share of them (§ 312 Abs. 5 Satz 3 with § 304 HGB). `stakeOf` says how a company stood on that day; the parent has none. */
export function equityInterim(stocks: StockRow[], id: number, stakeOf: (id: number) => Stake | null | 'parent', value: number): EquityInterim {
  const own = stakeOf(id)
  const result: EquityInterim = { up: [], down: 0, over: 0 }
  if (own === null || own === 'parent' || own.method !== 'equity') return result
  for (const s of stocks) {
    const other = s.sellerId === id ? s.buyerId : s.buyerId === id ? s.sellerId : null
    const stake = other === null ? null : stakeOf(other)
    if (stake === null || (stake !== 'parent' && !isSummed(stake.method))) continue
    const amount = round(percentOf(percentOf(s.amount, s.margin), own.share) * quotaOf(stake === 'parent' ? null : stake))
    if (s.sellerId === id) result.up.push({ position: s.position, amount })
    else result.down += amount
  }
  result.over = Math.max(0, result.down - value)
  result.down -= result.over
  return result
}
const total = (i: EquityInterim) => i.down + sum(i.up.map((x) => x.amount))

/** A holding that was at equity in the year, or null; `opening` is its value a year ago, before profits that were not earned yet. */
export function associateOf(story: Story, end: string, taxRate: number, holding: Holding, opening: number, now: EquityInterim, before: EquityInterim): Associate | null {
  const spans = story.spans.filter((s) => s.stake.method === 'equity').map((s) => ({ ...equitySpan(s, taxRate), to: s.to }))
  if (!spans.length && story.atStart?.method !== 'equity') return null
  const all = (key: keyof EquitySpan) => sum(spans.map((s) => s[key]))
  const isOne = (stake: Stake | null) => stake?.method === 'equity'
  const moves = story.events.map((e) => (isOne(e.stake) ? e.is.value : 0) - (isOne(e.before) ? e.was.value : 0))
  const stake = isOne(story.stake) ? story.stake : null
  const layers = stake?.layers ?? []
  const goodwill = layers.filter((l) => l.kind === 'goodwill')
  const reserves = sum(layers.filter((l) => l.kind === 'reserves').map((l) => l.amount))
  return {
    clientId: story.member.clientId, name: story.member.name, member: memberOn(story.member, spans.at(-1)?.to ?? end), stake, holding, opening: opening - before.down,
    added: sum(moves.filter((v) => v > 0)), removed: -sum(moves.filter((v) => v < 0)) || 0, interim: before.down - now.down || 0, interimResult: total(before) - total(now) || 0, interimOpen: total(now),
    share: all('share'), goodwillNow: all('goodwillNow'), reservesNow: all('reservesNow'), suspended: all('suspended'), dividends: all('dividends'), other: all('other'), income: all('income') + total(before) - total(now),
    value: (stake ? spans.at(-1)!.value : 0) - now.down, difference: sum(goodwill.map((l) => l.amount)) + reserves - percentOf(reserves, taxRate), goodwill: sum(goodwill.map((l) => l.amount)),
    goodwillLeft: sum(goodwill.filter((l) => l.amount > 0).map((l) => l.amount - worn(l, end))), claimed: 0, known: !story.unknown.length,
  }
}

/** Entries of the year for an associated company, with the profits that are not earned yet and deferred tax on them (§ 306 HGB). */
export function associateEntries(a: Associate, sales: SaleResult[], now: EquityInterim, before: EquityInterim, taxRate: number): Positions {
  const e = equityEntries(a.stake, a.value + now.down, a.income - a.interimResult, a.claimed, sales, a.holding)
  const [old, open] = [total(before), total(now)]
  const [oldTax, tax] = [percentOf(old, taxRate), percentOf(open, taxRate)]
  add(e, 'aktiva.A.III.2a', -now.down)
  for (const { position, amount } of now.up) add(e, position, -amount)
  add(e, 'guv.9b', open - old)
  add(e, 'aktiva.D', tax)
  add(e, 'guv.14', oldTax - tax)
  add(e, 'passiva.A.IV', old - oldTax)
  return e
}
