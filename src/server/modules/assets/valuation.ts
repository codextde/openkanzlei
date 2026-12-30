import { componentSchedule } from '../../../core/assets/components.ts'
import { type Asset as EngineAsset, type AssetEvent, type BookPlan, type Method, schedule, type Schedule } from '../../../core/assets/depreciation.ts'
import type { FiscalCalendar } from '../../../core/assets/years.ts'
import { addMonths, endOfMonth } from '../../../core/dates.ts'
import { allocate, type Cents, sum } from '../../../core/money.ts'
import { AppError } from '../../module.ts'
import type { Asset, AssetBook, Plan } from './types.ts'

/** Depreciation of one month; `up` is income. */
export interface MonthFlow {
  plan: Cents
  special: Cents
  down: Cents
  up: Cents
}
export type Flow = Map<string, MonthFlow>
export interface CostMove {
  date: string
  amount: Cents
  /** § 7g Abs. 2 EStG lowers the cost in the tax book. */
  reduction?: boolean
}
/** Everything about the value of one asset in one book, without the parts that were cut off. */
export interface Track {
  asset: Asset
  book: AssetBook
  plan: Plan
  calendar: FiscalCalendar
  moves: CostMove[]
  flow: Flow
  /** Day the asset leaves the schedule: disposal, or the end of a pool or low-value asset. */
  gone: string | null
  methods: Map<number, string>
  warnings: string[]
}
export interface TrackOptions {
  calendar: FiscalCalendar
  lowValueGone?: boolean
}

export function planOf(asset: Asset, book: AssetBook): { plan: Plan; own: AssetBook } {
  const plan = asset.plans[book] ?? asset.defaults[book]
  if (plan) return { plan, own: book }
  // Goodwill is tested, not written off (IFRS 3.B63, IAS 36.90)
  if (book === 'ifrs' && asset.type === 'goodwill') return { plan: { method: { kind: 'none' } }, own: book }
  if (asset.plans.hgb) return { plan: asset.plans.hgb, own: 'hgb' }
  if (asset.plans.tax) return { plan: asset.plans.tax, own: 'tax' }
  return { plan: { method: { kind: 'none' } }, own: book }
}
export const methodOf = (asset: Asset, book: AssetBook): Method['kind'] => (asset.state === 'construction' ? 'none' : planOf(asset, book).plan.method.kind)

export const completionOf = (asset: Asset): string | null => asset.events.findLast((e) => e.type === 'complete')?.date ?? null
/** Day the depreciation starts from: completion, otherwise purchase. */
export const inServiceSince = (asset: Asset): string => completionOf(asset) ?? asset.acquired

/** Account on a day; `after` counts transfers of the same day. */
export function accountAt(asset: Asset, date: string, after: boolean): string {
  let account = asset.account
  for (const e of asset.events.toReversed()) if ((e.type === 'transfer' || e.type === 'complete') && e.data.from && (after ? e.date > date : e.date >= date)) account = e.data.from
  return account
}
/** Cost centre and place in a month, for bookings of the past. */
export function costCenterAt(asset: Asset, date: string): Pick<Asset, 'cost1' | 'cost2'> {
  const later = asset.events.find((e) => e.type === 'place' && e.date > date && e.data.before)
  return later ? { cost1: later.data.before!.cost1 ?? null, cost2: later.data.before!.cost2 ?? null } : asset
}

const eventsOf = (asset: Asset, book: AssetBook) => asset.events.filter((e) => !e.data.books || e.data.books.includes(book))

function costMoves(asset: Asset, book: AssetBook): CostMove[] {
  const { plan } = planOf(asset, book)
  const moves: CostMove[] = [{ date: asset.acquired, amount: plan.cost ?? asset.cost }]
  if (plan.reduction) moves.push({ date: inServiceSince(asset), amount: -plan.reduction, reduction: true })
  for (const c of plan.components ?? []) if (c.from) moves.push({ date: c.from, amount: c.cost })
  for (const e of eventsOf(asset, book)) if (e.type === 'cost') moves.push({ date: e.date, amount: e.amount })
  for (const part of asset.parts) moves.push(...costMoves(part, book).map((m) => ({ ...m, amount: -m.amount })))
  return moves.sort((a, b) => a.date.localeCompare(b.date))
}

type Exit = Pick<Asset, 'disposalDate' | 'disposalMonth'>

