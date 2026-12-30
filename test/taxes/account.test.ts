import { beforeAll, describe, expect, test } from 'bun:test'
import { addDays, addMonths, today } from '../../src/core/dates.ts'
import { lateCharges } from '../../src/core/tax/deadlines.ts'
import type { Client } from '../../src/server/module.ts'
import { takeReturns } from '../../src/server/modules/taxes/fromReturns.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { Db } from '../../src/server/db.ts'
import { taxSchema } from '../../src/server/modules/taxes/schema.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const bw = { state: 'BW' } as const
const account = (c: Client) => w.call('taxes.account', { clientId: c.id })
const at = new Date().toISOString()
/** A return as the VAT module leaves it when it was filed. */
const vat = (c: Client, kind: 'ustva' | 'sva' | 'ust', period: string, payable: number, filedAt: string, corrected = false) =>
  w.db.insert('vatReturns', { clientId: c.id, kind, period, figures: '{}', payable, corrected, status: 'filed', filedAt, createdAt: at })
const wage = (c: Client, period: string, amount: number, sentAt: string, corrected = false) =>
  w.db.insert('filings', { clientId: c.id, type: 'LStA', period, title: `Lohnsteuer-Anmeldung ${period}`, version: '2026', xml: '<a/>', summary: '[]', amount, corrected, status: 'accepted', sentAt: `${sentAt}T09:00:00.000Z`, createdAt: at })

describe('Säumniszuschläge, § 240 AO', () => {
  test('je angefangenem Monat 1 % des rückständigen, auf 50 € abgerundeten Betrags', () => {
    // Due on Tuesday, 10 February 2026; the grace period ends on Friday, 13 February.
    expect(lateCharges(1_234_00, [], '2026-02-10', '2026-02-13', bw)).toBe(0)
    expect(lateCharges(1_234_00, [], '2026-02-10', '2026-02-16', bw)).toBe(12_00)
    expect(lateCharges(1_234_00, [], '2026-02-10', '2026-03-11', bw)).toBe(24_00)
  })
  test('eine Zahlung in der Schonfrist kostet nichts, eine spätere nur bis zu ihrem Tag', () => {
    expect(lateCharges(1_234_00, [{ date: '2026-02-13', amount: 1_234_00 }], '2026-02-10', '2026-12-01', bw)).toBe(0)
    expect(lateCharges(1_234_00, [{ date: '2026-03-05', amount: 1_234_00 }], '2026-02-10', '2026-12-01', bw)).toBe(12_00)
  })
  test('nach einer Teilzahlung zählt nur der Rest', () => {
    // First month on 1,200 euro, second and third on 200 euro.
    expect(lateCharges(1_234_00, [{ date: '2026-03-05', amount: 1_000_00 }], '2026-02-10', '2026-05-01', bw)).toBe(12_00 + 2_00 + 2_00)
  })
})

