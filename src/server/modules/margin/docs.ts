import { today, year as yearOf } from '../../../core/dates.ts'
import { allocate, formatEuro, percentOf, splitGross, sum } from '../../../core/money.ts'
import type { SalesLine } from '../../../core/einvoice/sales.ts'
import { type GoodsKind, goodsKinds, travelNote, travelShare } from '../../../core/vat/margin.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { type SalesDoc, toEuro, totalsOf } from '../invoicing/docs.ts'
import { checkSale, getItem, openSale } from './goods.ts'
import { getItems, getSales, inTotal, marginSettings, settleGoods } from './goodsTax.ts'
import { getTrip } from './trips.ts'
import { type Booking, costsOf, getTrips, plannedMargin, settleTrip } from './tripsTax.ts'

const itemIds = (doc: Pick<SalesDoc, 'lines'>) => doc.lines.flatMap((l) => (l.type === 'item' && l.marginItemId) || [])
const tripIds = (doc: Pick<SalesDoc, 'lines'>) => [...new Set(doc.lines.flatMap((l) => (l.type === 'item' && l.marginTripId) || []))]

/** Lines may only name pieces and trips of this client. */
export function checkMarginLines(db: Db, clientId: number, lines: Pick<SalesLine, 'marginItemId' | 'marginTripId'>[]): void {
  for (const l of lines) {
    if (l.marginItemId) getItem(db, clientId, l.marginItemId)
    if (l.marginTripId) getTrip(db, clientId, l.marginTripId)
  }
}

/** The note of § 14a Abs. 6 UStG, with the code of EN 16931 where one fits. */
export function marginNote(db: Db, doc: Pick<SalesDoc, 'clientId' | 'taxCase' | 'lines'>, language: 'de' | 'en'): { text: string; code: string | null } | null {
  if (doc.taxCase === 'margin') {
    const kinds = [...new Set(itemIds(doc).flatMap((id) => getItems(db, doc.clientId, 'id = ?', [id])[0]?.kind ?? []))] as GoodsKind[]
    const list = kinds.length ? kinds : (['used'] as const)
    return { text: list.map((k) => goodsKinds[k][language]).join(', '), code: list.length === 1 ? goodsKinds[list[0]!].vatex : null }
  }
  if (doc.taxCase !== 'travel') return null
  const margins = tripIds(doc).flatMap((id) => getTrips(db, doc.clientId, 'id = ?', [id])).map((t) => plannedMargin(t, costsOf(db, t.id)))
  const [all, free] = [sum(margins.map((m) => m.margin)), sum(margins.map((m) => m.free))]
  if (free === 0) return { text: travelNote[language], code: null }
  // A buyer who sells the trip on needs the share (Abschnitt 25.2 Abs. 7 UStAE).
  const share = Math.round((free / all) * 1000) / 10
  const part = language === 'de' ? `Steuerfrei nach § 25 Abs. 2 UStG: ${String(share).replace('.', ',')} % (Leistungen außerhalb der EU)` : `Exempt under section 25 (2) of the German VAT Act: ${share} % (services outside the EU)`
  return { text: `${travelNote[language]}. ${part}`, code: free === all ? travelNote.freeVatex : null }
}

const saleOfDoc = (db: Db, clientId: number, itemId: number, docId: number | null) => getSales(db, clientId, "itemId = ? AND docId = ? AND kind = 'sale'", [itemId, docId ?? 0])[0]
const bookingOfDoc = (db: Db, clientId: number, tripId: number, docId: number | null) => db.one<Booking>("SELECT * FROM marginBookings WHERE clientId = ? AND tripId = ? AND docId = ? AND kind = 'sale'", [clientId, tripId, docId ?? 0])

/** Tax on the services of our own in the price of a trip on this invoice. */
function ownTax(db: Db, client: Client, doc: SalesDoc, tripId: number): number {
  const trip = getTrip(db, client.id, tripId)
  const { lines, gross } = totalsOf(doc)
  const nets = doc.lines.filter((l) => l.type === 'item').flatMap((l, i) => (l.marginTripId === tripId ? [lines[i]!.net] : []))
  const price = travelShare(toEuro(gross, doc.fxRate), sum(nets), sum(lines.map((l) => l.net)))
  return splitGross(travelShare(plannedMargin(trip, costsOf(db, trip.id)).ownPart, price, trip.price), trip.ownRate).tax
}

