import { z } from 'zod'
import { formatDate, today, year as yearOf } from '../../../core/dates.ts'
import { marginOf, type TripMargin } from '../../../core/vat/margin.ts'
import { sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, zCents, zDate, zId } from '../../module.ts'
import { checkContra, getItem } from './goods.ts'
import { deliveredGoods, settleGoods } from './goodsTax.ts'
import { type Booking, bookingsOf, type Buyer, buyersOf, type Cost, costsOf, dueTrips, getTrips, marginsBy, plannedMargin, settleTrip, type Trip } from './tripsTax.ts'

const text = (max: number) => z.string().trim().max(max).nullable().default(null)
export const zTrip = z.object({
  number: z.string().trim().max(40).default(''), name: z.string().trim().min(2, 'Der Name der Reise fehlt').max(200), startsOn: zDate, endsOn: zDate, price: zCents.positive('Der geplante Preis fehlt'),
  ownBy: z.enum(['none', 'prices', 'costs']).default('none'), own: zCents.nonnegative().default(0), foreignPart: zCents.nonnegative().default(0), ownRate: z.union([z.literal(19), z.literal(7), z.literal(0)]).default(19), note: text(500),
})
export const zCost = z.object({
  tripId: zId, bookingId: zId.nullable().default(null), kind: z.enum(['transport', 'lodging', 'meals', 'guide', 'other']), supplier: z.string().trim().min(2, 'Der Leistungsträger fehlt').max(200), planned: zCents.nonnegative(), amount: zCents.nonnegative().nullable().default(null),
  outside: z.number().min(0).max(100).default(0), date: zDate.nullable().default(null), contra: text(12), doc1: text(36), documentId: zId.nullable().default(null),
})
export const zBooking = z.object({ tripId: zId, date: zDate, price: zCents.positive('Der Preis fehlt'), persons: z.number().int().min(1).max(10_000).nullable().default(null), buyer: text(200), contra: z.string().trim().min(1, 'Der Kunde fehlt').max(12), doc1: text(36) })

export function getTrip(db: Db, clientId: number, id: number): Trip {
  const trip = getTrips(db, clientId, 'id = ?', [id])[0]
  if (!trip) throw new AppError('Diese Reise gibt es nicht.', undefined, 404)
  return trip
}
const nextNumber = (db: Db, clientId: number, day: string): string => {
  const start = `RV-${yearOf(day)}-`
  return `${start}${String((db.value<number>('SELECT MAX(CAST(substr(number, ?) AS INTEGER)) FROM marginTrips WHERE clientId = ? AND number LIKE ?', [start.length + 1, clientId, `${start}%`]) ?? 0) + 1).padStart(3, '0')}`
}

export function saveTrip(db: Db, client: Client, i: z.infer<typeof zTrip>, id: number | undefined, userId: number | null): number {
  return db.tx(() => {
    if (client.vatMethod === 'none') throw new AppError('Kleinunternehmer weisen keine Umsatzsteuer aus. Die Margenbesteuerung ändert daran nichts (§ 19 UStG).')
    if (i.endsOn < i.startsOn) throw new AppError('Die Reise endet vor ihrem Beginn.', 'endsOn')
    if (i.ownBy !== 'none' && i.own === 0) throw new AppError('Der Betrag der eigenen Leistungen fehlt.', 'own')
    if (i.ownBy === 'prices' && i.foreignPart === 0) throw new AppError('Der Einzelpreis der fremden Leistungen fehlt.', 'foreignPart')
    const number = i.number || (id ? getTrip(db, client.id, id).number : nextNumber(db, client.id, i.startsOn))
    if (db.value('SELECT 1 FROM marginTrips WHERE clientId = ? AND number = ? AND id <> ?', [client.id, number, id ?? 0])) throw new AppError(`Die Nummer ${number} ist schon vergeben.`, 'number')
    if (!id) return db.insert('marginTrips', { ...i, number, clientId: client.id, createdAt: new Date().toISOString(), createdBy: userId })
    getTrip(db, client.id, id)
    db.update('marginTrips', id, { ...i, number })
    settleTrip(db, client, id, userId)
    return id
  })
}
export function removeTrip(db: Db, client: Client, id: number, userId: number | null): void {
  db.tx(() => {
    getTrip(db, client.id, id)
    if (bookingsOf(db, id).length) throw new AppError('Zu dieser Reise gibt es Buchungen von Kunden. Sie bleibt in den Aufzeichnungen.')
    if (db.value('SELECT 1 FROM salesLines WHERE marginTripId = ?', [id])) throw new AppError('Diese Reise steht auf einem Angebot oder einer Rechnung.')
    db.run('UPDATE marginTripCosts SET contra = NULL WHERE tripId = ?', [id])
    settleTrip(db, client, id, userId)
    db.remove('marginTrips', id)
  })
}