describe('Umsatzsteuer und Lohnsteuer auf dem Steuerkonto', () => {
  test('abgegebene Anmeldungen stehen mit Betrag und Fälligkeit da, eine berichtigte mit dem Unterschied', async () => {
    const c = testClient(w.db)
    vat(c, 'sva', '2026', 900_00, '2026-02-05')
    vat(c, 'ustva', '2026-03', 2_000_00, '2026-04-09')
    vat(c, 'ustva', '2026-03', 2_150_00, '2026-05-20', true)
    vat(c, 'ustva', '2026-04', -300_00, '2026-05-08')
    wage(c, '2026-03', 780_00, '2026-04-08')
    takeReturns(w.db, c)
    takeReturns(w.db, c)
    const { dues } = await account(c)
    expect(dues.map((d: any) => [d.title, d.due, d.amount]).sort()).toEqual([
      ['Lohnsteuer März 2026', '2026-04-10', 780_00],
      ['Umsatzsteuer April 2026', '2026-05-08', -300_00],
      ['Umsatzsteuer März 2026', '2026-04-10', 150_00],
      ['Umsatzsteuer März 2026', '2026-04-10', 2_000_00],
      ['Umsatzsteuer-Sondervorauszahlung 2026', '2026-02-10', 900_00],
    ])
  })
  test('die Jahreserklärung ist einen Monat nach der Abgabe fällig, § 18 Abs. 4 UStG', async () => {
    const c = testClient(w.db)
    vat(c, 'ust', '2025', 412_00, '2026-07-06')
    takeReturns(w.db, c)
    expect((await account(c)).dues[0]).toMatchObject({ title: 'Umsatzsteuer 2025', year: 2025, due: '2026-08-06', amount: 412_00 })
  })
  test('Zahlungen kommen aus den Büchern, die am Fälligkeitstag zuerst', async () => {
    const c = testClient(w.db)
    for (const [period, filed] of [['2026-01', '2026-02-09'], ['2026-02', '2026-03-09'], ['2026-03', '2026-04-09']] as const) wage(c, period, 500_00, filed)
    takeReturns(w.db, c)
    const pay = (date: string) => post(w.db, c.id, [{ date, amount: 500_00, side: 'S', account: '1741', contra: '1200', taxKey: '40' }])
    pay('2026-03-10')
    pay('2026-05-04')
    const by = Object.fromEntries((await account(c)).dues.map((d: any) => [d.period, d]))
    expect(by['2026-02']).toMatchObject({ open: 0, payments: [{ date: '2026-03-10', amount: 500_00, id: null, note: 'Aus den Büchern' }] })
    expect(by['2026-01']).toMatchObject({ open: 0, payments: [{ date: '2026-05-04' }] })
    // Paid late: 10 February to 4 May are three started months.
    expect(by['2026-01'].charge).toBe(15_00)
    expect(by['2026-03'].open).toBe(500_00)
  })
  test('eine verspätete Anmeldung kostet erst ab der Abgabe, § 240 Abs. 1 Satz 3 AO; ein eingetragener Zuschlag ersetzt den errechneten', async () => {
    const c = testClient(w.db)
    const filed = addDays(today(), -20)
    const period = addMonths(filed, -6).slice(0, 7)
    vat(c, 'ustva', period, 1_000_00, filed)
    takeReturns(w.db, c)
    const row = (await account(c)).dues[0]
    expect(row.charge).toBe(10_00)
    await w.call('taxes.saveDue', { clientId: c.id, tax: 'ust', year: row.year, period, kind: 'fee', due: today(), main: 10_00, note: null })
    const after = await account(c)
    expect(after.dues.find((d: any) => d.id === row.id).charge).toBe(0)
    expect(after.dues.find((d: any) => d.kind === 'fee').title).toStartWith('Zuschlag zur Umsatzsteuer')
  })
  test('eine Überweisung aus der Voranmeldung wird nicht noch einmal angelegt', async () => {
    const c = testClient(w.db)
    const id = vat(c, 'ustva', '2026-06', 640_00, '2026-07-09')
    takeReturns(w.db, c)
    await w.call('taxes.savePayees', { clientId: c.id, office: { name: 'Finanzamt Stuttgart', iban: 'DE02120300000000202051', bic: '' }, city: { name: 'Stadt', iban: '', bic: '' } })
    w.db.insert('bankPayments', { clientId: c.id, kind: 'transfer', purpose: 'tax', name: 'Finanzamt', iban: 'DE02120300000000202051', amount: 640_00, text: 'USt', date: '2026-07-10', ref: `vat:ustva:2026-06:${id}`, createdAt: at })
    const [row] = (await account(c)).dues
    expect(row.orderedAt).toBe('2026-07-10')
    expect(w.call('taxes.orderPayments', { clientId: c.id, ids: [row.id] })).rejects.toThrow('steht schon in der Zahlungsliste')
  })
  test('eine übernommene Zeile lässt sich weder ändern noch löschen', async () => {
    const c = testClient(w.db)
    vat(c, 'ustva', '2026-06', 640_00, '2026-07-09')
    takeReturns(w.db, c)
    const [row] = (await account(c)).dues
    expect(w.call('taxes.removeDue', { clientId: c.id, id: row.id })).rejects.toThrow('kommt aus einer Anmeldung')
  })
})

