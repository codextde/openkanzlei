import { today, year as yearOf } from '../../../core/dates.ts'
import { allocate, sum } from '../../../core/money.ts'
import { type SaleEvent, travelShare, type TripMargin, tripMargin } from '../../../core/vat/margin.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { accountOf, entriesFrom, receipts, reconcile, type Role, type Wanted } from './books.ts'

export interface Trip {
  id: number
  clientId: number
  number: string
  name: string
  startsOn: string
  endsOn: string
  /** Planned price of the whole trip, tax included. */
  price: number
  /** How the price is split between own services and those of others (Abschnitt 25.3 Abs. 2 UStAE). */
  ownBy: 'none' | 'prices' | 'costs'
  own: number
  foreignPart: number
  /** Rate of the own services; 0 when they are not taxable in Germany. */
  ownRate: number
  note: string | null
}
export interface Cost {
  id: number
  tripId: number
  /** Bought for this booking alone; null: for all, split by heads. */
  bookingId: number | null
  kind: 'transport' | 'lodging' | 'meals' | 'guide' | 'other'
  supplier: string
  planned: number
  /** What it cost in the end; null while only planned. */
  amount: number | null
  /** Percent supplied outside of the EU. */
  outside: number
  date: string | null
  contra: string | null
  doc1: string | null
  documentId: number | null
}
export interface Booking {
  id: number
  tripId: number
  kind: 'sale' | 'credit' | 'cancel'
  bookingId: number | null
  date: string
  price: number
  persons: number | null
  buyer: string | null
  contra: string | null
  doc1: string | null
  docId: number | null
  /** The one who gets the supply: several bookings of the same customer are one (§ 25 Abs. 1 Satz 3 UStG). */
  customer: string
}
export const getTrips = (db: Db, clientId: number, where = '1', params: (string | number)[] = []): Trip[] => db.all<Trip>(`SELECT * FROM marginTrips WHERE clientId = ? AND ${where} ORDER BY endsOn, id`, [clientId, ...params])
export const costsOf = (db: Db, tripId: number): Cost[] => db.all<Cost>('SELECT * FROM marginTripCosts WHERE tripId = ? ORDER BY id', [tripId])
export const bookingsOf = (db: Db, tripId: number): Booking[] =>
  db.all<Booking>(
    `SELECT b.*, COALESCE(p.account || ' ' || lower(COALESCE(b.buyer, p.name)), 'booking ' || COALESCE(b.bookingId, b.id)) AS customer FROM marginBookings b LEFT JOIN salesDocs d ON d.id = b.docId
       LEFT JOIN partners p ON p.clientId = b.clientId AND (p.id = d.partnerId OR (b.docId IS NULL AND p.account = b.contra)) WHERE b.tripId = ? ORDER BY b.date, b.id`,
    [tripId],
  )

/** On a cash basis with tax on receipt nothing waits: the invoice stands on the revenue account at once. */
export const waits = (client: Client): boolean => client.profitMethod === 'bilanz' || client.vatMethod === 'soll'
/** Services with own means and the costs of others; by costs both follow from what was spent. */
const ownOf = (t: Trip, costs: number) => (t.ownBy === 'none' || t.own === 0 ? null : { own: t.own, foreign: t.ownBy === 'costs' ? costs : t.foreignPart })
/** The margin of the whole trip as planned. */
export const plannedMargin = (t: Trip, costs: Cost[]): TripMargin =>
  tripMargin({ price: t.price, own: ownOf(t, sum(costs.map((c) => c.planned))), costs: costs.map((c) => ({ amount: c.planned, outside: c.outside })) })

export interface Buyer {
  bookings: number[]
  price: number
  persons: number
  received: number
}
/** Bookings that still stand, added up by customer. */
export function buyersOf(bookings: { id: number; customer: string; price: number; persons: number | null; received?: number }[]): Buyer[] {
  return [...Map.groupBy(bookings.filter((b) => b.price > 0), (b) => b.customer).values()].map((own) => ({ bookings: own.map((b) => b.id), price: sum(own.map((b) => b.price)), persons: Math.max(1, sum(own.map((b) => b.persons ?? 1))), received: sum(own.map((b) => Math.min(b.received ?? 0, b.price))) }))
}
/**
 * The margin of each customer: what he pays without what was bought for him alone and his share of the other costs, by heads. One below cost
 * counts as 0 and lowers the margin of nobody else (Abschnitt 25.3 Abs. 1 Beispiel 1 Satz 5 und 6 UStAE).
 */