export function saveCost(db: Db, client: Client, i: z.infer<typeof zCost>, id: number | undefined, userId: number | null): number {
  return db.tx(() => {
    getTrip(db, client.id, i.tripId)
    if (id && !db.value('SELECT 1 FROM marginTripCosts WHERE id = ? AND tripId = ? AND clientId = ?', [id, i.tripId, client.id])) throw new AppError('Diese Vorleistung gibt es nicht.')
    if (i.bookingId && !db.value("SELECT 1 FROM marginBookings WHERE id = ? AND tripId = ? AND clientId = ? AND kind = 'sale'", [i.bookingId, i.tripId, client.id])) throw new AppError('Diese Buchung gehört nicht zu dieser Reise.', 'bookingId')
    if (i.contra && (!i.amount || !i.date)) throw new AppError('Zum Buchen fehlen Betrag und Datum der Rechnung.', i.amount ? 'date' : 'amount')
    checkContra(db, client, i.contra, 'supplier')
    if (i.documentId && !db.value('SELECT 1 FROM documents WHERE id = ? AND clientId = ?', [i.documentId, client.id])) throw new AppError('Diesen Beleg gibt es nicht.', 'documentId')
    if (id) db.update('marginTripCosts', id, i)
    else id = db.insert('marginTripCosts', { ...i, clientId: client.id })
    settleTrip(db, client, i.tripId, userId)
    return id
  })
}
export function removeCost(db: Db, client: Client, id: number, userId: number | null): void {
  db.tx(() => {
    const cost = db.one<Cost>('SELECT * FROM marginTripCosts WHERE id = ? AND clientId = ?', [id, client.id])
    if (!cost) throw new AppError('Diese Vorleistung gibt es nicht.')
    db.update('marginTripCosts', id, { contra: null })
    settleTrip(db, client, cost.tripId, userId)
    db.remove('marginTripCosts', id)
    settleTrip(db, client, cost.tripId, userId)
  })
}

/** A traveller who books without an invoice from here. The money is followed through the customer's account. */
export function addBooking(db: Db, client: Client, i: z.infer<typeof zBooking>, userId: number | null): number {
  return db.tx(() => {
    const trip = getTrip(db, client.id, i.tripId)
    if (!db.value("SELECT 1 FROM partners WHERE clientId = ? AND account = ? AND kind = 'customer'", [client.id, i.contra])) throw new AppError('Bitte das Konto eines Kunden wählen. Über die offenen Posten zählen seine Anzahlungen.', 'contra')
    const id = db.insert('marginBookings', { ...i, doc1: i.doc1 || `${trip.number}-${bookingsOf(db, trip.id).filter((b) => b.kind === 'sale').length + 1}`, kind: 'sale', clientId: client.id, createdAt: new Date().toISOString(), createdBy: userId })
    settleTrip(db, client, i.tripId, userId)
    return id
  })
}
/** Heads split the costs of the trip. An extra such as a single room is a booking of nobody. */
export function setPersons(db: Db, client: Client, id: number, persons: number, userId: number | null): void {
  db.tx(() => {
    const b = db.one<Booking>("SELECT * FROM marginBookings WHERE id = ? AND clientId = ? AND kind = 'sale'", [id, client.id])
    if (!b) throw new AppError('Diese Buchung gibt es nicht.')
    db.update('marginBookings', id, { persons })
    settleTrip(db, client, b.tripId, userId)
  })
}
export function cancelBooking(db: Db, client: Client, id: number, date: string, userId: number | null): void {
  db.tx(() => {
    const b = db.one<Booking>("SELECT * FROM marginBookings WHERE id = ? AND clientId = ? AND kind = 'sale'", [id, client.id])
    if (!b) throw new AppError('Diese Buchung gibt es nicht.')
    if (b.docId) throw new AppError('Zu dieser Buchung gibt es eine Rechnung. Bitte die Rechnung stornieren.')
    if (db.value("SELECT 1 FROM marginBookings WHERE bookingId = ? AND kind = 'cancel'", [id])) throw new AppError('Diese Buchung ist schon storniert.')
    if (date < b.date) throw new AppError('Das Storno kann nicht vor der Buchung liegen.', 'date')
    db.insert('marginBookings', { clientId: client.id, tripId: b.tripId, kind: 'cancel', bookingId: id, date, price: -b.price, persons: b.persons, buyer: b.buyer, contra: b.contra, doc1: b.doc1, createdAt: new Date().toISOString(), createdBy: userId })
    settleTrip(db, client, b.tripId, userId)
  })
}

