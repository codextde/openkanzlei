import { beforeAll, describe, expect, test } from 'bun:test'
import { actionsOf, computeDrinks, type DrinkRow, drinkDates, rateOf } from '../../src/core/tax/reliefs/drinks.ts'
import type { Client } from '../../src/server/module.ts'
import { saveDrink, settleDrinks } from '../../src/server/modules/reliefs/drinks.ts'
import { testClient, type World, world } from '../helpers.ts'
import { person } from '../documents/person.ts'

const euro = (n: number) => Math.round(n * 100)
const row = (change: Partial<DrinkRow> = {}): DrinkRow => ({ id: 1, month: '2028-01', way: 'warehouse', product: 'Cola', sugar: 10.6, litres: 1_000, bought: 0, ...change })
const plain = { small: false, produced: null, makerMonthly: false, buyerMonthly: false }
const place = 'NW' as const

describe('§ 3 ZuckergetränkeStG: Steuer je Liter nach dem Gesamtzuckergehalt', () => {
  test('unter 5 g nichts, dann 0,25 €, 0,30 € ab 7 g und 0,35 € ab 9 g', () => {
    expect([0, 4.9, 5, 6.9, 7, 8.9, 9, 10.6, 60].map((sugar) => rateOf(sugar)?.cents ?? 0)).toEqual([0, 0, 25, 25, 30, 30, 35, 35, 35])
  })
  test('Monat mit drei Getränken: 100.000 l zu 0,35 €, 40.000 l zu 0,30 €, 10.000 l zu 0,25 €', () => {
    const { months, total } = computeDrinks([row({ litres: 100_000 }), row({ id: 2, sugar: 8, litres: 40_000 }), row({ id: 3, sugar: 5, litres: 10_000 }), row({ id: 4, sugar: 2, litres: 5_000 })], plain, place)
    expect(months).toHaveLength(1)
    expect(months[0]!.bands.map((b) => [b.cents, b.litres, b.amount])).toEqual([[25, 10_000, euro(2_500)], [30, 40_000, euro(12_000)], [35, 100_000, euro(35_000)]])
    expect([months[0]!.amount, total]).toEqual([euro(49_500), euro(49_500)])
  })
  test('gerundet wird je Satz, nicht je Zeile', () => {
    // 0.5 l twice at 0.35 €: 0.35 €, not twice 0.18 €
    expect(computeDrinks([row({ litres: 0.5 }), row({ id: 2, litres: 0.5 })], plain, place).total).toBe(35)
  })
})

describe('§§ 6, 7, 14, 15 ZuckergetränkeStG: wer wann anmeldet und zahlt', () => {
  test('Steuerlager und Versandhandel: bis zum 15., fällig am 25. des nächsten Monats', () => {
    // 15 and 25 February 2028 are a Tuesday and a Friday
    for (const way of ['warehouse', 'mailOrder'] as const) expect(drinkDates('2028-01', way, plain, place)).toEqual({ declare: '2028-02-15', due: '2028-02-25' })
  })
  test('§ 108 Abs. 3 AO: am Wochenende der nächste Werktag', () => {
    // 15 April 2028 is the Saturday before Easter, 25 June 2028 a Sunday
    expect(drinkDates('2028-03', 'warehouse', plain, place).declare).toBe('2028-04-18')
    expect(drinkDates('2028-05', 'warehouse', plain, place).due).toBe('2028-06-26')
  })
  test('Hersteller ohne Steuerlager: sofort, auf Antrag wie ein Steuerlager', () => {
    expect(drinkDates('2028-01', 'maker', plain, place)).toEqual({ declare: null, due: null })
    expect(drinkDates('2028-01', 'maker', { ...plain, makerMonthly: true }, place)).toEqual({ declare: '2028-02-15', due: '2028-02-25' })
  })
  test('Bezug aus einem anderen EU-Staat: sofort anmelden, fällig am 25. des nächsten Monats', () => {
    expect(drinkDates('2028-01', 'buyer', plain, place)).toEqual({ declare: null, due: '2028-02-25' })
    expect(drinkDates('2028-01', 'buyer', { ...plain, buyerMonthly: true }, place)).toEqual({ declare: '2028-02-15', due: '2028-02-25' })
  })
})

