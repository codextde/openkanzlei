import { afterAll, beforeEach, describe, expect, setSystemTime, spyOn, test } from 'bun:test'
import { createApp } from '../../src/server/app.ts'
import { getClient } from '../../src/server/access.ts'
import type { Client } from '../../src/server/module.ts'
import { clientDuty } from '../../src/server/modules/cash/duty.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { modules } from '../../src/server/modules/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { createSession } from '../../src/server/modules/system/auth.ts'
import { testClient, type World, world } from '../helpers.ts'

afterAll(() => void setSystemTime())
const on = (day: string) => void setSystemTime(new Date(`${day}T09:00:00Z`))

let w: World
let c: Client
const start = (o: Parameters<typeof testClient>[1] = {}) => {
  c = testClient(w.db, { legalForm: 'einzelunternehmen', ...o })
  for (const y of [2027, 2028, 2029, 2030]) addFiscalYear(w.db, c.id, `${y}-01-01`)
}
/** Sales at 19 % in net euros. */
const sales = (year: number, cash: number, bank: number, account = '8400') => {
  for (const [money, net] of [['1000', cash], ['1200', bank]] as const) if (net) post(w.db, c.id, [{ date: `${year}-03-05`, amount: Math.round(net * 119), side: 'S', account: money, contra: account }])
}
const duty = () => clientDuty(w.db, getClient(w.db, c.id))
const call = <T = any>(name: string, input = {}) => w.call<T>(`cash.${name}`, { clientId: c.id, ...input })

beforeEach(async () => {
  on('2027-02-01')
  w = await world()
  start()
})

describe('§ 146b Abs. 1 AO: more than 100,000 euros in total and 12,000 in cash', () => {
  test('exceeded in 2026: from 1 January 2028 (Art. 101a Abs. 3 EGAO)', () => {
    sales(2026, 15_000, 105_000)
    expect(duty()).toMatchObject({ from: '2028-01-01', mayEnd: null, exempt: null, cause: { year: 2026, turnover: 120_000_00, cash: 15_000_00 }, till: { state: 'none' }, released: null })
  })
  test('both limits to the cent, without the value added tax', () => {
    sales(2026, 12_000, 88_000)
    expect(duty()).toBeNull()
    sales(2026, 0, 0.01 * 100)
    expect(duty()).toMatchObject({ cause: { turnover: 100_001_00, cash: 12_000_00 } })
    start()
    sales(2026, 11_999.99, 200_000)
    expect(duty()).toBeNull()
  })
  test('exceeded for the first time in 2027: from 1 July 2028 (§ 146b Abs. 3 AO)', () => {
    sales(2026, 5_000, 200_000)
    sales(2027, 12_000, 100_000)
    expect(duty()).toMatchObject({ from: '2028-07-01', cause: { year: 2027 } })
  })
  test('two years in a row below the limits end it with the second (§ 146b Abs. 2 AO)', () => {
    sales(2026, 15_000, 105_000)
    sales(2027, 15_000, 105_000)
    sales(2028, 1_000, 105_000)
    on('2029-12-31')
    expect(duty()).toMatchObject({ from: '2028-01-01', mayEnd: '2029-12-31' })
    on('2030-02-01')
    expect(duty()).toBeNull()
  })
  test('letting property is no trade: no duty (Abs. 1 Satz 1), a private person with a farm has one', async () => {
    start({ legalForm: 'gbr' })
    post(w.db, c.id, [{ date: '2026-04-01', amount: 142_800_00, side: 'S', account: '1200', contra: '2752' }, { date: '2026-04-01', amount: 17_850_00, side: 'S', account: '1000', contra: '2752' }])
    expect(duty()).toBeNull()
    start({ legalForm: 'privat' })
    sales(2026, 15_000, 105_000)
    expect(duty()).toBeNull()
    await w.call('industry.activatePack', { clientId: c.id, pack: 'farming' })
    expect(duty()).toMatchObject({ from: '2028-01-01' })
  })
  test('exempt sales in cash: whether they count towards 12,000 euros the law does not say (Abs. 1 Satz 2)', async () => {
    sales(2026, 0, 150_000)
    post(w.db, c.id, [{ date: '2026-04-01', amount: 40_000_00, side: 'S', account: '1000', contra: '8100' }])
    expect(duty()).toMatchObject({ from: '2028-01-01', exempt: 40_000_00, cause: { turnover: 150_000_00, cash: 0 } })
    expect(await call('duty')).toMatchObject({ unsure: true, figures: { exempt: 40_000_00 } })
    sales(2026, 12_000, 0)
    expect(duty()).toMatchObject({ exempt: null, cause: { cash: 12_000_00 } })
  })
  test('private people and offices have no business', () => {
    for (const legalForm of ['privat', 'kommune'] as const) {
      start({ legalForm })
      sales(2026, 15_000, 105_000)
      expect(duty()).toBeNull()
    }
  })
})