type Taxed = TripMargin & { net: number; tax: number }
/** One customer with his own margin, all his bookings together. */
export interface TripCustomer extends Taxed {
  name: string | null
  number: string | null
  persons: number
  price: number
}
export interface TripView extends Omit<Trip, 'clientId'> {
  over: boolean
  costs: Cost[]
  bookings: (Omit<Booking, 'customer'> & { number: string | null; cancelled: boolean })[]
  /** Agreed with the travellers so far. */
  sold: number
  persons: number
  planned: Taxed
  /** With the prices agreed and the costs known by now, customer by customer. `below`: customers who pay less than their share of the costs. */
  real: Taxed & { below: number }
  customers: TripCustomer[]
  /** Tax on the margin in the books, down payments included. */
  booked: number
}
const taxed = (m: TripMargin): Taxed => ({ ...m, ...marginOf(m.taxable) })
function realMargin(t: Trip, costs: Cost[], rows: Booking[]): { real: TripView['real']; buyers: (Buyer & Taxed)[] } {
  const sales = rows.filter((r) => r.kind === 'sale').map((r) => ({ ...r, price: sum([r, ...rows.filter((x) => x.bookingId === r.id)].map((x) => x.price)) }))
  const buyers = buyersOf(sales)
  const margins = marginsBy(t, costs, buyers)
  const all = (k: keyof TripMargin) => sum(margins.map((m) => m[k]))
  return {
    real: { ...taxed({ ownPart: all('ownPart'), travelPart: all('travelPart'), costs: sum(costs.map((c) => c.amount ?? c.planned)), margin: all('margin'), taxable: all('taxable'), free: all('free') }), below: margins.filter((m) => m.travelPart < m.costs).length },
    buyers: buyers.map((b, i) => ({ ...b, ...taxed(margins[i]!) })),
  }
}
export function tripView(db: Db, client: Client, t: Trip): TripView {
  const [costs, rows] = [costsOf(db, t.id), bookingsOf(db, t.id)]
  const sold = sum(rows.map((r) => r.price))
  const open = rows.filter((r) => r.kind === 'sale' && !rows.some((x) => x.bookingId === r.id && x.kind === 'cancel'))
  const { clientId: _, ...trip } = t
  const { real, buyers } = realMargin(t, costs, rows)
  const numberOf = (b: Pick<Booking, 'docId' | 'doc1'>) => (b.docId ? db.value<string>('SELECT number FROM salesDocs WHERE id = ?', [b.docId]) : b.doc1)
  return {
    ...trip, over: t.endsOn <= today(), costs, sold, persons: sum(open.map((r) => r.persons ?? 0)),
    bookings: rows.map(({ customer: _, ...r }) => ({ ...r, number: numberOf(r), cancelled: r.kind === 'sale' && !open.some((o) => o.id === r.id) })),
    planned: taxed(plannedMargin(t, costs)), real,
    customers: buyers.map(({ bookings: [first], received: _, ...b }) => {
      const booking = rows.find((r) => r.id === first)!
      return { ...b, name: booking.buyer, number: numberOf(booking) }
    }),
    booked: db.value<number>("SELECT COALESCE(SUM(p.credit - p.debit), 0) FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND p.vatRole = 'out' AND (e.origin LIKE ? OR e.origin LIKE ?)", [client.id, `margin:trip:${t.id}:%:taxable`, `margin:trip:${t.id}:%:advanceTaxable`]) ?? 0,
  }
}
/** Trips of a year, with those somebody booked in it. */
export const tripList = (db: Db, client: Client, year: number): TripView[] => getTrips(db, client.id, '(substr(endsOn, 1, 4) = ? OR substr(startsOn, 1, 4) = ? OR id IN (SELECT tripId FROM marginBookings WHERE substr(date, 1, 4) = ?))', [String(year), String(year), String(year)]).map((t) => tripView(db, client, t))

/** Every day: trips that are over and pieces that were delivered get their margin booked. One that fails does not stop the others. */
export function settleDue(db: Db, client: Client): string[] {
  const attempt = (what: () => string, run: () => void): string[] => {
    try {
      run()
      return []
    } catch (error) {
      return [`${what()}: ${(error as Error).message}`]
    }
  }
  return [
    ...dueTrips(db, client.id, today()).flatMap((id) => attempt(() => `Reise ${getTrip(db, client.id, id).number}, Ende ${formatDate(getTrip(db, client.id, id).endsOn)}`, () => settleTrip(db, client, id, null))),
    ...deliveredGoods(db, client.id, today()).flatMap((id) => attempt(() => `Stück ${getItem(db, client.id, id).number}`, () => settleGoods(db, client, [id], null))),
  ]
}
