import { add, isEquity, type Positions } from '../../../core/costing/consolidation.ts'
import { type EquityMove, equityStatement, type EquityStatement, type YearChange } from '../../../core/costing/groupEquity.ts'
import { type AssetClass, type CashMove, type FlowDetails, groupCashflow, type GroupCashRow } from '../../../core/costing/groupFlow.ts'
import { quotaOf } from '../../../core/costing/methods.ts'
import { isSummed } from '../../../core/costing/stake.ts'
import { contribution, type Holding } from '../../../core/costing/stakeYear.ts'
import { addDays } from '../../../core/dates.ts'
import { percentOf, round, sum } from '../../../core/money.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { hgbReader, noDetails, type Reader, rolled } from './companyBooks.ts'
import { type Company, type CompanySpan, type Consolidation, consolidate, partOf } from './consolidation.ts'
import { type Group, yearEarlier } from './members.ts'
import { netOf, type StakeEvent, type Story } from './stakes.ts'

export interface Moves {
  cash: (CashMove & { text: string })[]
  equity: (EquityMove & { text: string })[]
}
/** A purchase or sale of the year; `paid` is the money that moved in it, less than the price when the parent had the shares before. */
export interface GroupEvent {
  event: StakeEvent
  story: Story
  holding: Holding
  paid: number
}
export interface YearStatements {
  end: string
  now: Consolidation
  before: Consolidation
  cash: GroupCashRow[]
  equity: EquityStatement
  details: FlowDetails
  /** What the cash fund is made of. */
  fund: { bank: number; overdraft: number; bankBefore: number; overdraftBefore: number }
  /** Companies that came into the sums: equity in their books on the day against the equity the calculation used. */
  acquired: { id: number; name: string; booked: number; entered: number; price: number; paid: number; cash: number }[]
  /** Companies that left them, wholly or into another method. */
  left: { id: number; name: string; day: string; price: number; gain: number; cash: number }[]
  events: GroupEvent[]
}

/** Puts the bank less overdrafts under "fund". */
function withFund({ positions, overdraft }: { positions: Positions; overdraft: number }): Positions {
  const { 'aktiva.B.IV': bank = 0, ...rest } = positions
  const result: Positions = { ...rest, fund: bank + overdraft }
  add(result, 'passiva.C.2', -overdraft)
  return result
}
const merge = (into: Positions, p: Positions, factor: 1 | -1 = 1) => Object.entries(p).forEach(([id, amount]) => add(into, id, factor * amount))
const overdraftOf = (c: Consolidation) => sum(c.companies.map((x) => x.overdraft))
const total = (p: Positions) => sum(Object.values(p))

/** Cents that may be left: a payout is split between owners, parts of a company and other currencies are rounded row by row. */
export const roundingOf = (c: Consolidation) => sum(c.companies.map((x) => (x.foreign || x.spans.some((s) => s.quota !== 1) ? 2 * (x.spans.length + 1) : x.spans.length)))

/** What a purchase or sale changed in the group's balance sheet, with its price in the fund. */
function effectOf({ event: e, holding, paid }: GroupEvent): { effect: Positions; cash: number } {
  const part = (stake: typeof e.stake) => (e.books && isSummed(stake?.method) ? withFund(partOf({ positions: rolled(e.books.euro.positions), overdraft: e.books.euro.overdraft }, quotaOf(stake))) : {})
  const effect = contribution(e.stake, e.is, part(e.stake), holding)
  merge(effect, contribution(e.before, e.was, part(e.before), holding), -1)
  const cash = effect.fund ?? 0
  add(effect, 'fund', e.sale ? paid : -paid)
  // Shares the parent had before only change their face.
  if (!e.sale) add(effect, holding, paid - e.step.price)
  add(effect, 'passiva.A.WU', e.was.currency - e.is.currency)
  return { effect, cash }
}

