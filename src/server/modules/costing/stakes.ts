import { add, isEquity, type Positions, translate } from '../../../core/costing/consolidation.ts'
import { isSale, isSummed, move, type Moved, type Stake, type Worth } from '../../../core/costing/stake.ts'
import { type Span, spanValues } from '../../../core/costing/stakeYear.ts'
import { addDays, addMonths } from '../../../core/dates.ts'
import { round, sum } from '../../../core/money.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { type FiscalYear, fiscalYearAt } from '../clients/index.ts'
import { type CompanyBooks, hgbReader, rolled } from './companyBooks.ts'
import { type Group, type Member, type Step, yearEarlier } from './members.ts'

interface Sums {
  positions: Positions
  overdraft: number
}
/** Books of a whole company on a day, in its own currency and in euro. */
export interface Valued {
  fy: FiscalYear | null
  unassigned: number
  own: Sums
  euro: Sums
  /** Notes to the positions ("davon"), in euro. */
  parts: Positions
  average: number
  closing: number
  /** The rates of the year are not entered. */
  noRates: boolean
}
interface Figures {
  equity: number
  result: number
  paid: number
}
/** A purchase or sale of the year with what it did to the group. */
export interface StakeEvent extends Moved {
  step: Step
  sale: boolean
  before: Stake | null
  /** Books on the evening before, for a company that is summed before or after. */
  books: Valued | null
  worth: Worth
}
export interface StakeSpan extends Span {
  /** Books at the end and on the evening before the span; null for companies that are not summed. */
  books: Valued | null
  opening: Valued | null
}
/** What the group held in a company, up to a closing day and in the year before it. */
export interface Story {
  member: Member
  stake: Stake | null
  /** Held on the last day of the year before. */
  atStart: Stake | null
  events: StakeEvent[]
  spans: StakeSpan[]
  /** Neither figures nor books say how the company did, up to one of these days. */
  unknown: string[]
}

const under = (p: Positions, test: (id: string) => boolean) => -sum(Object.entries(p).filter(([id]) => test(id)).map(([, v]) => v)) || 0
const income = (p: Positions) => under(p, (id) => id.startsWith('guv.'))
const worthOf = (p: Positions): Worth => ({ equity: under(p, (id) => (isEquity(id) && id !== 'passiva.A.WU') || id.startsWith('guv.')), currency: under(p, (id) => id === 'passiva.A.WU') })
export const netOf = (v: Valued): number => under(v.euro.positions, (id) => isEquity(id) || id.startsWith('guv.'))
const plain = (equity: number): Worth => ({ equity, currency: 0 })

