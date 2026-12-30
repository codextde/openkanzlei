import { beforeAll, describe, expect, test } from 'bun:test'
import numbers from '../../src/data/steuernummer.json'
import type { Client } from '../../src/server/module.ts'
import { checkTaxNumber } from '../../src/server/modules/clients/setup.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { defaultsFor, periodFor } from '../../src/web/pages/admin/legal.ts'
import { type Actor, person } from './actors.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let a: Client
let b: Client
let anna: Actor
let limited: Actor
beforeAll(async () => {
  w = await world()
  a = testClient(w.db, { name: 'Alpha GmbH' })
  b = testClient(w.db, { name: 'Beta GmbH' })
  w.db.update('clients', a.id, { notes: 'zahlt spät' })
  anna = await person(w, { email: 'anna@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read', rewe: 'read' } }] })
  limited = await person(w, { email: 'lea@test.example', kind: 'staff', role: 'staff', perms: { stammdaten: 'write', rewe: 'write' }, clients: [{ clientId: a.id, perms: {} }] })
})

describe('tax numbers', () => {
  const states = (numbers as unknown as { states: { land: string; example: { state: string; elster: string } }[] }).states
  test('the examples ELSTER publishes for all 16 states are right, and wrong with another check digit', () => {
    expect(states).toHaveLength(16)
    for (const { land, example } of states) {
      const office = example.elster.slice(0, 4)
      expect([land, checkTaxNumber(example.state, land, office)]).toEqual([land, { ok: true, problem: null, office: { nr: office, name: expect.any(String) } }])
      const other = `${example.state.slice(0, -1)}${(Number(example.state.at(-1)) + 1) % 10}`
      expect([land, checkTaxNumber(other, land, office).problem]).toEqual([land, expect.stringContaining('Prüfziffer')])
    }
  })
  test('a wrong length and an unknown state are named', () => {
    expect(checkTaxNumber('12', 'BW').problem).toContain('Ziffern')
    expect(checkTaxNumber('84/081/50815', 'XX').problem).toContain('Bundesland')
  })
})

test('defaults by legal form: books for merchants (§§ 238, 241a HGB), EÜR for the others (§ 4 Abs. 3 EStG)', () => {
  expect(defaultsFor('gmbh').profitMethod).toBe('bilanz')
  expect(defaultsFor('kg').profitMethod).toBe('bilanz')
  expect(defaultsFor('freiberufler')).toEqual({ profitMethod: 'euer', vatMethod: 'ist', vatPeriod: 'quarter' })
  expect(defaultsFor('privat').vatMethod).toBe('none')
})
test('§ 18 Abs. 2 UStG: monthly above 9,000 €, by quarter above 2,000 €, otherwise only the yearly return', () => {
  expect([900_001, 900_000, 200_001, 200_000, 0].map(periodFor)).toEqual(['month', 'quarter', 'quarter', 'year', 'year'])
})

describe('new client', () => {
  test('wrong IBAN and VAT number are refused, right ones stored without spaces', async () => {
    const base = { number: 5000, name: 'Gamma UG', state: 'BW', legalForm: 'ug', chart: 'skr03', profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'month', fiscalYearStart: '2026-01-01' }
    await expect(w.call('clients.create', { ...base, iban: 'DE89 3704 0044 0532 0130 01' })).rejects.toThrow('IBAN')
    await expect(w.call('clients.create', { ...base, vatId: 'DE123456789' })).rejects.toThrow('USt-IdNr')
    const { id } = await w.call('clients.create', { ...base, iban: 'DE89 3704 0044 0532 0130 00', vatId: 'DE 123456788' })
    expect(w.db.one('SELECT iban, vatId FROM clients WHERE id = ?', [id])).toEqual({ iban: 'DE89370400440532013000', vatId: 'DE123456788' })
  })
  test('a short first year (§ 8b EStDV) and the next one after it', async () => {
    const { id } = await w.call('clients.create', { number: 5001, name: 'Delta GmbH', state: 'BW', legalForm: 'gmbh', chart: 'skr04', profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'month', fiscalYearStart: '2026-04-15', fiscalYearEnd: '2026-12-31' })
    await w.call('clients.addYear', { clientId: id, start: '2027-01-01' })
    const client = await w.call('clients.get', { clientId: id })
    expect(client.fiscalYears.map((y: { start: string; end: string }) => [y.start, y.end])).toEqual([['2027-01-01', '2027-12-31'], ['2026-04-15', '2026-12-31']])
    await expect(w.call('clients.addYear', { clientId: id, start: '2028-01-01', end: '2029-03-31' })).rejects.toThrow()
  })
  test('the setup of another client is copied, never over what exists and never from a client without right', async () => {
    w.db.insert('costCenters', { clientId: b.id, dimension: 1, nr: '10', name: 'Werkstatt' })
    w.db.insert('costCenters', { clientId: b.id, dimension: 1, nr: '20', name: 'Laden' })
    w.db.insert('costCenters', { clientId: a.id, dimension: 1, nr: '10', name: 'Eigener Name' })
    expect(await w.call('clients.copySetup', { clientId: a.id, fromId: b.id })).toMatchObject({ costCenters: 1 })
    expect(w.db.value<string>('SELECT name FROM costCenters WHERE clientId = ? AND nr = ?', [a.id, '10'])).toBe('Eigener Name')
    await expect(limited.call('clients.copySetup', { clientId: a.id, fromId: b.id })).rejects.toThrow('Recht')
  })
})

