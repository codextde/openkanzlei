import { afterAll, afterEach, beforeEach, expect, mock, setSystemTime, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { pace, runVatIds, workVatIds } from '../../src/server/modules/vat/vatidRun.ts'
import { person } from '../admin/actors.ts'
import { testClient, world } from '../helpers.ts'

/** Checking all customers after the rules of the BZSt (§ 18e UStG, Abschnitt 18e.1 UStAE). */
const w = await world()
const { db, call } = w
db.run("UPDATE sessions SET expiresAt = '2099-01-01T00:00:00.000Z'")
const real = globalThis.fetch
const usualPause = pace.pause
pace.pause = 0
afterAll(() => void (setSystemTime(), (pace.pause = usualPause)))

type Question = { anfragendeUstid: string; angefragteUstid: string; firmenname?: string; ort?: string }
const asked: Question[] = []
let down: string[] = []
let answer: (q: Question) => Record<string, unknown> | Error
const good = (q: Question) => ({ id: `id-${asked.length}`, anfrageZeitpunkt: '2027-03-02T10:00:00+01:00', status: 'evatr-0000', ...(q.firmenname ? { ergFirmenname: 'A', ergOrt: 'A' } : {}) })
let day = 0
beforeEach(() => {
  // A week further each time: old questions do not count towards the limit of the minute.
  setSystemTime(new Date(Date.UTC(2027, 2, 2 + 7 * day++, 7)))
  asked.length = 0
  down = []
  answer = good
  db.run('DELETE FROM vatIdQueue')
  globalThis.fetch = mock((url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith('/eu_mitgliedstaaten')) return Promise.resolve(Response.json(['AT', 'NL', 'FR', 'IT', 'PL'].map((alpha2) => ({ alpha2, name: alpha2, verfuegbar: !down.includes(alpha2) }))))
    const q = JSON.parse(String(init?.body)) as Question
    asked.push(q)
    const a = answer(q)
    return a instanceof Error ? Promise.reject(a) : Promise.resolve(Response.json(a))
  }) as unknown as typeof fetch
})
afterEach(() => void (globalThis.fetch = real))
const later = (hours: number) => setSystemTime(new Date(Date.now() + hours * 3_600_000))

let account = 10_100
const customer = (c: Client, vatId: string | null, more: Record<string, unknown> = {}) => savePartner(db, c, { kind: 'customer', name: `Kunde ${vatId}`, account: String(++account), vatId, city: 'Wien', country: 'AT', ...more })
const make = (more: Record<string, unknown> = {}) => testClient(db, { vatId: 'DE136695976', ...more })
const states = async (c: Client) => Object.fromEntries((await call('vat.vatIds', { clientId: c.id })).items.map((i: { vatId: string; state: string }) => [i.vatId, i.state]))

test('all foreign numbers of the customers, one after the other, with name and city as qualified confirmation', async () => {
  const c = make()
  customer(c, 'ATU12345675', { name: 'Moser GmbH' })
  customer(c, 'NL123456789B13', { city: null })
  customer(c, 'FR12345678901')
  customer(c, 'ATU99')
  customer(c, 'DE136695976')
  customer(c, null)
  savePartner(db, c, { kind: 'supplier', name: 'Lieferant', account: '70100', vatId: 'IT12345670017' })
  expect(await call('vat.vatIds', { clientId: c.id })).toMatchObject({ german: 1, own: 'DE136695976', waiting: 0 })
  expect(await states(c)).toEqual({ ATU12345675: 'none', NL123456789B13: 'none', FR12345678901: 'none', ATU99: 'form' })
  answer = (q) => (q.angefragteUstid.startsWith('FR') ? { status: 'evatr-2001', id: 'x', anfrageZeitpunkt: '' } : { ...good(q), ...(q.angefragteUstid.startsWith('AT') ? { ergFirmenname: 'B' } : {}) })
  expect(await call('vat.queueVatIds', { clientId: c.id, which: 'all' })).toEqual({ queued: 3 })
  await workVatIds(db)
  expect(asked.map((q) => [q.anfragendeUstid, q.angefragteUstid, q.firmenname ?? null])).toEqual([['DE136695976', 'FR12345678901', 'Kunde FR12345678901'], ['DE136695976', 'NL123456789B13', null], ['DE136695976', 'ATU12345675', 'Moser GmbH']])
  expect(await states(c)).toEqual({ ATU12345675: 'differs', NL123456789B13: 'simple', FR12345678901: 'invalid', ATU99: 'form' })
  // The record received is the proof (Abschnitt 18e.1 Abs. 2 Satz 4 UStAE).
  expect(JSON.parse(db.value<string>("SELECT answer FROM vatIdChecks WHERE clientId = ? AND vatId = 'ATU12345675'", [c.id])!)).toMatchObject({ status: 'evatr-0000', ergFirmenname: 'B' })
  expect(await call('vat.vatIds', { clientId: c.id })).toMatchObject({ waiting: 0 })
})