export function marginsBy(t: Trip, costs: Cost[], buyers: Buyer[]): TripMargin[] {
  const heads = buyers.map((b) => b.persons)
  const amounts = costs.map((c) => c.amount ?? c.planned)
  const shares = costs.map((c, k) => (c.bookingId ? buyers.map((b) => (b.bookings.includes(c.bookingId!) ? amounts[k]! : 0)) : allocate(amounts[k]!, heads)))
  const ownShares = t.ownBy === 'costs' && costs.some((c) => c.bookingId) ? allocate(t.own, heads) : null
  return buyers.map((b, i) => {
    const mine = costs.map((c, k) => ({ amount: shares[k]![i]!, outside: c.outside }))
    return tripMargin({ price: b.price, own: ownShares ? { own: ownShares[i]!, foreign: sum(mine.map((c) => c.amount)) } : ownOf(t, sum(amounts)), costs: mine })
  })
}

type Bucket = 'rest' | 'taxable' | 'free' | 'own' | 'advance' | 'advanceTaxable' | 'advanceOwn'
type State = Record<Bucket, number>
const nothing: State = { rest: 0, taxable: 0, free: 0, own: 0, advance: 0, advanceTaxable: 0, advanceOwn: 0 }

export interface TripStep {
  key: string
  date: string
  change: State
}
/**
 * What stands where after each event. Before the trip only money counts, with its share of the planned taxable margin (§ 13 Abs. 1 Nr. 1
 * Buchst. a Satz 4 UStG, Abschnitt 25.3 Abs. 5 UStAE); with the end of the trip the whole price and the real margin.
 */
export function tripSteps(db: Db, client: Client, t: Trip, costs = costsOf(db, t.id), rows = bookingsOf(db, t.id)): TripStep[] {
  const plan = plannedMargin(t, costs)
  const liability = client.profitMethod === 'bilanz'
  const onReceipt = client.vatMethod === 'ist'
  const sales = new Map(rows.filter((r) => r.kind === 'sale').map((r) => [r.id, r]))
  const events: (SaleEvent & { booking: number })[] = [...sales.values()].flatMap((r) => {
    const later = rows.filter((x) => x.bookingId === r.id)
    const doc = r.docId ? (db.value<number>("SELECT SUM(price) FROM marginBookings WHERE docId = ? AND kind = 'sale'", [r.docId]) ?? 0) : r.price
    const entries = entriesFrom(db, client, r.docId ? `invoice:${r.docId}` : `margin:booking:${r.id}:book`)
    return [...[r, ...later].map((x) => ({ key: `price:${x.id}`, date: x.date, price: x.price })), ...receipts(db, client, entries, doc ? r.price / doc : 0)].map((e) => ({ ...e, booking: r.id }))
  })
  const done: typeof events = t.endsOn <= today() ? [{ key: 'done', date: t.endsOn, booking: 0 }] : []
  const order = (e: SaleEvent) => (e.price !== undefined ? 0 : e.key === 'done' ? 2 : 1)
  const state = new Map<number, { price: number; received: number }>()
  let over = false
  let before = nothing
  return [...events, ...done].sort((a, b) => a.date.localeCompare(b.date) || order(a) - order(b)).map((e) => {
    const own = state.get(e.booking) ?? { price: 0, received: 0 }
    state.set(e.booking, { price: own.price + (e.price ?? 0), received: own.received + (e.received ?? 0) })
    over ||= e.key === 'done'
    const all = [...state.values()]
    const now = { ...nothing }
    // Money of a cancelled booking stays taxed as a down payment until it goes back (Satz 9).
    const held = sum(all.filter((s) => !over || s.price <= 0).map((s) => s.received))
    const [ownPart, taxable] = [travelShare(plan.ownPart, held, t.price), travelShare(plan.taxable, held, t.price)]
    now[liability ? 'advanceOwn' : 'own'] += ownPart
    now[liability ? 'advanceTaxable' : 'taxable'] += taxable
    now[liability ? 'advance' : 'rest'] += held - ownPart - taxable
    if (over) {
      const buyers = buyersOf([...state].flatMap(([id, s]) => (id ? [{ ...sales.get(id)!, ...s }] : [])))
      marginsBy(t, costs, buyers).forEach((m, i) => {
        const { price, received } = buyers[i]!
        const part = (x: number) => (onReceipt ? travelShare(x, received, price) : x)
        const real = { own: part(m.ownPart), taxable: part(m.taxable), free: part(m.free) }
        now.own += real.own
        now.taxable += real.taxable
        now.free += real.free
        now.rest += price - real.own - real.taxable - real.free
      })
    }
    const change = Object.fromEntries((Object.keys(nothing) as Bucket[]).map((k) => [k, now[k] - before[k]])) as State
    before = now
    return { key: e.key, date: e.date, change }
  }).filter((s) => Object.values(s.change).some((v) => v !== 0))
}