describe('§ 19 Abs. 2 UStG: what counts as turnover', () => {
  test('exempt sales of a doctor and a car sold do not, exports do', () => {
    sales(2026, 15_000, 80_000)
    post(w.db, c.id, [{ date: '2026-04-01', amount: 90_000_00, side: 'S', account: '1000', contra: '8100' }, { date: '2026-04-01', amount: 23_800_00, side: 'S', account: '1000', contra: '8820' }])
    expect(duty()).toBeNull()
    post(w.db, c.id, [{ date: '2026-04-02', amount: 6_000_00, side: 'S', account: '1200', contra: '8120' }])
    expect(duty()).toMatchObject({ cause: { turnover: 101_000_00, cash: 15_000_00 } })
  })
  test('a small business without tax: the booked sales', () => {
    start({ vatMethod: 'none' })
    post(w.db, c.id, [{ date: '2026-04-01', amount: 12_000_00, side: 'S', account: '1000', contra: '8195' }, { date: '2026-04-01', amount: 88_000_01, side: 'S', account: '1200', contra: '8195' }])
    expect(duty()).toMatchObject({ cause: { turnover: 100_000_01, cash: 12_000_00 } })
  })
  test('used goods under § 25a UStG count with the whole price', () => {
    post(w.db, c.id, [{ date: '2026-04-01', amount: 99_000_00, side: 'S', account: '1000', contra: '8193' }, { date: '2026-04-01', amount: 11_900_00, side: 'S', account: '1000', contra: '8191' }])
    expect(duty()).toMatchObject({ cause: { turnover: 109_000_00, cash: 109_000_00 } })
  })
})

describe('what was paid in cash', () => {
  const book = () => call<number>('saveBook', { book: { name: 'Theke', account: '1000', start: '2026-01-01', opening: 0, kind: 'till', transfer: 'day', cardAccount: null, costCenter: null, active: true } })
  const report = (bookId: number, gross: number, card: number) => call('saveReport', { bookId, report: { register: 'K1', number: '1', date: '2026-05-04', cases: [{ type: 'Umsatz', rate: 19, gross: gross * 100 }], payments: [{ type: 'Bar', name: 'Bar', amount: (gross - card) * 100 }, { type: 'ECKarte', name: 'girocard', amount: card * 100 }] } })
  test('card payments of a till are none, booked or not', async () => {
    const id = await book()
    sales(2026, 0, 50_000)
    // 71,400 gross are 60,000 net, 80 % by card.
    await report(id, 71_400, 57_120)
    expect(duty()).toBeNull()
    await call('close', { bookId: id, date: '2026-05-31' })
    expect(duty()).toMatchObject({ cause: { turnover: 110_000_00, cash: 12_000_00 }, till: { state: 'till' } })
  })
  test('lines that still wait in the cash book count as well', async () => {
    const id = await book()
    sales(2026, 0, 100_001)
    await call('saveEntry', { bookId: id, entry: { date: '2026-05-04', amount: 14_280_00, text: 'Tageseinnahme', splits: [{ account: '8400', taxKey: null, amount: 14_280_00 }] } })
    expect(duty()).toMatchObject({ cause: { cash: 12_000_00 } })
  })
  test('invoices the customer pays in cash, with the tax of the invoice', () => {
    sales(2026, 0, 90_000)
    post(w.db, c.id, [{ date: '2026-06-01', amount: 21_400_00, side: 'S', account: '10001', contra: '8300', doc1: '77' }])
    post(w.db, c.id, [{ date: '2026-06-10', amount: 10_700_00, side: 'S', account: '1000', contra: '10001', doc1: '77' }])
    expect(duty()).toBeNull()
    post(w.db, c.id, [{ date: '2026-06-20', amount: 2_140_00, side: 'S', account: '1000', contra: '10001', doc1: '77' }])
    expect(duty()).toMatchObject({ cause: { turnover: 110_000_00, cash: 12_000_00 } })
  })
  test('money from the bank or the owner is no turnover', () => {
    sales(2026, 5_000, 200_000)
    post(w.db, c.id, [{ date: '2026-06-01', amount: 30_000_00, side: 'S', account: '1000', contra: '1360' }, { date: '2026-06-01', amount: 30_000_00, side: 'S', account: '1000', contra: '1890' }])
    expect(duty()).toBeNull()
  })
  test('a farm with the flat rate: the sales without the flat tax (§ 24 UStG)', async () => {
    await w.call('industry.activatePack', { clientId: c.id, pack: 'farming' })
    const { settings } = await w.call('industry.farmSettings', { clientId: c.id })
    expect(settings.vat).toBe('flat')
    const account = w.db.value<string>("SELECT nr FROM accountOverrides WHERE clientId = ? AND name LIKE '%Getreide%' ORDER BY nr LIMIT 1", [c.id])!
    // 7.8 % flat rate: 129,360 / 1.078 = 120,000 and 16,170 / 1.078 = 15,000.
    post(w.db, c.id, [{ date: '2026-08-01', amount: 113_190_00, side: 'S', account: '1200', contra: account }, { date: '2026-08-01', amount: 16_170_00, side: 'S', account: '1000', contra: account }])
    expect(duty()).toMatchObject({ cause: { turnover: 120_000_00, cash: 15_000_00 } })
  })
})