describe('§ 24 ZuckergetränkeStG: unabhängige Hersteller bis 70.000 Liter im Jahr', () => {
  const small = { ...plain, small: true, produced: 60_000 }
  test('es zählt die Herstellung des Jahres: 70.000 Liter bleiben frei, ein Liter mehr macht alles steuerpflichtig', () => {
    const year = (produced: number) => computeDrinks([row({ litres: 30_000 }), row({ id: 2, month: '2028-07', litres: 10_000 })], { ...small, produced }, place)
    expect(year(70_000)).toMatchObject({ total: 0, free: true })
    expect(year(70_001)).toMatchObject({ total: euro(40_000 * 0.35), free: false })
  })
  test('90.000 Liter hergestellt und 60.000 entnommen: nicht frei, auch wenn 30.000 im Lager bleiben oder ausgeführt werden', () => {
    expect(computeDrinks([row({ sugar: 8, litres: 60_000 })], { ...small, produced: 90_000 }, place)).toMatchObject({ total: euro(18_000), free: false })
  })
  test('ohne die Menge des Jahres gibt es keine Befreiung', () => {
    expect(computeDrinks([row({ sugar: 8, litres: 60_000 })], { ...small, produced: null }, place)).toMatchObject({ total: euro(18_000), free: false })
  })
  test('zugekaufte Getränke aus dem Lager sind nicht frei', () => {
    const { months, total } = computeDrinks([row({ sugar: 8, litres: 60_000 }), row({ id: 2, sugar: 8, litres: 5_000, bought: 1 })], small, place)
    expect([total, months[0]!.litres, months[0]!.bands.map((b) => b.litres)]).toEqual([euro(1_500), 65_000, [5_000]])
  })
  test('nur die eigene Herstellung ist frei, der Bezug aus der EU nicht', () => {
    const r = computeDrinks([row({ way: 'maker', litres: 60_000 }), row({ id: 2, way: 'buyer', litres: 20_000 }), row({ id: 3, way: 'maker', sugar: 3, litres: 50_000 })], small, place)
    expect([r.free, r.total]).toEqual([true, euro(7_000)])
  })
  test('ohne die Angabe gilt die Befreiung nicht', () => {
    expect(computeDrinks([row({ litres: 10 })], plain, place).total).toBe(350)
  })
})