/** Fixed assets by class for a position, or null. */
const classOf = (id: string): AssetClass | null => (id.startsWith('aktiva.A.I.') ? 'intangible' : id.startsWith('aktiva.A.II.') ? 'tangible' : id.startsWith('aktiva.A.III.') ? 'financial' : null)

/** What other rates change in the time a company was in the sums: everything its own books do not explain at the average rate. */
function rateEffect(s: CompanySpan): Positions {
  const [start, end] = [s.startBooks ?? { euro: { positions: {}, overdraft: 0 }, own: { positions: {}, overdraft: 0 } }, s.books]
  const change = (kind: 'euro' | 'own') => {
    const p = withFund(partOf(end[kind], s.quota))
    merge(p, withFund(partOf({ positions: rolled(start[kind].positions), overdraft: start[kind].overdraft }, s.quota)), -1)
    return p
  }
  const effect = change('euro')
  for (const [id, amount] of Object.entries(change('own'))) if (!id.startsWith('guv.')) add(effect, id, -Math.round(amount / end.average))
  // Income is translated at that rate already.
  for (const id of Object.keys(effect)) if (id.startsWith('guv.')) delete effect[id]
  add(effect, 'passiva.A.WU', -total(effect))
  // The others bear their part of what it does to capital and earnings.
  const outside = s.stake.method === 'full' ? percentOf(sum(Object.entries(effect).filter(([id]) => isEquity(id) && id !== 'passiva.A.WU').map(([, v]) => v)), 100 - s.stake.share) : 0
  add(effect, 'passiva.A.IV', -outside)
  add(effect, 'passiva.A.NB', outside)
  return effect
}

/** Income and assets of the time a company was in the sums; the books count from the start of their year. */
function companyDetails(details: FlowDetails, db: Db, addDetails: Reader['details'], client: Client, company: Company, end: string, skip: Set<string>) {
  if (!company.member) {
    if (company.fy) addDetails(details, db, client, company.fy, end, skip, 1)
    return
  }
  for (const { books, from, to, quota } of company.spans) {
    if (!books.fy) continue
    addDetails(details, db, client, books.fy, to, skip, quota / books.average)
    if (from > books.fy.start) addDetails(details, db, client, books.fy, addDays(from, -1), skip, -quota / books.average)
  }
}

