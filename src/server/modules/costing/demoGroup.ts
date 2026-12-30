import { makeDate } from '../../../core/dates.ts'
import type { SegmentPlan } from '../../../core/costing/segments.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import type { Db } from '../../db.ts'
import { demoEnd, demoIban, demoYear, random } from '../../demo.ts'
import { getClient } from '../../access.ts'
import type { Client } from '../../module.ts'
import { addFiscalYear, createClient } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { type EntryRow, post, savePartner } from '../ledger/service.ts'
import { suggestLinks } from './groupSetup.ts'
import { changeReport } from './groupStore.ts'

const place = { state: 'BW', zip: '74564', city: 'Crailsheim', contact: 'Paula Dietrich', taxOffice: '2884', tradeTaxRate: 390, registerCourt: 'Ulm', bankName: 'Sparkasse', bic: 'SOLADES1SHA' } as const

/** A furniture store and the upholstery workshop it bought: 75 % of the shares and 5 % more a year later, goods from the workshop in the store, a loan for the price. With another firm it runs a delivery service, and it holds 30 % of a timber dealer whose books are kept elsewhere. */
export function seedGroup(db: Db, brandt: Client, userId: number | null) {
  const y = demoYear()
  const end = demoEnd()
  const start = `${y - 1}-01-01`
  const number = db.value<number>('SELECT MAX(number) FROM clients')! + 1
  const found = (more: { number: number; name: string; street: string; email: string; industry: string; taxNumber: string; vatId: string; registerNumber: string; iban: string }) => {
    const id = createClient(db, { ...place, legalForm: 'gmbh', chart: 'skr03', profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'month', fiscalYearStart: start, since: start, ...more })
    addFiscalYear(db, id, `${y}-01-01`)
    return getClient(db, id)
  }
  const store = found({ number, name: 'Dietrich Möbelhaus GmbH', street: 'Daimlerstraße 19', email: 'buchhaltung@dietrich-moebel.example', industry: 'Möbelhandel', taxNumber: '84/082/61728', vatId: 'DE811234560', registerNumber: 'HRB 734512', iban: demoIban('62250030', 5550770) })
  const shop = found({ number: number + 1, name: 'Polsterwerkstatt Dietrich GmbH', street: 'Daimlerstraße 21', email: 'buero@polster-dietrich.example', industry: 'Polsterei', taxNumber: '84/082/61736', vatId: 'DE811234579', registerNumber: 'HRB 741107', iban: demoIban('62250030', 5550788) })
  const van = found({ number: number + 2, name: 'Lieferdienst Hohenlohe GmbH', street: 'Industriestraße 4', email: 'dispo@lieferdienst-hohenlohe.example', industry: 'Möbeltransport', taxNumber: '84/082/61744', vatId: 'DE811234587', registerNumber: 'HRB 743390', iban: demoIban('62250030', 5550796) })
  const timber = found({ number: number + 3, name: 'Holzhandel Jagst GmbH', street: 'Sägmühle 2', email: 'kontor@holzhandel-jagst.example', industry: 'Holzhandel', taxNumber: '84/082/61752', vatId: 'DE811234595', registerNumber: 'HRB 728816', iban: demoIban('62250030', 5550804) })
  const known = (c: Client) => ({ name: c.name, vatId: c.vatId, street: c.street, zip: c.zip, city: c.city })
  savePartner(db, store, { kind: 'supplier', account: '70001', ...known(brandt), termDays: 21, defaultAccount: '3400' })
  savePartner(db, store, { kind: 'supplier', account: '70002', ...known(shop), termDays: 30, defaultAccount: '3400' })
  savePartner(db, store, { kind: 'supplier', account: '70003', ...known(van), termDays: 30, defaultAccount: '4730' })
  savePartner(db, van, { kind: 'customer', account: '10001', ...known(store), termDays: 30, defaultAccount: '8400' })
  savePartner(db, shop, { kind: 'customer', account: '10001', ...known(store), termDays: 30, defaultAccount: '8400' })

  const opening = (c: Client, rows: [account: string, euro: number, side: 'S' | 'H'][]) =>
    post(db, c.id, rows.map(([account, euro, side]): EntryInput => ({ date: start, amount: euro * 100, side, account, contra: '9000', text: 'Eröffnungsbilanz', phase: 'open' })), { userId, origin: 'opening' })
  opening(store, [['0410', 30_000, 'S'], ['3980', 120_000, 'S'], ['1200', 75_000, 'S'], ['0800', 50_000, 'H'], ['0860', 175_000, 'H']])
  opening(shop, [['0210', 62_000, 'S'], ['0400', 28_000, 'S'], ['3970', 40_000, 'S'], ['1200', 35_000, 'S'], ['0800', 50_000, 'H'], ['0860', 45_000, 'H'], ['0640', 70_000, 'H']])

  const r = random(83)
  const books = new Map<number, EntryInput[]>([[store.id, []], [shop.id, []], [van.id, []]])
  const add = (c: Client, e: EntryInput) => void (e.date <= end && books.get(c.id)!.push(e))
  const pay = (c: Client, date: string, euro: number, account: string, text: string, taxKey?: string) => add(c, { date, amount: Math.round(euro * 100), side: 'H', account: '1200', contra: account, text, taxKey })
  const take = (c: Client, date: string, cents: number, account: string, text: string, taxKey?: string) => add(c, { date, amount: cents, side: 'S', account: '1200', contra: account, text, taxKey })

  // The purchase, paid with a loan.
  take(store, `${y - 1}-01-02`, 10_000_000, '0650', 'Darlehen für den Kauf der Polsterwerkstatt')
  pay(store, `${y - 1}-01-02`, 120_000, '0500', 'Kaufpreis Geschäftsanteile Polsterwerkstatt')
  // Half of the delivery service at its foundation, and in July the share in the timber dealer.
  pay(store, start, 15_000, '0510', 'Einlage Lieferdienst Hohenlohe, Hälfte')
  pay(store, `${y - 1}-07-01`, 18_000, '0510', 'Kaufpreis 30 % Holzhandel Jagst')
  take(van, start, 3_000_000, '0800', 'Einlagen beider Gesellschafter')
  pay(van, `${y - 1}-01-10`, 22_610, '0350', 'Möbelwagen, gebraucht', '9')
  const months = Array.from({ length: 24 }, (_, m) => (day: number) => makeDate(y - 1 + Math.floor(m / 12), (m % 12) + 1, day))
  const last = months.findLastIndex((date) => date(8) <= end)
  months.forEach((date, m) => {
    for (const day of [7, 14, 21, 27]) take(store, date(day), r.euro(17_500, 23_500), '8400', 'Kassenabschluss Woche')
    for (const day of [9, 23]) pay(store, date(day), r.euro(12_000, 16_500) / 100, '3400', r.pick(['Küchenwerk Main', 'Leuchten Import', 'Schlafsysteme Ostalb']), '9')
    for (const [day, account, euro, text, taxKey] of [[1, '4210', 6_545, 'Miete Verkaufsräume', '9'], [26, '4120', 13_800, 'Gehälter', undefined], [26, '4130', 2_950, 'Sozialversicherung', undefined], [12, '4600', 1_785, 'Werbung', '9'], [28, '2120', 420, 'Zinsen Darlehen', undefined], [28, '0650', 850, 'Tilgung Darlehen', undefined]] as const) pay(store, date(day), euro, account, text, taxKey)

    for (const day of [11, 24]) take(shop, date(day), r.euro(6_800, 9_600), '8400', r.pick(['Hotel Kocherblick, Sessel', 'Praxis Hohenlohe, Bänke', 'Neubezug Sofas']))
    pay(shop, date(6), r.euro(6_200, 8_400) / 100, '3000', r.pick(['Stoffe Vogtland', 'Schaumstoff Neckar', 'Leder Allgäu']), '9')
    for (const [day, account, euro, text, taxKey] of [[1, '4210', 1_904, 'Miete Werkstatt', '9'], [27, '4110', 8_900, 'Löhne', undefined], [27, '4130', 1_850, 'Sozialversicherung', undefined], [28, '2120', 260, 'Zinsen Darlehen', undefined], [28, '0640', 1_000, 'Tilgung Darlehen', undefined]] as const) pay(shop, date(day), euro, account, text, taxKey)
    // The store has not booked the last invoice of the workshop yet, so the comparison shows a difference.
    const invoice = r.euro(9_500, 13_500)
    const doc1 = `PW-${date(8).slice(0, 4)}-${String(m + 1).padStart(3, '0')}`
    add(shop, { date: date(8), amount: invoice, side: 'S', account: '10001', contra: '8400', doc1, text: 'Polstermöbel Serie Nord' })
    if (m < last) add(store, { date: date(8), amount: invoice, side: 'H', account: '70002', contra: '3400', doc1, text: 'Polstermöbel Serie Nord' })
    const settled = months[m + 1]?.(10)
    if (settled && m < last) {
      add(shop, { date: settled, amount: invoice, side: 'S', account: '1200', contra: '10001', doc1, text: 'Zahlung Dietrich Möbelhaus' })
      pay(store, settled, invoice / 100, '70002', `Zahlung ${doc1}`)
    }
    const trip = { date: date(5), amount: 142_800, doc1: `LD-${date(5).slice(0, 4)}-${String(m + 1).padStart(3, '0')}`, text: 'Auslieferungen des Monats' }
    add(van, { ...trip, side: 'S', account: '10001', contra: '8400' })
    add(store, { ...trip, side: 'H', account: '70003', contra: '4730', taxKey: '9' })
    if (settled) {
      add(van, { ...trip, date: settled, side: 'S', account: '1200', contra: '10001', text: 'Zahlung Dietrich Möbelhaus' })
      pay(store, settled, 1_428, '70003', `Zahlung ${trip.doc1}`)
    }
    take(van, date(18), r.euro(2_600, 3_900), '8400', r.pick(['Umzug Praxis', 'Transporte Küchenstudio', 'Klaviertransport']))
    for (const [day, account, euro, text, taxKey] of [[8, '4530', 357, 'Kraftstoff und Wartung', '9'], [27, '4110', 2_350, 'Löhne', undefined], [27, '4130', 490, 'Sozialversicherung', undefined]] as const) pay(van, date(day), euro, account, text, taxKey)
    if (m % 3 === 2) (pay(shop, date(10), 900, '2200', 'Körperschaftsteuer'), pay(shop, date(15), 750, '4320', 'Gewerbesteuer'), pay(store, date(10), 1_400, '2200', 'Körperschaftsteuer'), pay(store, date(15), 1_200, '4320', 'Gewerbesteuer'))
    if (m % 12 === 11) for (const [c, account, euro] of [[store, '0410', 6_000], [shop, '0210', 9_000], [shop, '0400', 4_000], [van, '0350', 3_800]] as const) add(c, { date: date(28), amount: euro * 100, side: 'S', account: '4830', contra: account, text: 'Abschreibung' })
  })
  // One of the old partners retires and sells his last shares.
  const more = `${y}-03-01`
  pay(store, more, 9_000, '0500', 'Kaufpreis weitere 5 % Polsterwerkstatt')
  take(shop, `${y}-04-02`, 3_000_000, '0640', 'Darlehen Zuschneideanlage')
  pay(shop, `${y}-04-09`, 45_220, '0210', 'Zuschneideanlage CNC', '9')
  // 12.000 paid out by the workshop, four fifths to the store: 25 % capital gains tax and 5.5 % on it are withheld (§ 43a EStG, § 4 SolZG).
  for (const [euro, text] of [[8_835, 'Gewinnausschüttung'], [3_165, 'Kapitalertragsteuer Ausschüttung']] as const) pay(shop, `${y}-06-15`, euro, '0860', text)
  for (const [account, euro] of [['1200', 7_068], ['2213', 2_400], ['2216', 132]] as const) add(store, { date: `${y}-06-15`, amount: Math.round(euro * 100), side: 'S', account, contra: '2619', text: 'Ausschüttung Polsterwerkstatt' })
  pay(store, `${y}-07-01`, 10_000, '0860', 'Gewinnausschüttung')
  // The timber dealer paid out 10.000, 30 % of it to the store, less the same taxes.
  const fromTimber = `${y}-05-20`
  for (const [account, euro] of [['1200', 2_208.75], ['2213', 750], ['2216', 41.25]] as const) add(store, { date: fromTimber, amount: Math.round(euro * 100), side: 'S', account, contra: '2600', text: 'Ausschüttung Holzhandel Jagst' })

  // What Brandt sold to the store and got paid, seen from the other side.
  const partners = new Map(db.all<{ account: string; kind: string }>('SELECT account, kind FROM partners WHERE clientId = ? AND name = ?', [brandt.id, store.name]).map((p) => [p.account, p.kind]))
  const chart = getChart(db, brandt)
  for (const e of db.all<EntryRow>("SELECT * FROM entries WHERE clientId = ? AND phase = 'run' AND reversal = 0 ORDER BY date, id", [brandt.id])) {
    const own = partners.has(e.account)
    if (partners.get(own ? e.account : e.contra) !== 'customer') continue
    const money = chart.get(own ? e.contra : e.account)?.bank
    const side = (own ? e.side : e.side === 'S' ? 'H' : 'S') === 'S' ? 'H' : 'S'
    add(store, { date: e.date, amount: e.amount, side, account: '70001', contra: money ? '1200' : '3400', doc1: e.doc1, text: money ? `Zahlung ${brandt.name}`.slice(0, 60) : e.text, discount: e.discount, taxKey: e.discount ? '9' : null })
  }
  for (const [id, entries] of books) post(db, id, entries.sort((a, b) => a.date.localeCompare(b.date)), { userId })

  const group = db.insert('consolidationGroups', { name: 'Dietrich-Gruppe', parentId: store.id, taxRate: 30, createdAt: new Date().toISOString(), createdBy: userId })
  const workshop = db.insert('groupMembers', { groupId: group, clientId: shop.id, influence: 'control', share: 75, acquired: start, price: 12_000_000, equity: 9_500_000, reserves: 2_400_000, reserveYears: 8, goodwillYears: 10 })
  if (more <= end) db.insert('groupSteps', { memberId: workshop, day: more, share: 80, price: 900_000, influence: 'control', method: 'full' })
  const joined = { groupId: group, method: 'proportional', influence: 'joint', reason: 'Beide Gesellschafter halten je die Hälfte und beschließen nach dem Vertrag nur einstimmig; die andere Hälfte gehört der Spedition Kocher GmbH' }
  db.insert('groupMembers', { ...joined, clientId: van.id, share: 50, acquired: start, price: 1_500_000, equity: 3_000_000, reserves: 0, reserveYears: 10, goodwillYears: 10 })
  const share = db.insert('groupMembers', { groupId: group, clientId: timber.id, method: 'equity', influence: 'significant', share: 30, acquired: `${y - 1}-07-01`, price: 1_800_000, equity: 4_500_000, reserves: 500_000, reserveYears: 10, goodwillYears: 10 })
  const paid = fromTimber <= end ? 1_000_000 : 0
  db.insert('groupFigures', { memberId: share, year: `${y - 1}-12-31`, equity: 5_200_000, result: 700_000, paid: 0 })
  db.insert('groupFigures', { memberId: share, year: `${y}-12-31`, equity: 6_400_000 - paid, result: 1_200_000, paid })
  suggestLinks(db, group)
  const stock = { groupId: group, sellerId: shop.id, buyerId: store.id, position: 'aktiva.B.I.3', margin: 22 }
  db.insert('groupStocks', { ...stock, year: `${y - 1}-12-31`, amount: 1_250_000 })
  db.insert('groupStocks', { ...stock, year: `${y}-12-31`, amount: 1_840_000 })
  // Timber the workshop has not used yet; three tenths of the profit in it are the group's own.
  db.insert('groupStocks', { groupId: group, sellerId: timber.id, buyerId: shop.id, position: 'aktiva.B.I.1', margin: 18, year: `${y}-12-31`, amount: 640_000 })
  // The delivery service is small, but it is run on its own.
  const plan: SegmentPlan = {
    on: true, pricing: 'Die Werkstatt liefert zum Listenpreis für Großkunden, der Lieferdienst fährt zum Tarif für Fremde', companies: { [store.id]: 's1', [shop.id]: 's2', [timber.id]: 's2', [van.id]: 's3' }, centers: {},
    segments: [
      { id: 's1', name: 'Möbelhandel', text: 'Verkauf von Möbeln, Leuchten und Küchen an private Haushalte im Haus in Crailsheim', always: false },
      { id: 's2', name: 'Werkstatt', text: 'Polstermöbel eigener Serien und Neubezug für das eigene Haus, Hotels und Praxen, dazu die Beteiligung am Holzhandel', always: false },
      { id: 's3', name: 'Transporte', text: 'Auslieferung von Möbeln und Umzüge, Hälfte des Lieferdienstes', always: true },
    ],
  }
  db.update('consolidationGroups', group, { segments: JSON.stringify(plan) })
  seedReport(db, group, y, userId)
}