describe('Tabelle, Blatt und Fristen', () => {
  let w: World
  let brewer: Client
  let other: Client
  beforeAll(async () => {
    w = await world()
    brewer = testClient(w.db, { name: 'Quelle Limonaden GmbH', state: 'NW' })
    other = testClient(w.db)
  })
  const c = () => ({ clientId: brewer.id })
  const load = (year = 2098) => w.call('reliefs.drinks', { ...c(), year })
  const deadlines = () => w.db.all<{ title: string; due: string; status: string }>("SELECT title, due, status FROM deadlines WHERE clientId = ? AND ref LIKE 'relief:drinks:%' ORDER BY due", [brewer.id])
  const file = (month: string) => w.db.insert('drinkTaxFiled', { clientId: brewer.id, month, way: 'warehouse', filedOn: '2028-02-10', amount: 1 })

  test('vor 2028 gibt es keine Steuer', async () => {
    await expect(w.call('reliefs.saveDrink', { ...c(), month: '2027-12', way: 'warehouse', product: 'Cola', sugar: 10, litres: 5 })).rejects.toThrow('2028')
    await expect(load(2027)).rejects.toThrow()
  })
  test('eintragen, Frist im Fristenbuch, ändern und löschen räumt sie wieder weg', async () => {
    const { id } = await w.call('reliefs.saveDrink', { ...c(), month: '2098-01', way: 'warehouse', product: 'Cola', sugar: 10.6, litres: 2_000 })
    expect(await load()).toMatchObject({ total: 700_00, months: [{ month: '2098-01', way: 'warehouse', amount: 700_00, filed: null }] })
    expect(deadlines()).toMatchObject([{ title: 'Zuckergetränkesteuer 01/2098 anmelden, zu zahlen bis 25.02.2098', due: '2098-02-17', status: 'open' }])
    settleDrinks(w.db, brewer, 2098)
    expect(deadlines()).toHaveLength(1)
    await w.call('reliefs.saveDrink', { ...c(), id, month: '2098-01', way: 'warehouse', product: 'Cola', sugar: 4, litres: 2_000 })
    expect(deadlines().map((d) => d.status)).not.toContain('open')
    await w.call('reliefs.removeDrink', { ...c(), id })
    expect((await load()).rows).toEqual([])
  })
  test('Angaben gelten für die folgenden Jahre weiter', async () => {
    await w.call('reliefs.saveDrinkFacts', { ...c(), year: 2096, small: true, produced: 50_000, makerMonthly: true, buyerMonthly: false })
    expect((await load(2096)).facts.produced).toBe(50_000)
    // What was produced belongs to one year
    expect((await load(2097)).facts).toEqual({ small: true, produced: null, makerMonthly: true, buyerMonthly: false })
    await w.call('reliefs.saveDrinkFacts', { ...c(), year: 2097, ...plain })
    expect([(await load(2096)).facts.small, (await load(2098)).facts.small]).toEqual([true, false])
  })
  test('Bezieher ohne monatliche Anmeldung: der Zahltag am 25. steht im Fristenbuch und bleibt nach der Anmeldung', async () => {
    const buyer = testClient(w.db, { name: 'Feinkost Nord GmbH', state: 'NW' })
    const at = { clientId: buyer.id }
    const book = () => w.db.all<{ title: string; due: string; status: string }>("SELECT title, due, status FROM deadlines WHERE clientId = ? AND ref LIKE 'relief:drinks:%' ORDER BY id", [buyer.id])
    await w.call('reliefs.saveDrink', { ...at, month: '2098-01', way: 'buyer', product: 'Limo', sugar: 8, litres: 1_000 })
    // At once for the producer: nothing to wait for
    await w.call('reliefs.saveDrink', { ...at, month: '2098-01', way: 'maker', product: 'Limo', sugar: 8, litres: 1_000 })
    expect(book()).toEqual([{ title: 'Zuckergetränkesteuer 01/2098 zahlen, Bezug aus der EU', due: '2098-02-25', status: 'open' }])
    w.db.insert('drinkTaxFiled', { clientId: buyer.id, month: '2098-01', way: 'buyer', filedOn: '2028-02-10', amount: 300_00 })
    settleDrinks(w.db, buyer, 2098)
    expect(book().map((d) => d.status)).toEqual(['open'])
  })
  test('eine Angabe gilt für die Fristen der folgenden Jahre mit', async () => {
    const buyer = testClient(w.db, { name: 'Feinkost Süd GmbH', state: 'NW' })
    const at = { clientId: buyer.id }
    const due = () => w.db.all<{ due: string }>("SELECT due FROM deadlines WHERE clientId = ? AND ref LIKE 'relief:drinks:%' AND status = 'open'", [buyer.id]).map((d) => d.due)
    await w.call('reliefs.saveDrink', { ...at, month: '2098-01', way: 'buyer', product: 'Limo', sugar: 8, litres: 1_000 })
    expect(due()).toEqual(['2098-02-25'])
    await w.call('reliefs.saveDrinkFacts', { ...at, year: 2097, ...plain, buyerMonthly: true })
    expect(due()).toEqual(['2098-02-17'])
  })
  test('ein angemeldeter Monat, der auf 0 € fällt, lässt sich zurücknehmen', async () => {
    const maker = testClient(w.db, { name: 'Brause Ost GmbH', state: 'NW' })
    const at = { clientId: maker.id }
    await w.call('reliefs.saveDrink', { ...at, month: '2095-01', way: 'warehouse', product: 'Limo', sugar: 8, litres: 60_000 })
    w.db.insert('drinkTaxFiled', { clientId: maker.id, month: '2095-01', way: 'warehouse', filedOn: '2028-02-10', amount: 18_000_00 })
    await w.call('reliefs.saveDrinkFacts', { ...at, year: 2095, ...plain, small: true, produced: 60_000 })
    const [month] = (await w.call('reliefs.drinks', { ...at, year: 2095 })).months
    expect(month).toMatchObject({ amount: 0, filed: { amount: 18_000_00 } })
    expect(actionsOf(month, true)).toEqual(['withdraw'])
    await w.call('reliefs.withdrawDrinks', { ...at, month: '2095-01', way: 'warehouse' })
    const [free] = (await w.call('reliefs.drinks', { ...at, year: 2095 })).months
    expect([free.filed, actionsOf(free, true)]).toEqual([null, []])
  })
  test('ein angemeldeter Monat ist gesperrt, bis die Anmeldung zurückgenommen ist', async () => {
    saveDrink(w.db, brewer, { month: '2028-01', way: 'warehouse', product: 'Cola', sugar: 10, litres: 100 })
    file('2028-01')
    await expect(w.call('reliefs.saveDrink', { ...c(), month: '2028-01', way: 'warehouse', product: 'Limo', sugar: 10, litres: 5 })).rejects.toThrow('schon angemeldet')
    expect((await load(2028)).months[0]).toMatchObject({ amount: 35_00, filed: { filedOn: '2028-02-10', amount: 1 } })
    await w.call('reliefs.withdrawDrinks', { ...c(), month: '2028-01', way: 'warehouse' })
    await w.call('reliefs.saveDrink', { ...c(), month: '2028-01', way: 'warehouse', product: 'Limo', sugar: 10, litres: 5 })
    await expect(w.call('reliefs.fileDrinks', { ...c(), month: '2099-01', way: 'warehouse', date: '2028-02-01' })).rejects.toThrow('nichts anzumelden')
  })
  test('das Blatt nennt Sätze, Liter und Tage und sagt, dass der Vordruck fehlt', async () => {
    const text = await (await w.fetch(`reliefs/${brewer.id}/drinks/2028-01/warehouse/sheet.csv`)).text()
    for (const part of ['Quelle Limonaden GmbH', '105', '36,75', '15.02.2028', '25.02.2028', 'Hauptzollamt']) expect(text).toContain(part)
    expect((await w.fetch(`reliefs/${brewer.id}/drinks/2028-01/warehouse/sheet.pdf`)).headers.get('content-type')).toContain('pdf')
    expect((await w.fetch(`reliefs/${brewer.id}/drinks/2028-02/warehouse/sheet.pdf`)).status).toBe(404)
  })
  test('ein anderer Mandant sieht und ändert nichts', async () => {
    const id = (await load(2028)).rows[0].id
    expect((await w.fetch(`reliefs/${other.id}/drinks/2028-01/warehouse/sheet.pdf`)).status).toBe(404)
    await expect(w.call('reliefs.removeDrink', { clientId: other.id, id })).rejects.toThrow('gibt es nicht')
    await expect(w.call('reliefs.saveDrink', { clientId: other.id, id, month: '2028-01', way: 'warehouse', product: '', sugar: 9, litres: 1 })).rejects.toThrow('gibt es nicht')
    const reader = person(w, 'staff', [[brewer.id, { steuern: 'read' }]])
    w.db.update('users', reader.id, { perms: '{}' })
    expect((await reader.call('reliefs.drinks', { ...c(), year: 2028 })).rows).toHaveLength(2)
    await expect(reader.call('reliefs.saveDrink', { ...c(), month: '2028-03', way: 'warehouse', product: '', sugar: 9, litres: 1 })).rejects.toThrow()
  })
})