type Books = CompanyBooks & { fy: FiscalYear | null }
const reader = (m: Member) => m.books ?? hgbReader
/** § 308a HGB; the equity keeps the rate of the first purchase. */
function inEuro(m: Member, books: Books, rates: { closing: number; average: number } | null): Valued {
  const own: Sums = { positions: books.positions, overdraft: books.overdraft }
  const base = { fy: books.fy, unassigned: books.unassigned, own }
  if (m.currency === 'EUR' || !rates) return { ...base, euro: own, parts: books.parts, average: 1, closing: 1, noRates: m.currency !== 'EUR' }
  const { closing, average } = rates
  return {
    ...base, closing, average, noRates: false, euro: { positions: translate(own.positions, { closing, average, equity: m.equityRate }), overdraft: Math.round(own.overdraft / closing) },
    parts: Object.fromEntries(Object.entries(books.parts).map(([p, v]) => [p, Math.round(v / (p.startsWith('guv') ? average : closing))])),
  }
}
/** Rates for a day in the year that ends at `end` or an earlier one; `rate` is that of a day on which shares changed hands. */
function ratesOn(db: Db, m: Member, day: string, end: string, rate: number | null): { closing: number; average: number } | null {
  let year = end
  while (yearEarlier(year) >= day) year = yearEarlier(year)
  const rates = db.one<{ closing: number; average: number }>('SELECT closing, average FROM groupRates WHERE memberId = ? AND year = ?', [m.id, year])
  return rates && day !== year && rate ? { ...rates, closing: rate } : rates
}
/** Income before a day is part of the equity (§ 301 Abs. 2 HGB). */
function withoutEarly(p: Positions, early: Positions, average = 1): Positions {
  const result = { ...p }
  for (const [id, amount] of Object.entries(early)) {
    if (!id.startsWith('guv.')) continue
    add(result, id, -round(amount / average))
    add(result, 'passiva.A.IV', round(amount / average))
  }
  return result
}
/** Books on a day, null when they are empty. What was earned before the first purchase was bought with the company. */
function booksOn(db: Db, m: Member, day: string): Books | null {
  const client = getClient(db, m.clientId)
  const books = reader(m).at(db, client, day)
  if (!books || !Object.keys(books.positions).length) return null
  if (day < m.acquired) return { ...books, positions: rolled(books.positions) }
  return books.fy && m.acquired > books.fy.start ? { ...books, positions: withoutEarly(books.positions, reader(m).upTo(db, client, books.fy, addDays(m.acquired, -1)).positions) } : books
}
const valued = (db: Db, m: Member, day: string, end: string, rate: number | null = null): Valued | null => {
  const books = booksOn(db, m, day)
  return books && inEuro(m, books, ratesOn(db, m, day, end, rate))
}
/** Books of a part of the year: what the company earned before counts as equity, at the average rate of the year. */
function booksOfSpan(db: Db, m: Member, from: string, to: string, end: string, rate: number | null): Valued | null {
  const all = valued(db, m, to, end, rate)
  const early = all?.fy && from > all.fy.start ? (booksOn(db, m, addDays(from, -1))?.positions ?? {}) : {}
  return all && { ...all, own: { ...all.own, positions: withoutEarly(all.own.positions, early) }, euro: { ...all.euro, positions: withoutEarly(all.euro.positions, early, all.average) } }
}
/** Books on the evening before shares change hands. Those that begin with the purchase may carry their first entries on that very day. */
function booksBefore(db: Db, m: Member, step: Step, end: string): Valued | null {
  const eve = addDays(step.day, -1)
  const before = booksOn(db, m, eve)
  const fy = before ? null : fiscalYearAt(db, m.clientId, step.day)
  const first = fy && reader(m).upTo(db, getClient(db, m.clientId), fy, step.day)
  const books = before ?? (first && { ...first, positions: rolled(first.positions), fy })
  return books && inEuro(m, books, step.id ? ratesOn(db, m, eve, end, step.rate) : { closing: m.equityRate, average: m.equityRate })
}

const figuresOf = (db: Db, m: Member, year: string) => db.one<Figures>('SELECT equity, result, paid FROM groupFigures WHERE memberId = ? AND year = ?', [m.id, year])
/** Equity on a day; before the first year with figures it follows from that year. */
function equityOn(db: Db, m: Member, day: string, end: string): number | null {
  const own = figuresOf(db, m, day)
  if (own) return own.equity
  const books = valued(db, m, day, end)
  if (books) return netOf(books)
  const next = figuresOf(db, m, addDays(addMonths(addDays(day, 1), 12), -1))
  return next && next.equity - next.result + next.paid
}

const firstStep = (m: Member): Step => ({ id: 0, day: m.acquired, share: m.share, method: m.method, price: m.price, influence: m.influence ?? 'none', reason: m.reason, equity: m.equity, paid: 0, reserves: m.reserves, reserveYears: m.reserveYears, goodwillYears: m.goodwillYears, rate: m.equityRate })

