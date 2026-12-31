import { addDays, addMonths } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoEnd } from '../../demo.ts'
import { post, savePartner } from '../ledger/service.ts'
import { type ItemInput, saveItem, sell } from './goods.ts'
import { addBooking, saveCost, saveTrip } from './trips.ts'

/** The joinery sells old furniture it buys from private persons, the café takes its guests on trips. */
export function demo(db: Db): void {
  const joinery = demoClient(db, 'brandt')
  if (db.value('SELECT id FROM marginItems WHERE clientId = ? LIMIT 1', [joinery.id])) return
  const end = demoEnd()
  const ago = (months: number, days = 0) => addDays(addMonths(end, -months), days)
  db.tx(() => {
    const buy = (name: string, kind: ItemInput['kind'], boughtOn: string, price: number, seller: string, doc1: string) =>
      saveItem(db, joinery, { number: '', name, kind, source: 'private', lot: false, flat: false, boughtOn, price, inputTax: 0, inputRate: null, seller, contra: '1200', doc1, articleId: null, documentId: null, note: null }, undefined, null)
    const chest = buy('Kommode, Biedermeier, Kirschbaum', 'collector', ago(4), 68_000, 'Nachlass Gerda Kübler', 'KV-11')
    const bench = buy('Hobelbank, um 1960', 'used', ago(4, 6), 24_000, 'Rolf Schäfer', 'KV-12')
    buy('Bauernschrank, bemalt, 1843', 'collector', ago(2), 145_000, 'Familie Haag', 'KV-13')
    buy('Sechs Wirtshausstühle', 'used', ago(1), 18_000, 'Gasthof Krone', 'KV-14')
    sell(db, joinery, { itemId: chest, date: ago(2, 9), price: 145_000, rate: null, buyer: 'Sabine Vogt', contra: '1200', doc1: 'AV-7' }, null)
    sell(db, joinery, { itemId: bench, date: ago(1, 4), price: 21_000, rate: null, buyer: 'Kai Lindner', contra: '1200', doc1: 'AV-8' }, null)

    const cafe = demoClient(db, 'linde')
    const guest = (name: string) => db.value<string>('SELECT account FROM partners WHERE id = ?', [savePartner(db, cafe, { kind: 'customer', name })])!
    const trip = (name: string, startsOn: string, endsOn: string, price: number) => saveTrip(db, cafe, { number: '', name, startsOn, endsOn, price, ownBy: 'none', own: 0, foreignPart: 0, ownRate: 19, note: null }, undefined, null)
    const cost = (tripId: number, kind: 'transport' | 'lodging' | 'meals', supplier: string, planned: number, paidOn: string | null, outside = 0, bookingId: number | null = null) =>
      saveCost(db, cafe, { tripId, bookingId, kind, supplier, planned, amount: paidOn ? planned : null, outside, date: paidOn, contra: paidOn ? '1800' : null, doc1: null, documentId: null }, undefined, null)
    const book = (tripId: number, name: string, date: string, price: number, persons: number, doc1: string, paid: [string, number][]) => {
      const contra = guest(name)
      const id = addBooking(db, cafe, { tripId, date, price, persons, buyer: name, contra, doc1 }, null)
      post(db, cafe.id, paid.map(([day, amount]) => ({ date: day, amount, side: 'S' as const, account: '1800', contra, doc1, text: `${name} Reise` })), { userId: null })
      return id
    }
    const past = trip('Kaffeereise nach Triest', ago(2, -4), ago(2), 780_000)
    cost(past, 'lodging', 'Albergo al Porto, Triest', 412_000, ago(2, -20))
    cost(past, 'transport', 'Busreisen Hohenlohe GmbH', 196_000, ago(2, 3))
    const club = book(past, 'Kegelclub Alle Neune', ago(4), 520_000, 8, 'R-31', [[ago(4, 7), 104_000], [ago(2, -10), 416_000]])
    cost(past, 'lodging', 'Albergo al Porto, zwei Einzelzimmer', 32_000, ago(2, -20), 0, club)
    book(past, 'Ehepaar Zimmermann', ago(3), 260_000, 4, 'R-32', [[ago(3, 5), 260_000]])
    const next = trip('Kaffeehäuser in Zürich und Wien', ago(-2), ago(-2, 5), 900_000)
    cost(next, 'lodging', 'Hotel Limmatblick, Zürich', 220_000, null, 100)
    cost(next, 'lodging', 'Pension Josefstadt, Wien', 260_000, null)
    cost(next, 'transport', 'Busreisen Hohenlohe GmbH', 180_000, null, 20)
    book(next, 'Landfrauen Rosengarten', ago(1), 540_000, 9, 'R-33', [[ago(1, 6), 108_000]])
  })
}