/** The asset for the engine, as if nothing had been cut off. */
function engineSchedule(asset: Asset, book: AssetBook, calendar: FiscalCalendar, exit: Exit, events: AssetEvent[]): Schedule {
  const { plan, own } = planOf(asset, book)
  const { takeover, model: _, ...rest } = plan
  const completed = completionOf(asset)
  const during = completed ? events.filter((e) => e.type === 'cost' && e.date <= completed) : []
  const cost = (plan.cost ?? asset.cost) + sum(during.map((e) => (e.type === 'cost' ? e.amount : 0)))
  const input: EngineAsset = {
    acquired: completed ?? asset.acquired, cost, type: asset.type,
    events: events.filter((e) => !during.includes(e)).map(({ books: _books, ...e }) => e),
    books: {}, ...(exit.disposalDate ? { disposal: { date: exit.disposalDate, kind: 'scrap' } } : {}),
  }
  const bookPlan: BookPlan = { ...rest, cost, ...(takeover && asset.takeoverDate ? { takeover: { date: asset.takeoverDate, ...takeover } } : {}) }
  // Without a rate the legal maximum counts, which only the tax book knows
  const key = plan.method.kind === 'declining' && plan.method.rate === undefined ? 'tax' : own
  return (rest.components?.length ? componentSchedule : schedule)({ ...input, books: { [key]: bookPlan } }, key, { calendar, disposalMonth: exit.disposalMonth ?? 'completed' })
}

function toFlow(s: Schedule, exit: Exit): Flow {
  const flow: Flow = new Map()
  for (const y of s.years) {
    const { disposalDate: out, disposalMonth } = exit
    const partial = out !== null && y.to === out && disposalMonth !== 'full' && out !== endOfMonth(out) ? 1 : 0
    const special = allocate(y.special, Array.from({ length: Math.max(1, y.months.length - partial) }, () => 1))
    y.months.forEach((m, i) => flow.set(m.month, { special: special[i] ?? 0, plan: m.depreciation - (special[i] ?? 0), down: 0, up: 0 }))
    if (y.writeDown || y.writeUp) Object.assign(flow.get(y.months.at(-1)!.month)!, { down: y.writeDown, up: y.writeUp })
  }
  return flow
}

const engineEvents = (asset: Asset, book: AssetBook): AssetEvent[] =>
  eventsOf(asset, book).flatMap((e): AssetEvent[] =>
    e.type === 'cost' ? [{ type: 'cost', date: e.date, amount: e.amount }] : e.type === 'life' ? [{ type: 'cost', date: e.date, amount: 0, monthsLeft: e.data.monthsLeft!, component: e.data.component }] : e.type === 'value' ? [{ type: 'value', date: e.date, value: e.data.value!, free: e.data.free }] : [])

function fullFlow(asset: Asset, book: AssetBook, calendar: FiscalCalendar, exit: Exit, events: AssetEvent[]): { flow: Flow; schedule: Schedule } {
  const result = engineSchedule(asset, book, calendar, exit, events)
  const flow = toFlow(result, exit)
  const { plan } = planOf(asset, book)
  if (asset.takeoverDate && plan.takeover) {
    const cost = sum(costMoves({ ...asset, parts: [] }, book).filter((m) => m.date < asset.takeoverDate!).map((m) => m.amount))
    flow.set(addMonths(asset.takeoverDate, -1).slice(0, 7), { plan: cost - plan.takeover.value, special: 0, down: 0, up: 0 })
  }
  return { flow, schedule: result }
}

const total = (flow: Flow, until: string) => sum([...flow].filter(([m]) => m <= until).map(([, f]) => f.plan + f.special + f.down - f.up))

