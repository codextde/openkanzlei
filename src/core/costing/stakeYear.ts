import { addDays } from '../dates.ts'
import { type Cents, percentOf, sum } from '../money.ts'
import { add, isEquity, type Positions } from './consolidation.ts'
import { type Measure, measure, type Stake, worn, type Worth } from './stake.ts'

/** Rows of the balance sheet of the parent where the shares may stand. */
export type Holding = 'aktiva.A.III.1' | 'aktiva.A.III.3'
/** Part of a year in which the stake stays the same; the company as a whole. */
export interface Span {
  stake: Stake
  from: string
  to: string
  start: Worth
  end: Worth
  result: Cents
  paid: Cents
}
export interface SpanValues {
  opening: Measure
  closing: Measure
  /** Write-off in the span: goodwill, and hidden reserves before deferred tax. */
  goodwill: Cents
  reserves: Cents
  tax: Cents
  /** Result of the others (§ 307 Abs. 2 HGB). */
  minorityResult: Cents
}
export function spanValues(s: Span, taxRate: number): SpanValues {
  const eve = addDays(s.from, -1)
  const [opening, closing] = [measure(s.stake, s.start, eve, taxRate), measure(s.stake, s.end, s.to, taxRate)]
  const written = (kind: 'goodwill' | 'reserves') => sum(s.stake.layers.filter((l) => l.kind === kind).map((l) => worn(l, s.to) - worn(l, eve)))
  // Payouts and new capital change the share of the others without being their result.
  const outside = s.stake.method === 'full' ? percentOf(s.end.equity - s.start.equity - s.result, 100 - s.stake.share) : 0
  return { opening, closing, goodwill: written('goodwill'), reserves: written('reserves'), tax: opening.tax - closing.tax, minorityResult: closing.minority - opening.minority - outside }
}

/** Development of the value of a holding at equity (§ 312 Abs. 4 HGB); every amount is the share of the group. */
export interface EquitySpan {
  opening: Cents
  share: Cents
  goodwillNow: Cents
  /** Write-off of hidden reserves, after deferred tax. */
  reservesNow: Cents
  /** Losses that did not fit into the value any more, less those caught up (memorandum only). */
  suspended: Cents
  dividends: Cents
  /** Changes of the equity outside the result, such as new capital. */
  other: Cents
  value: Cents
  income: Cents
}
export function equitySpan(s: Span, taxRate: number): EquitySpan {
  const v = spanValues(s, taxRate)
  const part = (amount: Cents) => percentOf(amount, s.stake.share)
  const total = (w: Worth) => w.equity + w.currency
  const dividends = part(s.paid)
  const other = part(total(s.end) - total(s.start) - s.result + s.paid)
  const income = v.closing.value - v.opening.value - other + dividends
  const suspended = v.closing.value - v.closing.raw - (v.opening.value - v.opening.raw)
  const reservesNow = v.reserves - v.tax
  return { opening: v.opening.value, share: income + v.goodwill + reservesNow - suspended, goodwillNow: v.goodwill, reservesNow, suspended, dividends, other, value: v.closing.value, income }
}

/** Assets, debts and the share of others that a stake puts into the group's balance sheet; adds up to its value. `books` are those of the company, as far as they are summed. */
export function contribution(stake: Stake | null, m: Measure, books: Positions, holding: Holding): Positions {
  const e: Positions = {}
  if (!stake) return e
  if (stake.method === 'equity') add(e, 'aktiva.A.III.2a', m.value)
  else if (stake.method === 'cost') add(e, holding, m.value)
  else {
    for (const [id, amount] of Object.entries(books)) if (!isEquity(id) && !id.startsWith('guv.')) add(e, id, amount)
    addLayers(e, m)
  }
  return e
}
function addLayers(e: Positions, m: Measure): void {
  add(e, 'aktiva.A.I.3', m.goodwill)
  add(e, 'passiva.UB', m.negative)
  add(e, 'aktiva.A.II.2', m.reserves)
  add(e, 'passiva.E', -m.tax)
  add(e, 'passiva.A.NB', -m.minority - m.minorityCurrency)
}

/** What the sale of shares changes: the result the parent shows gives way to the one of the group. */
export interface SaleResult {
  own: Cents
  group: Cents
}
const moveResult = (e: Positions, { own, group }: SaleResult) => {
  add(e, own > 0 ? 'guv.4' : 'guv.8', own)
  add(e, group > 0 ? 'guv.4' : 'guv.8', -group)
}
const balanced = (e: Positions): Positions => {
  add(e, 'passiva.A.IV', -sum(Object.values(e)))
  return e
}

/** Entries of the year for a company that was summed in it or is held at cost: `books` as they stand in the sums, `closing` the measure at the end. */
export function capitalEntries(books: Positions, stake: Stake | null, closing: Measure, spans: SpanValues[], sales: SaleResult[], holding: Holding): Positions {
  const e: Positions = {}
  for (const [id, amount] of Object.entries(books)) if (isEquity(id)) add(e, id, -amount)
  if (stake?.method === 'cost') add(e, holding, closing.value)
  else if (stake && stake.method !== 'equity') addLayers(e, closing)
  if (stake && stake.method !== 'equity') {
    add(e, holding, -stake.cost)
    add(e, 'passiva.A.WU', -closing.currency)
  }
  add(e, 'guv.7a', sum(spans.map((s) => s.goodwill + s.reserves)))
  add(e, 'guv.14', -sum(spans.map((s) => s.tax)))
  add(e, 'guv.nb', sum(spans.map((s) => s.minorityResult)))
  for (const s of sales) moveResult(e, s)
  return balanced(e)
}

/** Entries of the year for a holding at equity: a row of its own at its value; the payout the parent shows has been in the result before. */
export function equityEntries(stake: Stake | null, value: Cents, income: Cents, claimed: Cents, sales: SaleResult[], holding: Holding): Positions {
  const e: Positions = {}
  if (stake?.method === 'equity') {
    add(e, holding, -stake.cost)
    add(e, 'aktiva.A.III.2a', value)
    add(e, 'passiva.A.WU', -stake.carried)
  }
  add(e, 'guv.9b', -income)
  add(e, 'guv.9', claimed)
  for (const s of sales) moveResult(e, s)
  return balanced(e)
}