/** What stops an invoice with pieces or trips from being finished. */
export function marginIssues(db: Db, client: Client, doc: SalesDoc): { path: string; message: string; level?: 'warning' }[] {
  const issues: ReturnType<typeof marginIssues> = []
  const special = doc.taxCase === 'margin' || doc.taxCase === 'travel'
  if (!special && itemIds(doc).length === 0 && tripIds(doc).length === 0) return issues
  if (doc.kind === 'advance' || doc.kind === 'final') return [{ path: 'taxCase', message: doc.taxCase === 'travel' ? 'Für Reisen braucht es keine Abschlagsrechnung: Schreiben Sie eine Rechnung über den Reisepreis. Anzahlungen darauf versteuert das Programm mit dem Zahlungseingang.' : 'Bei der Differenzbesteuerung gibt es keine Abschlags- und Schlussrechnungen. Schreiben Sie eine Rechnung über den ganzen Preis mit dem Tag der Lieferung. Eine Anzahlung darauf versteuert das Programm mit dem Zahlungseingang, mit ihrem Anteil an der Differenz.' }]
  if (doc.taxCase === 'margin' && itemIds(doc).length === 0) issues.push({ path: 'lines', message: 'Bitte wählen Sie bei mindestens einer Position das Stück, das Sie verkaufen. Ohne Einkaufspreis gibt es keine Differenz.' })
  if (doc.taxCase === 'travel' && tripIds(doc).length === 0) issues.push({ path: 'lines', message: 'Bitte wählen Sie bei mindestens einer Position die Reise.' })
  if (doc.taxCase !== 'travel' && tripIds(doc).length) issues.push({ path: 'taxCase', message: 'Eine Reise mit eingekauften Leistungen geht nur mit „Reiseleistung (§ 25 UStG)“.' })
  if (doc.taxCase === 'travel') {
    const { lines } = totalsOf(doc)
    doc.lines.filter((l) => l.type === 'item').forEach((l, i) => {
      if (!l.marginTripId && lines[i]!.net !== 0) issues.push({ path: `lines.${i}.marginTripId`, message: `Position ${i + 1}: Bitte die Reise wählen, wenn das zu ihr gehört. Sonst schreiben Sie dafür eine eigene Rechnung: Eine Versicherung zum Beispiel fällt nicht unter die Margenbesteuerung (Abschnitt 25.1 Abs. 13 UStAE).` })
    })
    // A private customer has no use for it.
    const own = doc.buyer.vatId ? sum(tripIds(doc).map((id) => ownTax(db, client, doc, id))) : 0
    if (own) issues.push({ path: 'taxCase', level: 'warning', message: `Im Preis stecken ${formatEuro(own)} Umsatzsteuer auf Ihre eigenen Leistungen. Auf dieser Rechnung stehen sie nicht, der Kunde kann sie also nicht als Vorsteuer abziehen. Braucht er das, legen Sie die Reise ohne eigene Leistungen an und schreiben für diese eine Rechnung mit Umsatzsteuer.` })
  }
  const seen = new Set<number>()
  doc.lines.filter((l) => l.type === 'item').forEach((l, i) => {
    const stop = (message: string) => void issues.push({ path: `lines.${i}.marginItemId`, message: `Position ${i + 1}: ${message}` })
    if (!l.marginItemId) return
    const item = getItem(db, client.id, l.marginItemId)
    if (doc.kind === 'credit') return saleOfDoc(db, client.id, item.id, doc.sourceId) ? undefined : stop('Dieses Stück steht nicht auf der Rechnung, die Sie korrigieren.')
    if (seen.has(item.id) && !item.lot) return stop('Dieses Stück steht schon auf dieser Rechnung.')
    seen.add(item.id)
    if (l.quantity !== 1 && !item.lot) return stop('Jedes Stück ist ein einzelner Gegenstand. Die Menge ist 1.')
    if (item.articleId && l.articleId !== item.articleId) return stop('Der Artikel gehört nicht zu diesem Stück. Bitte wählen Sie das Stück noch einmal.')
    try {
      checkSale(db, client, item, doc.date, doc.taxCase === 'margin' ? null : l.rate, doc.taxCase === 'export')
    } catch (error) {
      if (!(error instanceof AppError)) throw error
      stop(error.message)
    }
  })
  return issues
}