test('only the chosen ones: what was never asked or is not in order', async () => {
  const c = make()
  for (const id of ['ATU12345675', 'NL123456789B13']) customer(c, id)
  await call('vat.checkVatId', { clientId: c.id, vatId: 'ATU12345675', service: 'evatr' })
  expect(await call('vat.queueVatIds', { clientId: c.id, which: 'open' })).toEqual({ queued: 1 })
  await workVatIds(db)
  expect(asked.map((q) => q.angefragteUstid)).toEqual(['ATU12345675', 'NL123456789B13'])
  await expect(call('vat.queueVatIds', { clientId: c.id, which: 'open' })).rejects.toThrow('nichts zu prüfen')
})

test('at most ten in one pass, the rest a minute later; stopping empties the list', async () => {
  const c = make()
  for (let n = 0; n < 23; n++) customer(c, `ATU123456${String(n).padStart(2, '0')}`)
  await call('vat.queueVatIds', { clientId: c.id, which: 'all' })
  await workVatIds(db)
  expect(asked).toHaveLength(10)
  later(1 / 50)
  await workVatIds(db)
  expect(asked).toHaveLength(20)
  expect(await call('vat.vatIds', { clientId: c.id })).toMatchObject({ waiting: 3 })
  await call('vat.stopVatIds', { clientId: c.id })
  later(1 / 50)
  await workVatIds(db)
  expect(asked).toHaveLength(20)
})

test('session used up (evatr-0008): a simple question first, then the qualified one again', async () => {
  const c = make()
  customer(c, 'ATU12345675')
  answer = (q) => (asked.length === 1 ? { status: 'evatr-0008', anfrageZeitpunkt: '' } : good(q))
  await call('vat.queueVatIds', { clientId: c.id, which: 'all' })
  await workVatIds(db)
  expect(asked.map((q) => Boolean(q.firmenname))).toEqual([true, false, true])
  expect(await states(c)).toEqual({ ATU12345675: 'valid' })
})

test('no answer: not repeated at once but at another time of day, and after five tries it is left for the user', async () => {
  const c = make()
  customer(c, 'ATU12345675')
  answer = () => ({ status: 'evatr-2004', anfrageZeitpunkt: '' })
  await call('vat.queueVatIds', { clientId: c.id, which: 'all' })
  await workVatIds(db)
  await workVatIds(db)
  expect(asked).toHaveLength(1)
  for (let n = 2; n <= 5; n++) {
    later(3)
    await workVatIds(db)
    expect(asked).toHaveLength(n)
  }
  later(24)
  await workVatIds(db)
  expect(asked).toHaveLength(5)
  const view = await call('vat.vatIds', { clientId: c.id })
  expect([view.waiting, view.items[0].state, view.items[0].error]).toEqual([0, 'none', expect.stringContaining('nicht möglich')])
  answer = good
  await call('vat.queueVatIds', { clientId: c.id, which: 'open' })
  await workVatIds(db)
  expect(await states(c)).toEqual({ ATU12345675: 'valid' })
})