/** Goes through the purchases and sales of a company up to `end` and gathers the year that ends there. */
export function storyOf(db: Db, group: Group, m: Member, end: string): Story {
  const yearStart = addDays(yearEarlier(end), 1)
  const steps = [firstStep(m), ...m.steps].filter((s) => s.day <= end)
  const story: Story = { member: m, stake: null, atStart: null, events: [], spans: [], unknown: [] }
  /** The company at the start of the span that is open. */
  let start = plain(m.equity)

  const worthBefore = (step: Step, before: Stake | null): Pick<StakeEvent, 'worth' | 'books'> => {
    const summed = isSummed(before?.method) || (step.share > 0 && isSummed(step.method))
    const entered = step.equity !== null && (!step.id || m.currency === 'EUR')
    const books = summed && (step.day >= yearStart || !entered) ? booksBefore(db, m, step, end) : null
    if (entered) return { worth: plain(step.equity!), books }
    if (books) return { worth: worthOf(books.euro.positions), books }
    if ((before?.method ?? 'cost') === 'cost' && (!step.share || step.method === 'cost')) return { worth: start, books }
    const equity = equityOn(db, m, addDays(step.day, -1), end)
    if (equity === null) story.unknown.push(addDays(step.day, -1))
    return { worth: equity === null ? start : plain(equity), books }
  }
  const summedSpan = (step: Step, stake: Stake, to: string, worth: Worth | null, rate: number | null): StakeSpan => {
    const fresh = step.day >= yearStart
    const from = [fresh ? step.day : yearStart, fiscalYearAt(db, m.clientId, to)?.start ?? yearStart].sort().at(-1)!
    const books = booksOfSpan(db, m, from, to, end, rate)
    const opening = fresh ? story.events.at(-1)!.books : valued(db, m, addDays(from, -1), end)
    const finish = worth ?? (books ? worthOf(books.euro.positions) : start)
    const result = books ? income(books.euro.positions) : 0
    const paid = books?.fy ? round(reader(m).distributed(db, getClient(db, m.clientId), books.fy, from, to) / books.average) : 0
    return { stake, from, to, start: fresh ? start : opening ? worthOf(opening.euro.positions) : { ...finish, equity: finish.equity - result }, end: finish, result, paid, books, opening }
  }
  const equitySpan = (step: Step, stake: Stake, to: string, worth: Worth | null, paidBefore: number): StakeSpan => {
    const from = step.day >= yearStart ? step.day : yearStart
    const eve = addDays(from, -1)
    const opening = step.day >= yearStart ? start.equity + start.currency : equityOn(db, m, eve, end)
    const earlier = story.spans.filter((s) => s.stake.method === 'equity')
    const figures = to === end ? figuresOf(db, m, end) : null
    let found: Figures | null = null
    if (figures) found = { equity: figures.equity, result: figures.result - sum(earlier.map((s) => s.result)), paid: figures.paid - sum(earlier.map((s) => s.paid)) }
    else {
      const books = valued(db, m, to, end)
      if (books?.fy) {
        const early = from > books.fy.start ? income(booksOn(db, m, eve)?.positions ?? {}) : 0
        found = { equity: worth?.equity ?? netOf(books), result: round((income(books.own.positions) - early) / books.average), paid: round(reader(m).distributed(db, getClient(db, m.clientId), books.fy, from > books.fy.start ? from : books.fy.start, to) / books.average) }
      } else if (worth && opening !== null && !story.unknown.includes(to)) {
        const paid = paidBefore - sum(earlier.map((s) => s.paid))
        found = { equity: worth.equity, result: worth.equity - opening + paid, paid }
      }
    }
    if (!found) story.unknown.push(to)
    const first = opening ?? (found ? found.equity - found.result + found.paid : start.equity)
    return { stake, from, to, start: plain(first), end: plain(found?.equity ?? first), result: found?.result ?? 0, paid: found?.paid ?? 0, books: null, opening: null }
  }
  /** Closes the span that began with `step`; `next` ends it. */
  const close = (step: Step, to: string, worth: Worth | null, next: Step | null) => {
    const { stake } = story
    if (!stake || to < yearStart) return
    const span = isSummed(stake.method) ? summedSpan(step, stake, to, worth, next?.rate ?? null)
      : stake.method === 'equity' ? equitySpan(step, stake, to, worth, next?.paid ?? 0)
        : { stake, from: step.day >= yearStart ? step.day : yearStart, to, start, end: worth ?? start, result: 0, paid: 0, books: null, opening: null }
    story.spans.push(span)
  }

  steps.forEach((step, i) => {
    const before = story.stake
    const { worth, books } = worthBefore(step, before)
    if (i) close(steps[i - 1]!, addDays(step.day, -1), worth, step)
    const moved = move(before, step, worth, group.taxRate, group.shareView)
    if (step.day >= yearStart) story.events.push({ ...moved, step, before, sale: isSale(before, step), books, worth })
    else story.atStart = moved.stake
    story.stake = moved.stake
    start = worth
  })
  if (steps.length) close(steps.at(-1)!, end, null, null)
  return story
}

/** Value at equity on the last day of the year before. */
export function openingAtEquity({ atStart, events, spans }: Story, taxRate: number): number {
  if (atStart?.method !== 'equity') return 0
  // A purchase or sale on the first day ends that value before the first span.
  return events[0] && (!spans[0] || events[0].step.day <= spans[0].from) ? events[0].was.value : spans[0] ? spanValues(spans[0], taxRate).opening.value : 0
}

/** Equity and result for the list of holdings (§ 313 Abs. 2 Nr. 4 HGB). */
export function figuresIn(db: Db, m: Member, end: string): Omit<Figures, 'paid'> | null {
  const own = figuresOf(db, m, end)
  if (own) return own
  const books = valued(db, m, end, end)
  return books?.fy ? { equity: netOf(books), result: income(books.euro.positions) } : null
}
