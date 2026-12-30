import { allocate, type Cents, sum } from '../money.ts'
import { type Asset, type AssetEvent, type DepreciationBook, schedule, type Schedule, type ScheduleOptions, type YearRow } from './depreciation.ts'
import { regularCalendar } from './years.ts'

const amounts = ['opening', 'additions', 'reduction', 'depreciation', 'special', 'writeDown', 'writeUp', 'disposed', 'closing'] as const satisfies (keyof YearRow)[]

/** Writes the significant parts of an asset off on their own and the rest by the plan itself (IAS 16.43 to 46). */
export function componentSchedule(asset: Asset, book: DepreciationBook, options: ScheduleOptions): Schedule {
  const { components = [], ...plan } = asset.books[book]!
  const cost = (plan.cost ?? asset.cost) - sum(components.map((c) => (c.from ? 0 : c.cost)))
  if (cost < 0) throw new RangeError('Die Komponenten kosten mehr als die Anlage')
  if (plan.takeover) throw new RangeError('Mit Komponenten rechnet der Plan ab der Anschaffung, ein übernommener Buchwert passt dazu nicht')
  if (new Set(components.map((c) => c.name)).size < components.length) throw new RangeError('Jede Komponente braucht einen eigenen Namen')
  const calendar = options.calendar ?? regularCalendar(options.fiscalYearStart)
  const out = asset.disposal?.date
  const events = (asset.events ?? []).filter((e) => !e.books || e.books.includes(book))
  const costs = (name?: string) => events.filter((e) => e.type === 'cost' && e.component === name)
  const parts: { asset: Asset; replaced: boolean }[] = [
    { asset: { ...asset, cost, books: { [book]: { ...plan, cost: undefined } }, events: costs() }, replaced: false },
    ...components.filter((c) => !(out && c.from && c.from > out)).map((c) => {
      const replaced = c.until !== undefined && !(out && out <= c.until)
      return { replaced, asset: { acquired: c.from ?? asset.acquired, cost: c.cost, type: asset.type, books: { [book]: { method: { kind: 'linear' as const, months: c.months }, residual: c.residual } }, events: costs(c.name), disposal: replaced ? { date: c.until!, kind: 'scrap' as const } : asset.disposal } }
    }),
  ]
  const rowsOf = (part: Asset) => schedule(part, book, options).years
  // A new value of the whole goes to the parts by their book values
  for (const event of events.filter((e): e is Extract<AssetEvent, { type: 'value' }> => e.type === 'value').toSorted((a, b) => a.date.localeCompare(b.date))) {
    const { year } = calendar.at(event.date)
    const values = parts.map((p) => rowsOf(p.asset).findLast((row) => row.year <= year)?.closing ?? 0)
    allocate(event.value, values).forEach((value, n) => (values[n] || value) && parts[n]!.asset.events!.push({ ...event, value }))
  }

  const warnings = new Set<string>()
  const lists = parts.map(({ asset: part, replaced }) => {
    const s = schedule(part, book, options)
    s.warnings.forEach((x) => warnings.add(x))
    // What a replaced part was still worth is a loss of the year (IAS 16.70, 16.71)
    return s.years.map((row) => (replaced && row.disposed ? { ...row, disposed: 0, writeDown: row.writeDown + row.disposed } : row))
  })
  const all = new Set(lists.flat().map((row) => row.year))
  const nothing = Object.fromEntries(amounts.map((key) => [key, 0])) as Pick<YearRow, (typeof amounts)[number]>
  /** A part at its residual value stays until the asset leaves. */
  const held = lists.flatMap((rows) => {
    const end = rows.at(-1)!
    return end.closing ? [...all].filter((year) => year > end.year).map((year): YearRow => ({ ...end, ...nothing, year, opening: end.closing, closing: end.closing, months: [] })) : []
  })
  const years = new Map<number, YearRow>()
  const months = new Map<number, Map<string, Cents>>()
  for (const row of [...lists.flat(), ...held]) {
    const whole = years.get(row.year) ?? { ...row, ...nothing, method: 'Komponenten' }
    for (const key of amounts) whole[key] += row[key]
    if (row.from < whole.from) whole.from = row.from
    if (row.to > whole.to) whole.to = row.to
    years.set(row.year, whole)
    const list = months.get(row.year) ?? new Map<string, Cents>()
    for (const m of row.months) list.set(m.month, (list.get(m.month) ?? 0) + m.depreciation)
    months.set(row.year, list)
  }
  const list = [...years.values()].sort((a, b) => a.year - b.year)
  for (const row of list) {
    let value = row.opening + row.additions - row.reduction
    row.months = [...months.get(row.year)!].sort(([a], [b]) => a.localeCompare(b)).map(([month, depreciation]) => ({ month, depreciation, value: (value -= depreciation) }))
    const end = row.months.at(-1)
    if (end) end.value = row.closing
  }
  const disposed = sum(list.map((r) => r.disposed))
  return {
    book, years: list, total: sum(list.map((r) => r.depreciation + r.writeDown - r.writeUp)), warnings: [...warnings],
    ...(asset.disposal ? { disposal: { date: asset.disposal.date, bookValue: disposed, proceeds: asset.disposal.proceeds ?? 0, gain: (asset.disposal.proceeds ?? 0) - disposed } } : {}),
  }
}

export interface RevaluationEffect {
  /** Other comprehensive income and profit or loss of the step. */
  equity: Cents
  profit: Cents
  /** Revaluation surplus after it. */
  surplus: Cents
}
/** Where changes of value go, as [before, after] in order: gains to the surplus, losses first against it, gains first against an earlier loss (IAS 16.39, 16.40, 36.119, 36.120). */
export function revaluationEffects(steps: [before: Cents, after: Cents][]): RevaluationEffect[] {
  let surplus = 0
  let lost = 0
  return steps.map(([before, after]) => {
    const change = after - before
    const profit = change > 0 ? Math.min(lost, change) : Math.min(0, change + surplus)
    const equity = change - profit
    lost -= profit
    surplus += equity
    return { equity, profit, surplus }
  })
}