describe('years', () => {
  test('a closed year takes no bookings, a used one cannot be deleted', async () => {
    const c = testClient(w.db)
    const [year] = (await w.call('clients.get', { clientId: c.id })).fiscalYears
    post(w.db, c.id, [{ date: '2026-03-05', amount: 100, side: 'S', account: '1200', contra: '8400', text: 'x' }])
    await w.call('clients.addYear', { clientId: c.id, start: '2027-01-01' })
    await expect(w.call('clients.removeYear', { clientId: c.id, id: year.id })).rejects.toThrow('gebucht')
    const next = (await w.call('clients.get', { clientId: c.id })).fiscalYears[0]
    w.db.update('fiscalYears', next.id, { status: 'closed' })
    expect(() => post(w.db, c.id, [{ date: '2027-01-05', amount: 100, side: 'S', account: '1200', contra: '8400', text: 'x' }])).toThrow()
    expect(await w.call('clients.removeYear', { clientId: c.id, id: next.id })).toBe(true)
    await expect(w.call('clients.setBasis', { clientId: c.id, chart: 'skr04', accountLength: 4 })).rejects.toThrow('Buchungen')
  })
  test('the year of another client is out of reach', async () => {
    const other = (await w.call('clients.get', { clientId: b.id })).fiscalYears[0]
    await expect(w.call('clients.removeYear', { clientId: a.id, id: other.id })).rejects.toThrow('gibt es nicht')
  })
})

describe('the client side', () => {
  test('sees the own master data without internal notes, and changes nothing', async () => {
    const client = await anna.call('clients.get', { clientId: a.id })
    expect(client.notes).toBeNull()
    expect((await w.call('clients.get', { clientId: a.id })).notes).toBe('zahlt spät')
    for (const [name, input] of [['clients.access', {}], ['clients.history', {}], ['clients.update', { name: 'x' }], ['clients.setBasis', { chart: 'skr04', accountLength: 4 }]] as const) await expect(anna.call(name, { clientId: a.id, ...input })).rejects.toThrow()
    await expect(anna.call('clients.get', { clientId: b.id })).rejects.toThrow()
  })
  test('even with the right to edit, a client login does not change the master data', async () => {
    const eve = await person(w, { email: 'eve@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'write' } }] })
    await expect(eve.call('clients.update', { clientId: a.id, taxNumber: '1' })).rejects.toThrow('nur Ihre Kanzlei')
  })
  test('only what changed is stored and logged', async () => {
    const count = () => w.db.value<number>("SELECT COUNT(*) FROM auditLog WHERE entity = 'client' AND clientId = ?", [a.id])!
    const before = count()
    await w.call('clients.update', { clientId: a.id, name: a.name })
    expect(count()).toBe(before)
    await w.call('clients.update', { clientId: a.id, name: a.name, city: 'Ulm' })
    expect((await w.call('clients.history', { clientId: a.id }))[0].data).toBe(JSON.stringify({ before: { city: null }, after: { city: 'Ulm' } }))
  })
  test('the list of people shows the rights that count', async () => {
    const people = await w.call('clients.access', { clientId: a.id })
    expect(people.find((p: { email: string }) => p.email === 'anna@alpha.example').levels).toMatchObject({ rewe: 'read', lohn: 'none' })
    expect((await w.call('clients.access', { clientId: b.id })).map((p: { email: string }) => p.email)).toEqual(['admin@test.example'])
  })
})
