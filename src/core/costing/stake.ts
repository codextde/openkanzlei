import { addDays, monthsBetween } from '../dates.ts'
import { type Cents, percentOf, round, sum } from '../money.ts'
import type { Method } from './methods.ts'

/** Goodwill or hidden reserves of one purchase, before deferred tax. */
export interface Layer {
  kind: 'goodwill' | 'reserves'
  amount: Cents
  /** 0: never written off, as Rhineland-Palatinate has it for its municipalities. */
  years: number
  from: string
  /** Reserves of the whole company are borne by all owners; other amounts belong to the group or, once sold, to the others. */
  owner: 'all' | 'group' | 'others'
}
/** What the group holds in a company between two changes. */
export interface Stake {
  share: number
  method: Method
  /** What the shares cost the parent, for a sale at the average. */
  cost: Cents
  /** Holding at cost: its value in the group accounts. */
  value: Cents
  layers: Layer[]
  /** Currency difference of the whole company when its equity was last valued anew. */
  base: Cents
  /** Currency difference of the group from the time before that. */
  carried: Cents
  /** Since then its assets count with what they were worth on that day. */
  basis: string
}
/** Equity of the whole company on a day, apart from the difference that translation makes. */
export interface Worth {
  equity: Cents
  currency: Cents
}
/** Purchase or sale: `price` is what was paid or received, `share` what is held from that day on. */
export interface Move {
  day: string
  share: number
  method: Method
  price: Cents
  /** Hidden reserves of the whole company found on that day and not counted before. */
  reserves: Cents
  reserveYears: number
  goodwillYears: number
}
/** Shares bought from or sold to others while the parent keeps control: a purchase and a sale, or a matter among owners (DRS 23, one way for all cases). */
export const shareViews = { purchase: 'als Erwerb und Veräußerung', capital: 'als Vorgang zwischen Gesellschaftern' } as const
export type ShareView = keyof typeof shareViews

export interface Measure {
  /** Goodwill left; a purchase below value stands in `negative`. */
  goodwill: Cents
  negative: Cents
  reserves: Cents
  /** Deferred tax on the reserves. */
  tax: Cents
  minority: Cents
  minorityCurrency: Cents
  /** Net assets of the group in this company. */
  value: Cents
  /** At equity a value below zero is kept beside the books. */
  raw: Cents
  /** Currency difference in the group's own equity. */
  currency: Cents
}
export const nothing = (): Measure => ({ goodwill: 0, negative: 0, reserves: 0, tax: 0, minority: 0, minorityCurrency: 0, value: 0, raw: 0, currency: 0 })

/** Straight-line write-off up to a day; the month of the purchase counts. */
export function worn(l: Layer, day: string): Cents {
  if (l.amount <= 0 || !l.years || day <= l.from) return 0
  const months = Math.max(1, Math.round(l.years * 12))
  return round((l.amount * Math.min(months, monthsBetween(l.from, day) + 1)) / months)
}
const deferred = (l: Layer, day: string, taxRate: number): Cents => (l.kind === 'reserves' ? percentOf(l.amount, taxRate) - percentOf(worn(l, day), taxRate) : 0)
const left = (l: Layer, day: string, taxRate: number): Cents => l.amount - worn(l, day) - deferred(l, day, taxRate)
export const isSummed = (method: Method | undefined): boolean => method === 'full' || method === 'proportional'

/** Value of a stake at the end of a day: revaluation method (§ 301 HGB) with minority interests (§ 307), by share (§ 310), book value method (§ 312) or cost. */
export function measure(s: Stake | null, w: Worth, day: string, taxRate: number): Measure {
  if (!s) return nothing()
  if (s.method === 'cost') return { ...nothing(), value: s.value, raw: s.value, currency: s.carried }
  const of = (test: (l: Layer) => boolean, amount: (l: Layer) => Cents = (l) => left(l, day, taxRate)) => sum(s.layers.filter(test).map(amount))
  const atEquity = s.method === 'equity'
  const equity = atEquity ? w.equity + w.currency : w.equity + s.base
  const currency = atEquity ? 0 : w.currency - s.base
  const part = (amount: Cents) => percentOf(amount, s.share)
  const outside = (amount: Cents) => percentOf(amount, 100 - s.share)
  const gross = (l: Layer) => l.amount - worn(l, day)
  const result: Measure = {
    ...nothing(), goodwill: of((l) => l.kind === 'goodwill' && l.amount > 0, gross), negative: of((l) => l.kind === 'goodwill' && l.amount < 0, gross),
    reserves: of((l) => l.kind === 'reserves', gross), tax: of((l) => l.kind === 'reserves', (l) => deferred(l, day, taxRate)),
  }
  if (s.method === 'full') {
    result.minority = outside(equity + of((l) => l.owner === 'all')) + of((l) => l.owner === 'others')
    result.minorityCurrency = outside(currency)
    result.raw = equity + currency + of(() => true) - result.minority - result.minorityCurrency
    result.currency = currency - result.minorityCurrency + s.carried
  } else {
    result.raw = part(equity) + part(currency) + of(() => true)
    result.currency = part(currency) + s.carried
  }
  result.value = atEquity ? Math.max(0, result.raw) : result.raw
  return result
}

