/** Samples that can be drawn again: the seed decides, not the clock. */

export function randomFrom(seed: number): () => number {
  let state = seed | 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface Item {
  id: number
  /** Cents, always positive. */
  amount: number
}

/** `size` different items, each with the same chance (Fisher-Yates on the ids in order). */
export function randomSample<T extends Item>(items: T[], size: number, seed: number): T[] {
  const pool = [...items].sort((a, b) => a.id - b.id)
  const next = randomFrom(seed)
  const count = Math.min(size, pool.length)
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(next() * (pool.length - i))
    ;[pool[i], pool[j]] = [pool[j]!, pool[i]!]
  }
  return pool.slice(0, count).sort((a, b) => a.id - b.id)
}

/** Largest expected number of errors that still fits to `found` errors at this confidence (Poisson). 95 % and no error: 3.00. */
export function poissonLimit(confidence: number, found: number): number {
  const chance = (rate: number) => {
    let term = Math.exp(-rate)
    let sum = term
    for (let k = 1; k <= found; k++) sum += term *= rate / k
    return sum
  }
  let [low, high] = [0, 40 + found * 4]
  for (let i = 0; i < 80; i++) {
    const middle = (low + high) / 2
    if (chance(middle) > 1 - confidence) low = middle
    else high = middle
  }
  return (low + high) / 2
}

export interface UnitPlan {
  /** Every so many euros of the population one euro is drawn. */
  interval: number
  size: number
  total: number
}
/** Monetary unit sampling: the tolerable error decides the step through the population. */
export function unitPlan(total: number, tolerable: number, confidence: number, expected = 0): UnitPlan {
  const room = tolerable - expected * 1.6
  const interval = Math.max(1, Math.floor(room / poissonLimit(confidence, 0)))
  return { interval, total, size: Math.ceil(total / interval) }
}
export interface Hit<T> {
  item: T
  /** Larger than the step: looked at for certain. */
  certain: boolean
  hits: number
}
/** Walks through the added-up amounts from a random start; large amounts are hit more often, those above the step always. */
export function unitSample<T extends Item>(items: T[], interval: number, seed: number): Hit<T>[] {
  const pool = [...items].filter((i) => i.amount > 0).sort((a, b) => a.id - b.id)
  let next = Math.floor(randomFrom(seed)() * interval)
  let passed = 0
  const hits: Hit<T>[] = []
  for (const item of pool) {
    let count = 0
    while (next < passed + item.amount) (count++, (next += interval))
    passed += item.amount
    if (count) hits.push({ item, hits: count, certain: item.amount >= interval })
  }
  return hits
}

export interface Checked {
  /** Book value and audited value in cents. */
  book: number
  audited: number
  certain?: boolean
}
export interface Projection {
  errors: number
  /** Error found in the sample itself. */
  known: number
  /** Error carried over to the whole population. */
  likely: number
  /** With the chosen confidence the error is not larger than this. */
  upper: number
}
/** Overstatement in the population, from the share of each item that is wrong. */
export function projectUnits(checked: Checked[], interval: number, confidence: number): Projection {
  const wrong = checked.filter((c) => c.audited !== c.book)
  const certain = wrong.filter((c) => c.certain ?? c.book >= interval).reduce((n, c) => n + (c.book - c.audited), 0)
  const shares = wrong.filter((c) => !(c.certain ?? c.book >= interval)).map((c) => (c.book - c.audited) / c.book)
  const projected = shares.map((s) => s * interval)
  const over = shares.filter((s) => s > 0).sort((a, b) => b - a)
  const base = poissonLimit(confidence, 0) * interval
  // Largest share first, each with the step of the factor beyond one.
  const extra = over.reduce((n, share, i) => n + share * interval * (poissonLimit(confidence, i + 1) - poissonLimit(confidence, i) - 1), 0)
  const likely = certain + projected.reduce((a, b) => a + b, 0)
  return { errors: wrong.length, known: wrong.reduce((n, c) => n + (c.book - c.audited), 0), likely: Math.round(likely), upper: Math.round(certain + over.reduce((n, s) => n + s * interval, 0) + base + extra) }
}
/** Same for a random sample, by the share of the value (ratio estimate). */
export function projectRandom(checked: Checked[], total: number): Pick<Projection, 'errors' | 'known' | 'likely'> {
  const known = checked.reduce((n, c) => n + (c.book - c.audited), 0)
  const book = checked.reduce((n, c) => n + c.book, 0)
  return { errors: checked.filter((c) => c.audited !== c.book).length, known, likely: book ? Math.round((known / book) * total) : 0 }
}

export interface Layer {
  from: number
  /** null: no upper end. */
  to: number | null
  count: number
  total: number
  /** Items to draw. */
  size: number
  /** Every item is looked at. */
  all: boolean
}
/** Layers by value. From the last limit on everything is looked at; `size` items are shared among the others by the money in them. */
export function layersOf(items: Item[], limits: number[], size: number): Layer[] {
  const layers = limits.map((from, i): Layer => {
    const to = limits[i + 1] ?? null
    const own = items.filter((x) => x.amount >= from && (to === null || x.amount < to))
    const last = to === null
    return { from, to, count: own.length, total: own.reduce((n, x) => n + x.amount, 0), size: last ? own.length : 0, all: last }
  }).filter((l) => l.count)
  let left = size
  let open = layers.filter((l) => !l.all)
  // A layer with fewer items than its share is taken whole; the rest goes to the others.
  for (let small: Layer[]; open.length; open = open.filter((l) => !l.all)) {
    const sum = open.reduce((n, l) => n + l.total, 0)
    small = open.filter((l) => (left * l.total) / sum >= l.count)
    if (!small.length) break
    for (const l of small) (Object.assign(l, { size: l.count, all: true }), (left -= l.count))
  }
  const sum = open.reduce((n, l) => n + l.total, 0)
  const shares = open.map((l) => ({ l, exact: (Math.max(left, 0) * l.total) / sum }))
  for (const { l, exact } of shares) l.size = Math.max(1, Math.floor(exact))
  const rest = left - open.reduce((n, l) => n + l.size, 0)
  for (const { l } of shares.sort((a, b) => (b.exact % 1) - (a.exact % 1)).slice(0, Math.max(0, rest))) l.size++
  return layers
}
/** Draws in each layer with the same chance for each of its items. */
export function layerSample<T extends Item>(items: T[], layers: Layer[], seed: number): (Hit<T> & { layer: number })[] {
  return layers.flatMap((l, layer) => randomSample(items.filter((x) => x.amount >= l.from && (l.to === null || x.amount < l.to)), l.size, seed + layer).map((item) => ({ item, hits: 1, certain: l.all, layer })))
}
export function projectLayers(checked: (Checked & { layer: number })[], layers: Pick<Layer, 'total'>[]): Pick<Projection, 'errors' | 'known' | 'likely'> {
  const parts = layers.map((l, n) => projectRandom(checked.filter((c) => c.layer === n), l.total))
  const sum = (key: 'errors' | 'known' | 'likely') => parts.reduce((n, p) => n + p[key], 0)
  return { errors: sum('errors'), known: sum('known'), likely: sum('likely') }
}