describe('Kontoauszug des Finanzamts', () => {
  test('neue Beträge kommen dazu, bekannte bleiben, Abweichungen werden eine eigene Zeile', async () => {
    const c = testClient(w.db)
    vat(c, 'ustva', '2026-05', 1_000_00, '2026-06-09')
    vat(c, 'ustva', '2026-06', 1_000_00, '2026-07-09')
    takeReturns(w.db, c)
    const line = { tax: 'ust', kind: 'assessment', due: '2026-06-10', paid: 0, paidOn: null }
    const lines = [
      { ...line, period: '2026-05', amount: 1_000_00, paid: 1_000_00, paidOn: '2026-06-10' },
      { ...line, period: '2026-06', due: '2026-07-10', amount: 1_080_00 },
      { ...line, tax: 'lsta', period: '2026-05', amount: 300_00, paid: 300_00, paidOn: '2026-06-11' },
      { ...line, tax: 'est', period: '2024', due: '2026-06-01', amount: 55_00 },
      { ...line, tax: 'ust', kind: 'fee', period: '2026-05', due: '2026-06-20', amount: 9_50 },
    ]
    expect(await w.call('taxes.saveStatement', { clientId: c.id, date: '2026-08-01', lines })).toEqual({ added: 3, same: 1, changed: 1, payments: 2 })
    expect(await w.call('taxes.saveStatement', { clientId: c.id, date: '2026-08-01', lines })).toEqual({ added: 0, same: 5, changed: 0, payments: 0 })
    const { dues } = await account(c)
    expect(dues.map((d: any) => [d.title, d.amount, d.open]).sort()).toEqual([
      ['Einkommensteuer 2024', 55_00, 55_00], ['Lohnsteuer Mai 2026', 300_00, 0], ['Umsatzsteuer Juni 2026', 1_000_00, 1_000_00],
      ['Umsatzsteuer Juni 2026', 80_00, 80_00], ['Umsatzsteuer Mai 2026', 1_000_00, 0], ['Zuschlag zur Umsatzsteuer Mai 2026', 9_50, 9_50],
    ])
    expect(dues.find((d: any) => d.amount === 80_00).note).toBe('Abweichung laut Kontoauszug vom 01.08.2026')
  })
  test('ein Quartal der Einkommensteuer ist eine Vorauszahlung', async () => {
    const c = testClient(w.db, { legalForm: 'einzelunternehmen', profitMethod: 'euer' })
    await w.call('taxes.saveStatement', { clientId: c.id, date: '2026-08-01', lines: [{ tax: 'est', kind: 'assessment', period: '2026-Q2', due: '2026-06-10', amount: 750_00, paid: 0, paidOn: null }] })
    expect((await account(c)).dues[0]).toMatchObject({ kind: 'prepayment', quarter: 2, title: 'Einkommensteuer, 2. Vorauszahlung 2026' })
  })
})

test('die Umstellung der Tabelle behält Beträge und Zahlungen', () => {
  const db = new Db(':memory:')
  db.run('PRAGMA foreign_keys = ON')
  for (const table of ['clients', 'users', 'documents', 'entries', 'vatReturns', 'filings']) db.run(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY)`)
  for (const sql of taxSchema.slice(0, -1)) db.raw.exec(sql)
  db.run('INSERT INTO clients (id) VALUES (1)')
  const due = db.insert('taxDues', { clientId: 1, tax: 'gewst', year: 2026, kind: 'prepayment', quarter: 1, due: '2026-02-15', main: 500, createdAt: at })
  db.insert('taxPayments', { clientId: 1, dueId: due, date: '2026-02-15', amount: 500, createdAt: at })
  db.raw.exec(taxSchema.at(-1)!)
  expect(db.one('SELECT tax, main FROM taxDues')).toEqual({ tax: 'gewst', main: 500 })
  expect(db.value('SELECT COUNT(*) FROM taxPayments')).toBe(1)
  expect(() => db.insert('taxDues', { clientId: 1, tax: 'gewst', year: 2026, kind: 'prepayment', quarter: 1, due: '2026-02-15', main: 1, createdAt: at })).toThrow()
  expect(() => db.insert('taxDues', { clientId: 1, tax: 'xyz', year: 2026, kind: 'fee', due: '2026-02-15', main: 1, createdAt: at })).toThrow()
})