const roles = (t: Trip): Record<Bucket, Role> => ({
  rest: 'plain', taxable: 'taxed', free: 'free', own: t.ownRate === 19 ? 'sales19' : t.ownRate === 7 ? 'sales7' : 'abroad',
  advance: 'advance', advanceTaxable: 'advance19', advanceOwn: t.ownRate === 19 ? 'advance19' : t.ownRate === 7 ? 'advance7' : 'advance',
})

const busy = new Set<number>()
/** Books what follows from a trip: costs, tax on down payments, the margin when it is over. A second run changes nothing. */
export function settleTrip(db: Db, client: Client, tripId: number, userId: number | null): void {
  if (busy.has(tripId)) return
  busy.add(tripId)
  try {
    db.tx(() => {
      const t = getTrips(db, client.id, 'id = ?', [tripId])[0]!
      const nr = accountOf(db, client)
      const [costs, rows] = [costsOf(db, t.id), bookingsOf(db, t.id)]
      const from = nr(waits(client) ? 'clearing' : 'plain')
      const over = t.endsOn <= today()
      // Costs before the end of the trip are down payments of our own; they become an expense when it is over.
      const early = costs.filter((c) => c.contra && c.date && c.amount && client.profitMethod === 'bilanz' && c.date < t.endsOn)
      const books: Wanted[] = [
        ...costs.flatMap((c) => (c.contra && c.date && c.amount ? [{ origin: `margin:cost:${c.id}:book`, date: c.date, amount: c.amount, account: nr(early.includes(c) ? 'prepaid' : 'services'), contra: c.contra, doc1: c.doc1, documentId: c.documentId, text: `${c.supplier} ${t.number}` }] : [])),
        ...(over ? early.map((c) => ({ origin: `margin:cost:${c.id}:done`, date: t.endsOn, amount: c.amount!, account: nr('services'), contra: nr('prepaid'), text: `${c.supplier} ${t.number}` })) : []),
        ...rows.flatMap((r) => (r.contra ? [{ origin: `margin:booking:${r.id}:book`, date: r.date, amount: r.price, account: r.contra, contra: from, doc1: r.doc1, serviceDate: t.endsOn, reversal: r.kind === 'cancel', text: `Reise ${t.number} ${t.name}` }] : [])),
      ]
      reconcile(db, client, [...costs.map((c) => `margin:cost:${c.id}:`), ...rows.map((r) => `margin:booking:${r.id}:`)], books, userId)
      if (client.vatMethod === 'none') return
      const role = roles(t)
      const wanted = tripSteps(db, client, t, costs, rows).flatMap((s) => (Object.keys(s.change) as Bucket[]).flatMap((b): Wanted[] => {
        const target = nr(role[b])
        return s.change[b] === 0 || target === from ? [] : [{ origin: `margin:trip:${t.id}:${s.key}:${b}`, date: s.date, amount: s.change[b], account: from, contra: target, text: `Reise ${t.number} ${s.key.startsWith('paid') || s.key.startsWith('back') ? 'Anzahlung' : t.name}` }]
      }))
      // A margin that becomes known later is corrected when it is known (Abschnitt 25.3 Abs. 5 Satz 7 UStAE).
      reconcile(db, client, [`margin:trip:${t.id}:`], wanted, userId, 'known')
    })
  } finally {
    busy.delete(tripId)
  }
}

/** Trips that ended since they were last booked. */
export const dueTrips = (db: Db, clientId: number, day: string): number[] =>
  db.all<{ id: number }>("SELECT t.id FROM marginTrips t WHERE t.clientId = ? AND t.endsOn <= ? AND EXISTS (SELECT 1 FROM marginBookings b WHERE b.tripId = t.id) AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.clientId = t.clientId AND e.origin LIKE 'margin:trip:' || t.id || ':done:%')", [clientId, day]).map((r) => r.id)
export const tripYear = (t: Pick<Trip, 'endsOn'>): number => yearOf(t.endsOn)