/** Enters what an invoice sells into the register; the tax on the margin follows. */
export function enterDoc(db: Db, client: Client, doc: SalesDoc, userId: number | null): void {
  if (itemIds(doc).length + tripIds(doc).length === 0) return
  const totals = totalsOf(doc)
  const gross = toEuro(totals.gross, doc.fxRate)
  // A discount on the whole invoice lowers every price in proportion.
  const nets = allocate(toEuro(totals.net, doc.fxRate), totals.lines.map((l) => l.net))
  const lines = doc.lines.filter((l) => l.type === 'item').map((l, i) => ({ ...l, net: nets[i]! }))
  const [pieces, trips] = [lines.filter((l) => l.marginItemId), lines.filter((l) => l.marginTripId)]
  const base = { clientId: client.id, buyer: doc.buyer.name.slice(0, 200), docId: doc.id, createdAt: new Date().toISOString(), createdBy: userId }
  const credit = doc.kind === 'credit'
  if (doc.taxCase === 'travel') {
    allocate(gross, trips.map((l) => l.net)).forEach((price, i) => {
      const { marginTripId: tripId, quantity } = trips[i]!
      const booking = credit ? bookingOfDoc(db, client.id, tripId!, doc.sourceId) : null
      db.insert('marginBookings', { ...base, tripId: tripId!, date: doc.date, kind: credit ? 'credit' : 'sale', bookingId: booking?.id, price: credit ? -price : price, persons: credit ? null : Math.max(1, Math.round(quantity)) })
    })
    for (const id of tripIds(doc)) settleTrip(db, client, id, userId)
    return
  }
  const margin = doc.taxCase === 'margin'
  const prices = margin ? allocate(gross, pieces.map((l) => l.net)) : pieces.map((l) => l.net + percentOf(l.net, doc.taxCase === 'domestic' ? l.rate : 0))
  prices.forEach((price, i) => {
    const { marginItemId: itemId, rate } = pieces[i]!
    const sale = credit ? saleOfDoc(db, client.id, itemId!, doc.sourceId) : null
    db.insert('marginSales', { ...base, itemId: itemId!, date: doc.date, kind: credit ? 'credit' : 'sale', saleId: sale?.id, price: credit ? -price : price, rate: margin ? null : doc.taxCase === 'domestic' ? rate : 0 })
  })
  settleGoods(db, client, [...new Set(itemIds(doc))], userId)
}

/** The invoice was cancelled: from that day on the piece is there again, the traveller does not come. */
export function cancelDoc(db: Db, client: Client, sourceId: number, cancelId: number, date: string, userId: number | null): void {
  const base = { clientId: client.id, docId: cancelId, date, createdAt: new Date().toISOString(), createdBy: userId }
  const sales = getSales(db, client.id, 'docId = ?', [sourceId])
  for (const s of sales) db.insert('marginSales', { ...base, itemId: s.itemId, kind: s.kind === 'sale' ? 'cancel' : 'credit', saleId: s.saleId ?? s.id, price: -s.price, rate: s.rate, buyer: s.buyer })
  settleGoods(db, client, [...new Set(sales.map((s) => s.itemId))], userId)
  const bookings = db.all<Booking>('SELECT * FROM marginBookings WHERE clientId = ? AND docId = ?', [client.id, sourceId])
  for (const b of bookings) db.insert('marginBookings', { ...base, tripId: b.tripId, kind: b.kind === 'sale' ? 'cancel' : 'credit', bookingId: b.bookingId ?? b.id, price: -b.price, persons: b.persons, buyer: b.buyer })
  for (const id of new Set(bookings.map((b) => b.tripId))) settleTrip(db, client, id, userId)
}

/** Pieces and trips to choose from on an invoice. Purchase prices stay in the register. */
export function choices(db: Db, client: Client): { items: { id: number; number: string; name: string; kind: GoodsKind; articleId: number | null; lot: boolean; total: boolean }[]; trips: { id: number; number: string; name: string; startsOn: string; endsOn: string }[] } {
  const s = marginSettings(client)
  const sales = Map.groupBy(getSales(db, client.id), (x) => x.itemId)
  return {
    items: getItems(db, client.id, 'goneOn IS NULL').filter((i) => i.lot || !openSale(sales.get(i.id) ?? [])).map((i) => ({ id: i.id, number: i.number, name: i.name, kind: i.kind, articleId: i.articleId, lot: Boolean(i.lot), total: inTotal(s, i, yearOf(today())) })),
    trips: getTrips(db, client.id).map(({ id, number, name, startsOn, endsOn }) => ({ id, number, name, startsOn, endsOn })).reverse(),
  }
}