export function trackOf(asset: Asset, book: AssetBook, options: TrackOptions): Track {
  const { calendar } = options
  const { plan } = planOf(asset, book)
  try {
    // A part that was cut off keeps running inside the plan of the rest, so that both always add up to the plan of the whole
    const lives = engineEvents(asset, book).filter((e) => e.type === 'cost' && e.monthsLeft !== undefined)
    const shadows = asset.parts.map((part) => {
      const events = [...engineEvents(part, book), ...lives.filter((e) => e.date > part.splitDate!)]
      return { cost: costMoves({ ...part, parts: [] }, book), flow: fullFlow(part, book, calendar, asset, events).flow }
    })
    const events = engineEvents(asset, book).map((e): AssetEvent => {
      if (e.type !== 'value') return e
      const end = calendar.at(e.date).to
      const cut = asset.parts.map((part, i) => (part.splitDate! <= e.date ? sum(shadows[i]!.cost.filter((m) => m.date <= end).map((m) => m.amount)) - total(shadows[i]!.flow, end.slice(0, 7)) : 0))
      return { ...e, value: e.value + sum(cut) }
    })
    const { flow, schedule: s } = fullFlow(asset, book, calendar, asset, events)
    for (const shadow of shadows)
      for (const [key, f] of shadow.flow) {
        const row = flow.get(key) ?? { plan: 0, special: 0, down: 0, up: 0 }
        flow.set(key, { plan: row.plan - f.plan, special: row.special - f.special, down: row.down - f.down, up: row.up - f.up })
      }
    const kind = methodOf(asset, book)
    const first = calendar.at(inServiceSince(asset))
    const writtenOff = options.lowValueGone === false ? null : kind === 'immediate' ? first.to : kind === 'pool' ? calendar.shift(first, 4).to : null
    const gone = kind === 'pool' ? writtenOff : [asset.disposalDate, writtenOff].filter((d): d is string => d !== null).sort()[0] ?? null
    return {
      asset, book, plan, calendar, flow, gone,
      moves: costMoves(asset, book),
      methods: new Map(s.years.map((y) => [y.year, y.method])),
      warnings: s.warnings,
    }
  } catch (error) {
    if (error instanceof RangeError) throw new AppError(`Anlage ${asset.number} ${asset.name}: ${error.message}.`, 'plans')
    throw error
  }
}

/** Cost of the card with everything that came later. */
export const fullCost = (asset: Pick<Asset, 'cost' | 'events'>): Cents => asset.cost + sum(asset.events.filter((e) => e.type === 'cost').map((e) => e.amount))
export const costAt = (t: Track, date: string): Cents => (t.gone && t.gone <= date ? 0 : sum(t.moves.filter((m) => m.date <= date).map((m) => m.amount)))
/** Book value at the end of the month of `date`; nothing after the asset has left. */
export const valueAt = (t: Track, date: string): Cents => (t.gone && t.gone <= date ? 0 : sum(t.moves.filter((m) => m.date <= date).map((m) => m.amount)) - total(t.flow, date.slice(0, 7)))
/** Book value right before a fiscal year; one that starts within a month has that month to itself. */
export const valueBefore = (t: Track, from: string): Cents => (t.gone && t.gone < from ? 0 : sum(t.moves.filter((m) => m.date < from).map((m) => m.amount)) - total(t.flow, addMonths(from, -1).slice(0, 7)))
/** Book value on the day the asset left. */
export const valueOut = (t: Track): Cents => sum(t.moves.map((m) => m.amount)) - total(t.flow, '9999-12')

/** Depreciation of a period by kind. */
export function flowBetween(t: Track, from: string, to: string): MonthFlow {
  const result: MonthFlow = { plan: 0, special: 0, down: 0, up: 0 }
  for (const [key, f] of t.flow) if (key >= from.slice(0, 7) && key <= to.slice(0, 7)) for (const k of Object.keys(result) as (keyof MonthFlow)[]) result[k] += f[k]
  return result
}

export interface PlanYear extends MonthFlow {
  year: number
  name: string
  from: string
  to: string
  opening: Cents
  additions: Cents
  reduction: Cents
  disposed: Cents
  closing: Cents
  method: string
}

/** The whole plan by fiscal year; `until` for assets without an end. */
export function planYears(t: Track, until: number): PlanYear[] {
  const months = [...t.flow.keys()].sort()
  const lastFlow = months.findLast((m) => t.flow.get(m)!.plan !== 0 || t.flow.get(m)!.special !== 0)
  const first = t.calendar.at(t.asset.takeoverDate ?? t.asset.acquired)
  const last = t.gone ? t.calendar.at(t.gone).year : Math.max(first.year, lastFlow ? t.calendar.at(`${lastFlow}-01`).year : 0, methodOf(t.asset, t.book) === 'none' ? until : 0)
  const rows: PlanYear[] = []
  for (let p = first; p.year <= last; p = t.calendar.shift(p, 1)) {
    const { year, name, from, to } = p
    const inside = t.moves.filter((m) => m.date >= from && m.date <= to)
    const flow = flowBetween(t, from, to)
    const opening = valueBefore(t, from)
    const additions = sum(inside.filter((m) => !m.reduction).map((m) => m.amount))
    const reduction = -sum(inside.filter((m) => m.reduction).map((m) => m.amount)) || 0
    const before = opening + additions - reduction - flow.plan - flow.special - flow.down + flow.up
    const left = t.gone !== null && t.gone <= to
    rows.push({ year, name, from, to, opening, additions, reduction, ...flow, disposed: left ? before : 0, closing: left ? 0 : before, method: t.methods.get(year) ?? '' })
  }
  return rows
}