describe('who hears about it', () => {
  beforeEach(() => sales(2026, 15_000, 105_000))
  const user = (perms: object) => createSession(w.db, w.db.insert('users', { email: `${Math.random()}@test.example`, name: 'Kollegin', kind: 'staff', role: 'staff', allClients: 1, perms: JSON.stringify(perms), createdAt: new Date().toISOString() }))
  const as = async (cookie: string, name: string, input = {}) => (await createApp({ db: w.db, modules })(new Request(`http://localhost/api/cash.${name}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `ok_session=${cookie}` }, body: JSON.stringify(input) }))).json() as Promise<any>

  test('the page Kasse: the day for everybody there, the figures only with the right to the books', async () => {
    expect(await call('duty')).toMatchObject({ from: '2028-01-01', year: 2026, figures: { turnover: 120_000_00, cash: 15_000_00 } })
    expect(await as(user({ bank: 'write' }), 'duty', { clientId: c.id })).toMatchObject({ from: '2028-01-01', figures: null })
  })
  test('one list for the firm, without clients it does not concern or one may not see', async () => {
    const mine = c
    start()
    expect(await w.call('cash.dutyList')).toMatchObject([{ id: mine.id, from: '2028-01-01', till: { state: 'none' } }])
    expect(await as(user({ rewe: 'read', bank: 'read' }), 'dutyList')).toHaveLength(1)
    expect(await as(user({ rewe: 'read' }), 'dutyList')).toEqual([])
    const file = await w.fetch('cash/duty.csv')
    expect(await file.text()).toContain('"Test GmbH";"01.01.2028"')
  })
  test('a closed year is not read anew for the list, but after it was booked in again', async () => {
    const list = () => w.call<any[]>('cash.dutyList')
    const status = (to: string) => w.db.run("UPDATE fiscalYears SET status = ? WHERE clientId = ? AND start = '2026-01-01'", [to, c.id])
    const read = spyOn(w.db, 'all')
    const reads = () => read.mock.calls.filter(([, params]) => (params as { from?: string } | undefined)?.from === '2026-01-01').length
    const open = await list()
    expect(reads()).toBeGreaterThan(0)
    status('closed')
    expect(await list()).toEqual(open)
    read.mockClear()
    expect(await list()).toEqual(open)
    expect(reads()).toBe(0)
    read.mockRestore()
    status('open')
    sales(2026, 1_000, 0)
    status('closed')
    expect(await list()).toMatchObject([{ cause: { year: 2026, cash: 16_000_00, turnover: 121_000_00 } }])
  })
  test('a till with TSE is named, and so is a release of the tax office (§ 146b Abs. 4 AO)', async () => {
    await call('saveTill', { till: { kind: 'tablet', serial: 'K-1', maker: 'Beispiel', model: 'T1', software: null, version: null, tseKind: null, tseSerial: 'AB12', tseCertificate: null, tseStarted: null, place: null, note: null, acquired: '2026-01-02', started: null } })
    expect((await call('duty')).till).toEqual({ state: 'tse', names: ['Beispiel T1'] })
    await call('saveRelease', { released: '2027-01-15' })
    expect((await call('duty')).released).toBe('2027-01-15')
    expect(await w.call('cash.dutyList')).toMatchObject([{ released: '2027-01-15', till: { state: 'tse' } }])
  })
})