export interface Moved {
  stake: Stake | null
  was: Measure
  is: Measure
  /** Result of the sale: price less the value in the group accounts, with the currency difference that is set free (§ 308a Satz 4 HGB). */
  gain: Cents
  released: Cents
  /** Shares moved among owners: what goes to the group's equity without a result. */
  equity: Cents
  /** Of the cost of the parent, what the sold shares had cost it. */
  costSold: Cents
}
const rank: Record<Method, number> = { cost: 1, equity: 2, proportional: 3, full: 4 }
/** Less influence than before, or fewer shares: somebody else took over a part. */
export const isSale = (old: { share: number; method: Method } | null, next: { share: number; method: Method }): boolean => old !== null && rank[next.method] <= rank[old.method] && (next.share < old.share || rank[next.method] < rank[old.method])
export const isUpgrade = (old: { method: Method } | null, next: { method: Method }): boolean => old === null || rank[next.method] > rank[old.method]

/** Why a step does not follow from what was held before; null when it does. */
export function moveProblem(old: { share: number; method: Method } | null, next: { share: number; method: Method }): string | null {
  if (!old || old.share === 0) return next.share === 0 ? 'Vor diesem Tag gibt es nichts zu verkaufen.' : null
  if (next.share === 0) return null
  if (next.share === old.share && next.method === old.method) return 'An diesem Tag ändert sich weder der Anteil noch die Methode.'
  if (isUpgrade(old, next) && next.share < old.share) return 'Der Anteil sinkt, der Einfluss steigt. Tragen Sie den Verkauf und den Wechsel als zwei Schritte ein.'
  if (rank[next.method] < rank[old.method] && next.share > old.share) return 'Der Anteil steigt, der Einfluss sinkt. Tragen Sie den Kauf und den Wechsel als zwei Schritte ein.'
  return null
}

/**
 * A purchase or a sale at the start of a day; `w` is the company on the evening before. A higher method values the company anew: the shares
 * held so far count with their value in the group accounts (DRS 23, § 301 Abs. 2, § 312 Abs. 3 HGB). A lower one goes on with the group's values.
 */
export function move(old: Stake | null, m: Move, w: Worth, taxRate: number, view: ShareView): Moved {
  const eve = addDays(m.day, -1)
  const was = measure(old, w, eve, taxRate)
  const layer = (kind: Layer['kind'], amount: Cents, owner: Layer['owner']): Layer[] => (amount ? [{ kind, amount, years: kind === 'goodwill' ? m.goodwillYears : m.reserveYears, from: m.day, owner }] : [])
  /** What was paid above the value of the shares is goodwill. */
  const withGoodwill = (s: Stake): Stake => ({ ...s, layers: [...s.layers, ...layer('goodwill', was.value + m.price - measure(s, w, eve, taxRate).raw, 'group')] })
  const done = (stake: Stake | null, more: Partial<Moved> = {}): Moved => ({ stake, was, is: measure(stake, w, eve, taxRate), gain: 0, released: 0, equity: 0, costSold: 0, ...more })

  if (isUpgrade(old, m)) {
    const cost = (old?.cost ?? 0) + m.price
    const fresh: Stake = { share: m.share, method: m.method, cost, value: was.value + m.price, layers: [], base: w.currency, carried: was.currency, basis: m.day }
    if (m.method === 'cost') return done(fresh)
    return done(withGoodwill({ ...fresh, layers: layer('reserves', m.method === 'full' ? m.reserves : percentOf(m.reserves, m.share), m.method === 'full' ? 'all' : 'group') }))
  }
  const before = old!
  const bothFull = before.method === 'full' && m.method === 'full'
  if (!isSale(old, m)) {
    const more = m.share - before.share
    if (more === 0) return done(before)
    const next: Stake = { ...before, share: m.share, cost: before.cost + m.price, value: before.value + m.price }
    if (before.method === 'cost') return done(next)
    if (bothFull && view === 'capital') {
      const r = done(next)
      return { ...r, equity: r.is.value - was.value - m.price }
    }
    // The others hand over their part of a goodwill, too.
    const home = more / (100 - before.share)
    const layers = before.layers.flatMap((l): Layer[] => (l.owner === 'others' ? [{ ...l, amount: l.amount - round(l.amount * home) }, { ...l, amount: round(l.amount * home), owner: 'group' }] : [l])).filter((l) => l.amount !== 0)
    const bought = withGoodwill({ ...next, layers: [...layers, ...layer('reserves', percentOf(m.reserves, more), 'group')] })
    // Their part of the currency difference was paid for; the group's own stays as it was.
    return done({ ...bought, carried: bought.carried + was.currency - measure(bought, w, eve, taxRate).currency })
  }

  const kept = m.share / before.share
  const costSold = before.cost - round(before.cost * kept)
  if (m.share > 0 && bothFull && view === 'capital') {
    const r = done({ ...before, share: m.share, cost: before.cost - costSold }, { costSold })
    return { ...r, equity: r.is.value - was.value + m.price }
  }
  const scaled = (l: Layer): Layer[] => {
    const own = round(l.amount * (l.owner === 'all' ? m.share / 100 : kept))
    if (bothFull) return l.owner === 'group' ? [{ ...l, amount: own }, { ...l, amount: l.amount - own, owner: 'others' }] : [l]
    return l.owner === 'others' ? [] : [{ ...l, amount: own, owner: 'group' }]
  }
  const rest: Stake | null = m.share > 0 ? {
    ...before, share: m.share, method: m.method, cost: before.cost - costSold, value: round(was.value * kept),
    layers: m.method === 'cost' ? [] : before.layers.flatMap(scaled).filter((l) => l.amount !== 0), carried: isSummed(m.method) ? round(before.carried * kept) : round(was.currency * kept),
  } : null
  const r = done(rest, { costSold })
  const released = was.currency - r.is.currency
  return { ...r, released, gain: m.price - (was.value - r.is.value) + released }
}