test('a member state that is away is not asked; the others are', async () => {
  const c = make()
  customer(c, 'ATU12345675')
  customer(c, 'NL123456789B13')
  down = ['AT']
  await call('vat.queueVatIds', { clientId: c.id, which: 'all' })
  await workVatIds(db)
  expect(asked.map((q) => q.angefragteUstid)).toEqual(['NL123456789B13'])
  expect((await call('vat.vatIds', { clientId: c.id })).items[0]).toMatchObject({ waiting: true, error: expect.stringContaining('Österreich') })
})

test('between 23 and 5 o’clock nothing goes out', async () => {
  const c = make()
  customer(c, 'ATU12345675')
  // 23:30 and 4:30 in Berlin, winter time.
  setSystemTime(new Date(Date.UTC(2027, 10, 2, 22, 30)))
  await call('vat.queueVatIds', { clientId: c.id, which: 'all' })
  await workVatIds(db)
  setSystemTime(new Date(Date.UTC(2027, 10, 3, 3, 30)))
  await workVatIds(db)
  expect(asked).toHaveLength(0)
  expect(await call('vat.vatIds', { clientId: c.id })).toMatchObject({ waiting: 1, night: true })
  setSystemTime(new Date(Date.UTC(2027, 10, 3, 4, 1)))
  await workVatIds(db)
  expect(asked).toHaveLength(1)
})

test('offline: everything waits half an hour', async () => {
  const c = make()
  customer(c, 'ATU12345675')
  customer(c, 'NL123456789B13')
  answer = () => new Error('offline')
  await call('vat.queueVatIds', { clientId: c.id, which: 'all' })
  await workVatIds(db)
  expect(asked).toHaveLength(1)
  answer = good
  later(0.6)
  await workVatIds(db)
  expect(asked).toHaveLength(3)
})

test('the client needs a number of its own, and a refused one stops the client', async () => {
  setSetting(db, 'firm', { name: 'Testkanzlei', vatId: 'DE136695976' })
  const without = make({ vatId: null })
  customer(without, 'ATU12345675')
  await expect(call('vat.queueVatIds', { clientId: without.id, which: 'all' })).rejects.toThrow('eigene deutsche USt-IdNr.')
  await expect(call('vat.checkVatId', { clientId: without.id, vatId: 'ATU12345675', service: 'evatr' })).rejects.toThrow('eigene deutsche USt-IdNr.')
  const c = make()
  customer(c, 'ATU12345675')
  customer(c, 'NL123456789B13')
  answer = () => ({ status: 'evatr-2005', anfrageZeitpunkt: '' })
  await call('vat.queueVatIds', { clientId: c.id, which: 'all' })
  await workVatIds(db)
  expect(asked).toHaveLength(1)
  expect((await call('vat.vatIds', { clientId: c.id })).items.map((i: { waiting: boolean; error: string }) => [i.waiting, i.error])).toEqual([[false, expect.stringContaining('eigene')], [false, expect.stringContaining('eigene')]])
})