export function yearStatements(db: Db, group: Group, end: string, moves: Moves, now = consolidate(db, group, end), before = consolidate(db, group, yearEarlier(end))): YearStatements {
  const [scope, shares, currency]: [Positions, Positions, Positions] = [{}, {}, {}]
  const details = noDetails()
  const addDetails = (group.books ?? hgbReader).details
  const [acquired, left]: [YearStatements['acquired'], YearStatements['left']] = [[], []]
  const totals = { gain: 0, sold: 0, joined: 0, scopeCurrency: 0, sharesCurrency: 0 }
  const links = db.all<{ clientId: number; account: string }>('SELECT clientId, account FROM groupLinks WHERE groupId = ?', [group.id])

  // Shares that stood in the parent's books without being in the group accounts were not paid for in the year.
  const known = (row: Holding) => sum(before.stories.filter((s) => s.stake?.method === 'cost' && before.holdings.get(s.member.clientId) === row).map((s) => s.stake!.value))
  const idle = new Map<Holding, number>((['aktiva.A.III.1', 'aktiva.A.III.3'] as const).map((row) => [row, Math.max(0, (before.group[row] ?? 0) - known(row))]))
  const events = now.stories.flatMap((story) => story.events.map((event): GroupEvent => {
    const holding = now.holdings.get(story.member.clientId)!
    const old = event.before || event.stake?.method === 'cost' ? 0 : Math.min(idle.get(holding)!, event.step.price)
    idle.set(holding, idle.get(holding)! - old)
    return { event, story, holding, paid: event.step.price - old }
  }))

  for (const g of events) {
    const { event: e, story: { member: { clientId: id, name } }, paid } = g
    const [was, is] = [isSummed(e.before?.method), isSummed(e.stake?.method)]
    if (!was && !is) {
      if (!e.sale) continue
      details.disposed.financial += e.was.value - e.is.value
      details.disposalGain += e.gain - e.released
      add(scope, 'passiva.A.WU', e.released)
      totals.gain += e.released
      continue
    }
    const { effect, cash } = effectOf(g)
    const minorityCurrency = e.is.minorityCurrency - e.was.minorityCurrency
    const amongOwners = group.shareView === 'capital' && e.before?.method === 'full' && e.stake?.method === 'full'
    add(effect, 'passiva.A.IV', (amongOwners ? 0 : e.gain) - total(effect))
    merge(amongOwners ? shares : scope, effect)
    totals[amongOwners ? 'sharesCurrency' : 'scopeCurrency'] += minorityCurrency
    if (!amongOwners) {
      totals.gain += e.gain
      if (paid === 0) totals.joined += effect.fund ?? 0
      else if (e.sale) totals.sold += effect.fund ?? 0
    }
    if (is && e.before?.method !== e.stake!.method && !e.sale) {
      const quota = quotaOf(e.stake)
      acquired.push({ id, name, booked: e.books ? round(netOf(e.books) * quota) : 0, entered: round((e.worth.equity + e.worth.currency) * quota), price: e.step.price, paid, cash })
    }
    if (was && e.sale && e.stake?.method !== 'full') left.push({ id, name, day: e.step.day, price: e.step.price, gain: e.gain, cash: -cash })
  }

  for (const a of now.associates) {
    details.associates.change += a.value - a.opening - a.added + a.removed
    details.associates.received += a.claimed
  }
  for (const company of now.companies) {
    companyDetails(details, db, addDetails, getClient(db, company.id), company, end, new Set(links.filter((l) => l.clientId === company.id).map((l) => l.account)))
    for (const s of company.spans) {
      details.written.intangible += s.goodwill
      details.written.tangible += s.reserves
      if (company.foreign) merge(currency, rateEffect(s))
    }
  }
  // The parent's books show the sale of a company as the sale of a financial asset; the group shows what it gave away.
  const sales = events.filter((g) => g.event.sale)
  if (sales.length) {
    const own = noDetails()
    const parent = now.companies.find((c) => !c.member)
    if (parent?.fy) addDetails(own, db, getClient(db, parent.id), parent.fy, end, new Set(), 1)
    details.disposed.financial -= Math.min(own.disposed.financial, sum(sales.map((g) => g.event.costSold)))
    if (own.disposalGain) details.disposalGain -= sum(sales.map((g) => g.event.step.price - g.event.costSold))
  }
  for (const { debit, credit, amount } of now.adjustments) {
    const [from, to] = [classOf(credit), classOf(debit)]
    if (from && debit.startsWith('guv.')) details.written[from] += amount
    if (to && credit.startsWith('guv.')) details.written[to] -= amount
  }

  const minority = (c: Consolidation) => ({ result: sum(c.capital.map((k) => k.minorityResult)), currency: sum(c.capital.map((k) => k.closing.minorityCurrency)) })
  const standing = minority(now)
  const { gain, sold, joined, scopeCurrency, sharesCurrency } = totals
  const change: YearChange = {
    before: withFund({ positions: before.group, overdraft: overdraftOf(before) }), after: withFund({ positions: now.group, overdraft: overdraftOf(now) }), scope, gain, sold, joined, shares, currency, rounding: roundingOf(now),
    minority: { before: minority(before), after: standing, left: sum(now.companies.flatMap((c) => c.spans.map((s) => s.minorityResult))) - standing.result, scopeCurrency, sharesCurrency },
  }
  const equity = equityStatement(change, moves.equity)
  return {
    end, now, before, details, acquired, left, events, equity, cash: groupCashflow(change, equity.flows, details, moves.cash),
    fund: { bank: now.group['aktiva.B.IV'] ?? 0, overdraft: overdraftOf(now), bankBefore: before.group['aktiva.B.IV'] ?? 0, overdraftBefore: overdraftOf(before) },
  }
}