/** Texts of the management. This year some answers are still open, as they would be in December: among them what happens after the day. */
function seedReport(db: Db, group: number, y: number, userId: number | null) {
  const common = {
    firmenwert_grund: 'der langen Bindung der Stammkunden und der eingespielten Belegschaft der Werkstatt', mitarbeiter: '9', mitarbeiter_quote: '2', verpflichtungen_pension: '0,00', verpflichtungen_verbunden: '0,00', bezuege_frueher: '0,00',
    geschaeftsmodell: 'Verkauf von Möbeln an private Haushalte im eigenen Haus in Crailsheim, dazu Fertigung und Neubezug von Polstermöbeln für das eigene Haus und für Hotels und Praxen in der Region',
    indikatoren: 'Konzernumsatz, Konzernjahresergebnis und Cashflow aus der laufenden Geschäftstätigkeit', bestand: 'sind nicht erkennbar', verlauf_urteil: 'zufriedenstellend',
    finanzrisiken: 'Die Darlehen haben feste Zinsen, Derivate werden nicht eingesetzt. Forderungen bestehen nur gegen wenige bekannte Kunden. Eine Vorschau über 13 Wochen sichert die Zahlungsfähigkeit',
    zahlungsfaehigkeit: 'Der Konzern konnte seine Verpflichtungen jederzeit erfüllen, die Kreditlinie von 50.000 EUR blieb ungenutzt',
  }
  const flags = { freiwillig: true, einheitlich: true, ungesichert: true, bezuege_schutz: false, haftung: false, nachtrag: false, geprueft: false }
  changeReport(db, group, `${y - 1}-12-31`, userId, (d) => {
    Object.assign(d.flags, flags)
    Object.assign(d.values, common, {
      wirkung_zugang: 'Umsatz und Personalaufwand enthalten die Werkstatt für das ganze Jahr', verpflichtungen: '202.776,00', bezuege: '72.000,00', ergebnisverwendung: 'Vortrag auf neue Rechnung', branche_entwicklung: 'Der Möbelhandel verlor bundesweit leicht, die Nachfrage nach Neubezug und Reparatur stieg',
      verlauf_gruende: 'der Erwerb der Polsterwerkstatt und eine stabile Nachfrage im eigenen Haus', prognose_alt: 'keine, der Konzern besteht seit diesem Jahr', prognose: 'einen Umsatz auf dem Niveau des Vorjahres und ein leicht besseres Ergebnis', prognose_annahmen: 'stabile Einkaufspreise und keine längere Schließung der Ausstellung',
      risiken: 'Preise für Stoffe und Schaumstoffe können steigen, ihnen begegnen Rahmenverträge. Fachkräfte sind knapp, deshalb bildet die Werkstatt aus', chancen: 'Eigene Serien haben höhere Spannen als Handelsware, und Hotels lassen häufiger aufarbeiten statt neu zu kaufen',
    })
    d.tables = { arbeitnehmer: [['Verkauf und Verwaltung', '5'], ['Werkstatt', '4']] }
  })
  changeReport(db, group, `${y}-12-31`, userId, (d) => {
    Object.assign(d.flags, { freiwillig: true, ungesichert: true, unbar: false, nahestehende: false, entwicklung: false })
    Object.assign(d.values, common, {
      verpflichtungen: '101.388,00', bezuege: '74.400,00', branche_entwicklung: 'Der Möbelhandel lag bundesweit etwa auf Vorjahresniveau, bei Polstermöbeln gewannen Hersteller aus der Region',
      verlauf_gruende: 'etwas weniger Verkäufe im Möbelhaus bei einer gut ausgelasteten Werkstatt', prognose_alt: 'ein Umsatz auf Vorjahresniveau und ein leicht besseres Ergebnis', prognose_annahmen: 'stabile Einkaufspreise und die volle Auslastung der neuen Anlage ab dem Frühjahr',
      risiken: 'Preise für Stoffe und Schaumstoffe können steigen, ihnen begegnen Rahmenverträge. Fachkräfte sind knapp, deshalb bildet die Werkstatt aus', chancen: 'Die Anlage verkürzt den Zuschnitt, damit kann die Werkstatt mehr Aufträge von Hotels annehmen',
    })
    d.tables = { arbeitnehmer: [['Verkauf und Verwaltung', '5'], ['Werkstatt', '4']] }
    d.own.push({ id: 'eigen.1', section: 'sonstiges', title: 'Investition in der Werkstatt', text: 'Im April nahm die Werkstatt eine Zuschneideanlage in Betrieb. Sie ist zu rund vier Fünfteln über ein Darlehen finanziert.' })
  })
}
