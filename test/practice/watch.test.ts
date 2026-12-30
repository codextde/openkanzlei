import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addDays, addMonths } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { margins, notifyWarnings, usualWatch, type Warning, warnings } from '../../src/server/modules/practice/watch.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
// A Tuesday; March, so that a quarter of a yearly budget has passed.
const now = '2026-03-10'
let w: World
let me: number
let mia: Actor
let a: Client
let b: Client
const stamp = { createdAt: `${now}T08:00:00.000Z` }
const engagement = (o: object) => w.db.insert('engagements', { clientId: a.id, year: 2026, kind: 'advice', title: `Auftrag ${crypto.randomUUID()}`, status: 'working', budgetMinutes: 600, billing: 'none', ...stamp, ...o })
const hours = (clientId: number, minutes: number, o: object = {}) => w.db.insert('workTimes', { userId: me, date: addDays(now, -3), minutes, clientId, activity: 'BER', billable: 1, rate: 12_000, cost: 6_000, ...stamp, ...o })
const invoice = (clientId: number, net: number, o: object = {}) => w.db.insert('feeInvoices', { number: crypto.randomUUID(), kind: 'invoice', clientId, status: 'issued', date: addDays(now, -40), due: addDays(now, -26), title: 'Rechnung', net, vat: 0, gross: net, ...stamp, ...o })
const deadline = (o: object) => w.db.insert('deadlines', { clientId: a.id, kind: 'other', title: 'Frist', due: addDays(now, 2), notice: now, source: 'manual', status: 'open', userId: me, ...stamp, ...o })
const find = (kind: Warning['kind'], s = usualWatch) => warnings(w.db, [a.id, b.id], s, now).filter((x) => x.kind === kind)
const clear = () => { for (const t of ['workTimes', 'engagementMonths', 'engagements', 'staffAbsences']) w.db.run(`DELETE FROM ${t}`) }

beforeAll(async () => {
  w = await world()
  me = w.db.value<number>('SELECT id FROM users LIMIT 1')!
  mia = await person(w, { kind: 'staff', role: 'staff', allClients: true, name: 'Mia Klein', email: 'mia@test.example', perms: { kanzlei: 'write' } })
  a = testClient(w.db, { name: 'Alpha GmbH' })
  b = testClient(w.db, { name: 'Beta GmbH' })
})

describe('hours', () => {
  test('a single order warns at 90 %, and is over at 100 %', () => {
    const [near, over, fine] = [engagement({}), engagement({}), engagement({})]
    hours(a.id, 540, { engagementId: near })
    hours(a.id, 660, { engagementId: over })
    hours(a.id, 539, { engagementId: fine })
    expect(find('budget').map((x) => [x.key, x.level, x.amount])).toEqual([[`budget:${over}`, 'bad', 6_000], [`budget:${near}`, 'warn', null]])
    clear()
  })
  test('monthly work is measured against the months that have passed', () => {
    const [behind, fine] = [engagement({ kind: 'bookkeeping', budgetMinutes: 2400 }), engagement({ kind: 'payroll', budgetMinutes: 2400 })]
    // Three of twelve months: 600 minutes.
    hours(a.id, 660, { engagementId: behind })
    hours(a.id, 600, { engagementId: fine })
    expect(find('budget')).toMatchObject([{ key: `budget:${behind}`, level: 'warn', detail: '11:00 von 10:00 Stunden bis heute geplant, 110 %', amount: 6_000 }])
    clear()
  })
})

test('old work that nobody billed', () => {
  hours(a.id, 60, { date: addDays(now, -61) })
  hours(a.id, 60)
  hours(b.id, 60, { date: addDays(now, -60) })
  expect(find('unbilled')).toMatchObject([{ clientId: a.id, amount: 24_000, level: 'warn' }])
  expect(find('unbilled', { ...usualWatch, unbilledDays: 30 }).map((x) => [x.clientId, x.level]).sort()).toEqual([[a.id, 'bad'], [b.id, 'warn']])
  clear()
})