test('schedule: off at first; then quarterly, only customers of the last twelve months, with a notice about new invalid ones', async () => {
  for (const { id } of db.all<{ id: number }>('SELECT id FROM clients')) db.update('clients', id, { archived: true })
  const c = make({ name: 'Plan GmbH' })
  const quiet = make({ name: 'Ruhe GmbH' })
  const old = customer(c, 'ATU11111111')
  db.update('partners', old, { createdAt: '2024-01-01T00:00:00.000Z' })
  customer(c, 'ATU12345675')
  customer(quiet, 'ATU12345675')
  post(db, c.id, [{ date: '2026-12-10', amount: 100_00, side: 'S', account: String(account - 1), contra: '8125', vatId: 'ATU12345675' }])
  await runVatIds(db)
  expect(asked).toHaveLength(0)
  await call('vat.saveVatIdPlan', { every: 'quarter' })
  await call('vat.setVatIdPlan', { clientId: quiet.id, every: 'off' })
  await runVatIds(db)
  expect(asked.map((q) => q.angefragteUstid)).toEqual(['ATU12345675'])
  later(24 * 60)
  await runVatIds(db)
  expect(asked).toHaveLength(1)
  answer = () => ({ status: 'evatr-2006', id: 'x', anfrageZeitpunkt: '', gueltigBis: '2027-05-31' })
  later(24 * 35)
  await runVatIds(db)
  expect(asked).toHaveLength(2)
  expect((await call('vat.vatIds', { clientId: c.id })).items.find((i: { vatId: string }) => i.vatId === 'ATU12345675').check).toMatchObject({ code: 'evatr-2006', validTo: '2027-05-31' })
  expect(db.all("SELECT title, href FROM notices WHERE clientId = ?", [c.id])).toEqual([{ title: 'USt-IdNr. ATU12345675 ist nicht mehr gültig', href: `/m/${c.id}/zm?tab=nummern` }])
  // What a user asks for goes to every customer, however long ago the last sale was.
  expect(await call('vat.queueVatIds', { clientId: c.id, which: 'all' })).toEqual({ queued: 2 })
})

test('the demo firm sends nothing', async () => {
  const c = make()
  customer(c, 'ATU12345675')
  setSetting(db, 'demo', true)
  await expect(call('vat.queueVatIds', { clientId: c.id, which: 'all' })).rejects.toThrow('Demo')
  await expect(call('vat.checkVatId', { clientId: c.id, vatId: 'ATU12345675', service: 'evatr' })).rejects.toThrow('Demo')
  setSetting(db, 'demo', false)
  expect(asked).toHaveLength(0)
})

test('all clients of the firm: totals, the list of what is not in order, and only the clients one looks after', async () => {
  const a = make({ name: 'Alpha GmbH' })
  const b = make({ name: 'Beta GmbH' })
  customer(a, 'ATU12345675', { name: 'Moser GmbH' })
  customer(b, 'NL123456789B13')
  const staff = await person(w, { email: 'ust@kanzlei.example', kind: 'staff', role: 'staff', perms: { stammdaten: 'read', steuern: 'write' }, clients: [{ clientId: a.id, perms: { stammdaten: 'read', steuern: 'write' } }] })
  const owner = await person(w, { email: 'chef@alpha.example', clients: [{ clientId: a.id, perms: { stammdaten: 'read', steuern: 'commit' } }] })
  answer = () => ({ status: 'evatr-2001', id: 'x', anfrageZeitpunkt: '' })
  expect(await staff.call('vat.queueFirmVatIds', { which: 'open' })).toEqual({ queued: 1, clients: 1, without: 0 })
  await workVatIds(db)
  const firm = await staff.call('vat.firmVatIds')
  expect(firm.clients).toMatchObject([{ clientId: a.id, total: 1, bad: 1, open: 0 }])
  expect(firm.problems).toMatchObject([{ clientId: a.id, clientName: 'Alpha GmbH', vatId: 'ATU12345675', name: 'Moser GmbH', state: 'invalid' }])
  await expect(staff.call('vat.vatIds', { clientId: b.id })).rejects.toThrow()
  await expect(staff.call('vat.queueVatIds', { clientId: b.id, which: 'all' })).rejects.toThrow()
  expect((await staff.fetch(`vat/${b.id}/vat-ids/2027/pdf`)).status).toBe(403)
  await expect(staff.call('vat.saveVatIdPlan', { every: 'month' })).rejects.toThrow()
  // The client sees the list, but asking is the firm's work.
  expect((await owner.call('vat.vatIds', { clientId: a.id })).items).toHaveLength(1)
  await expect(owner.call('vat.queueVatIds', { clientId: a.id, which: 'all' })).rejects.toThrow('Kanzlei')
  await expect(owner.call('vat.firmVatIds')).rejects.toThrow()
  const pdf = await w.fetch(`vat/${a.id}/vat-ids/2027/pdf`)
  expect([pdf.status, (await pdf.text()).slice(0, 5)]).toEqual([200, '%PDF-'])
})