test('invoices overdue for more than two weeks, one line per client', () => {
  const id = invoice(a.id, 50_000)
  invoice(a.id, 20_000, { due: addDays(now, -15) })
  invoice(b.id, 99_900, { due: addDays(now, -14) })
  w.db.insert('feePayments', { invoiceId: id, date: now, amount: 10_000, method: 'transfer', ...stamp })
  expect(find('fees')).toMatchObject([{ clientId: a.id, amount: 60_000, level: 'warn', title: '2 Rechnungen überfällig', detail: 'seit 26 Tagen, noch nicht gemahnt' }])
})

describe('deadlines', () => {
  test('overdue, nobody in charge, the person away, papers missing', () => {
    deadline({})
    const late = deadline({ due: addDays(now, -3) })
    const alone = deadline({ userId: null })
    const away = deadline({ userId: mia.id })
    deadline({ userId: mia.id, due: addDays(now, 6) })
    deadline({ due: addDays(now, 8), userId: null })
    const books = engagement({ kind: 'bookkeeping', budgetMinutes: 0 })
    w.db.insert('engagementMonths', { engagementId: books, month: '2026-02', status: 'waiting', changedAt: stamp.createdAt })
    const vat = deadline({ kind: 'ustva' })
    w.db.insert('staffAbsences', { userId: mia.id, kind: 'vacation', start: now, end: addDays(now, 2), ...stamp })
    const got = Object.fromEntries(find('deadline').map((x) => [x.key, [x.level, x.detail.split(', ')[1]]]))
    expect(got).toEqual({
      [`deadline:${late}`]: ['bad', 'seit 3 Tagen überfällig'], [`deadline:${alone}`]: ['warn', 'niemand zuständig'], [`deadline:${away}`]: ['bad', 'Mia Klein ist bis dahin nicht da'], [`deadline:${vat}`]: ['warn', 'Unterlagen fehlen noch'],
    })
    // Somebody acts for her: no warning.
    w.db.insert('substitutes', { userId: mia.id, substituteId: me, start: addDays(now, 1), end: addDays(now, 2), createdAt: stamp.createdAt })
    expect(find('deadline').some((x) => x.key === `deadline:${away}`)).toBe(false)
    clear()
  })
})

test('margin per client: fee and open work against the cost of the hours', () => {
  // Alpha: 700.00 invoiced above, 20 hours at 60.00 cost, 5 of them still to be billed at 120.00.
  hours(a.id, 900, { billable: 0 })
  hours(a.id, 300)
  hours(b.id, 599, { billable: 0 })
  expect(margins(w.db, JSON.stringify([a.id]), now)).toEqual([{ clientId: a.id, name: 'Alpha GmbH', income: 130_000, cost: 120_000, minutes: 1200 }])
  expect(find('margin')).toMatchObject([{ clientId: a.id, level: 'warn', amount: 10_000 }])
  hours(a.id, 200, { billable: 0 })
  expect(find('margin')).toMatchObject([{ level: 'bad', amount: -10_000 }])
  hours(a.id, 600, { date: addMonths(now, -13), billable: 0 })
  expect(find('margin')).toMatchObject([{ amount: -10_000 }])
})

test('put aside with a reason, for the management only; what is new is told once', async () => {
  await expect(mia.call('practice.watch')).rejects.toThrow('Recht')
  const { items } = await w.call('practice.watch')
  const late = items.find((x: Warning) => x.level === 'bad' && x.kind === 'deadline')
  await expect(w.call('practice.muteWarning', { key: late.key, until: '2020-01-01', reason: 'Ist geklärt' })).rejects.toThrow('zwölf Monaten')
  const until = addDays(new Date().toISOString().slice(0, 10), 10)
  await w.call('practice.muteWarning', { key: late.key, until, reason: 'Ist geklärt' })
  const after = await w.call('practice.watch')
  expect(after.items.some((x: Warning) => x.key === late.key)).toBe(false)
  expect(after.muted).toMatchObject([{ key: late.key, reason: 'Ist geklärt' }])
  const told = () => w.db.value<number>("SELECT COUNT(*) FROM notices WHERE title LIKE 'Frühwarnung%'")
  notifyWarnings(w.db, 5)
  expect(told()).toBe(0)
  notifyWarnings(w.db, 7)
  notifyWarnings(w.db, 8)
  expect(told()).toBe(1)
})
