import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { addDays, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { deleteEntry, post } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let c: Client
let bookId: number
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}`
const call = <T = any>(name: string, input = {}) => w.call<T>(`cash.${name}`, { clientId: c.id, ...input })
const book = (more = {}) => ({ name: 'Ladenkasse', account: '1000', start: day(1), opening: 200_00, kind: 'drawer', transfer: 'day', cardAccount: null, costCenter: null, active: true, ...more })
const entry = (date: string, amount: number, account: string | null, more = {}) => ({ date, amount, text: 'Kassenzeile', splits: [{ account, taxKey: null, amount }], ...more })
const enter = (date: string, amount: number, account: string | null, more = {}) => call<number>('saveEntry', { bookId, entry: entry(date, amount, account, more) })
const booked = (nr: string) => w.db.value<number>('SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND account = ?', [c.id, nr])
const lines = async () => (await call('lines', { bookId, from: day(1), to: day(31) })).lines as any[]

beforeEach(async () => {
  w = await world()
  c = testClient(w.db, { legalForm: 'einzelunternehmen', vatId: 'DE999999999' })
  post(w.db, c.id, [{ date: '2026-01-01', amount: 200_00, side: 'S', account: '1000', contra: '9000', phase: 'open' }], { origin: 'opening' })
  bookId = await call('saveBook', { book: book() })
})

describe('entering', () => {
  test('keeps a running balance and never lets it fall below zero', async () => {
    await enter(day(3), 500_00, '8400')
    await enter(day(3), -650_00, '1360')
    expect((await lines()).map((l) => l.balance)).toEqual([700_00, 50_00])
    await expect(enter(day(3), -50_01, '1360')).rejects.toThrow('mehr ausgegeben')
    // An earlier day is checked as well, although the money is there today.
    await expect(enter(day(2), -200_01, '1360')).rejects.toThrow('02.12.2026')
    expect(await lines()).toHaveLength(2)
  })
  test('taking an income away may not leave a hole either', async () => {
    const id = await enter(day(3), 500_00, '8400')
    await enter(day(4), -600_00, '1360')
    await expect(call('removeEntry', { id })).rejects.toThrow('mehr ausgegeben')
    await expect(call('saveEntry', { id, bookId, entry: entry(day(3), 399_99, '8400') })).rejects.toThrow('mehr ausgegeben')
  })
  test('refuses the future, days before the start, amounts that do not split up, its own account', async () => {
    await expect(enter(addDays(today(), 1), 1_00, '8400')).rejects.toThrow('Zukunft')
    await expect(enter('2026-11-30', 1_00, '8400')).rejects.toThrow('beginnt am')
    await expect(enter(day(3), -10_00, '3300', { splits: [{ account: '3300', taxKey: null, amount: -9_00 }] })).rejects.toThrow('Teilbeträge')
    await expect(enter(day(3), 1_00, '1000')).rejects.toThrow('Konto dieser Kasse')
    await expect(enter(day(3), 1_00, '8400', { splits: [{ account: '8400', taxKey: '9', amount: 1_00 }] })).rejects.toThrow('automatisch')
  })
})

describe('closing', () => {
  test('numbers without gaps, locks, books (net and tax after § 12 UStG)', async () => {
    await enter(day(4), -21_40, null, { text: 'Einkauf Großmarkt', receipt: '4711', splits: [{ account: '3300', taxKey: null, amount: -10_70 }, { account: '4980', taxKey: '9', amount: -10_70 }] })
    await enter(day(3), 119_00, '8400')
    expect(await call('close', { bookId, date: day(5) })).toMatchObject({ days: 3, lines: 2, unassigned: 0, error: null })
    expect((await lines()).map((l) => [l.number, l.date])).toEqual([[1, day(3)], [2, day(4)]])
    expect([booked('1000'), booked('8400'), booked('1776')]).toEqual([200_00 + 119_00 - 21_40, -100_00, -19_00])
    // 10.70 with 7 % is 10.00 + 0.70; 10.70 with 19 % is 8.99 + 1.71.
    expect([booked('3300'), booked('1571'), booked('4980'), booked('1576')]).toEqual([10_00, 70, 8_99, 1_71])
    expect(w.db.all('SELECT DISTINCT doc1, doc2 FROM entries WHERE clientId = ? AND origin IS NOT NULL ORDER BY doc1', [c.id])).toEqual([{ doc1: '4711', doc2: 'K2' }, { doc1: 'K1', doc2: null }])
    expect((await call('books'))[0]).toMatchObject({ balance: 297_60, closedTo: day(5), waiting: 0, compare: { difference: 0 } })
  })
  test('a closed day cannot be changed, not even in the database', async () => {
    const id = await enter(day(3), 100_00, '8400')
    await call('close', { bookId, date: day(3) })
    await expect(call('saveEntry', { id, bookId, entry: entry(day(4), 90_00, '8400') })).rejects.toThrow('abgeschlossen')
    await expect(call('removeEntry', { id })).rejects.toThrow('abgeschlossen')
    await expect(enter(day(2), 5_00, '8400')).rejects.toThrow('abgeschlossen')
    await expect(call('close', { bookId, date: day(3) })).rejects.toThrow('abgeschlossen')
    expect(() => w.db.run('UPDATE cashEntries SET amount = 1 WHERE id = ?', [id])).toThrow('abgeschlossen')
    expect(() => w.db.run('DELETE FROM cashEntries WHERE id = ?', [id])).toThrow('abgeschlossen')
    expect(() => w.db.run('UPDATE cashClosings SET balance = 1')).toThrow('nicht ändern')
    await call('count', { bookId, date: day(4), pieces: { 10000: 3 }, note: null, countedBy: 'Marta', difference: 'keep' })
    expect(() => w.db.run('UPDATE cashCounts SET total = 1')).toThrow('nicht ändern')
    expect(() => w.db.run("INSERT INTO cashEntries (clientId, bookId, date, amount, text, splits, createdAt) VALUES (?, ?, ?, 1, 'x', '[]', '')", [c.id, bookId, day(1)])).toThrow('abgeschlossen')
  })
  test('the chain shows a change behind the back of the program', async () => {
    await enter(day(3), 100_00, '8400')
    await call('close', { bookId, date: day(4) })
    expect((await call('closings', { bookId, from: day(1), to: day(31) })).broken).toBeNull()
    w.db.raw.run('DROP TRIGGER cashEntriesLocked')
    w.db.run('UPDATE cashEntries SET amount = 9000')
    expect((await call('closings', { bookId, from: day(1), to: day(31) })).broken).toBe(day(3))
  })
  test('a mistake is taken back with a new line and a Generalumkehr in the ledger', async () => {
    const id = await enter(day(3), 119_00, '8400')
    await expect(call('reverseEntry', { bookId, id, date: day(3), reason: 'Tippfehler' })).rejects.toThrow('noch offen')
    await call('close', { bookId, date: day(3) })
    await call('reverseEntry', { bookId, id, date: day(4), reason: 'Tippfehler' })
    await expect(call('reverseEntry', { bookId, id, date: day(4), reason: 'Tippfehler' })).rejects.toThrow('schon storniert')
    await call('close', { bookId, date: day(4) })
    expect([booked('1000'), booked('8400'), booked('1776')]).toEqual([200_00, 0, 0])
    expect(w.db.value('SELECT SUM(credit) FROM postings WHERE clientId = ? AND account = ?', [c.id, '8400'])).toBe(0)
    expect((await lines()).map((l) => [l.amount, l.reversed, l.reversalOf, l.reason])).toEqual([[119_00, true, null, null], [-119_00, false, id, 'Tippfehler']])
  })
  test('a line without an account waits for the firm, the day is closed all the same', async () => {
    const id = await enter(day(3), -40_00, null)
    expect(await call('close', { bookId, date: day(3) })).toMatchObject({ lines: 0, unassigned: 1 })
    expect((await call('books'))[0]).toMatchObject({ waiting: 1, unassigned: 1, compare: { ledger: 200_00, difference: 0 } })
    expect(await call('assign', { bookId, id, splits: [{ account: '4910', taxKey: null, amount: -40_00 }], costCenter: null })).toMatchObject({ lines: 1, unassigned: 0 })
    expect(booked('4910')).toBe(40_00)
    await expect(call('assign', { bookId, id, splits: [{ account: '4930', taxKey: null, amount: -40_00 }], costCenter: null })).rejects.toThrow('schon in der Buchführung')
  })
  test('monthly hand-over waits for the end of the month', async () => {
    await call('saveBook', { id: bookId, book: book({ transfer: 'month' }) })
    await enter(day(3), 119_00, '8400')
    expect(await call('close', { bookId, date: day(5) })).toMatchObject({ lines: 0 })
    expect(booked('8400')).toBe(0)
    await call('transfer', { bookId })
    expect(booked('8400')).toBe(-100_00)
  })
  test('says so when somebody changes the ledger afterwards', async () => {
    await enter(day(3), 119_00, '8400')
    await call('close', { bookId, date: day(3) })
    deleteEntry(w.db, c.id, w.db.value<number>("SELECT id FROM entries WHERE origin LIKE 'cash:%'")!)
    expect((await call('books'))[0].compare.difference).toBe(-119_00)
  })
})

describe('counting', () => {
  const count = (pieces: object, difference: string, more = {}) => call('count', { bookId, date: day(3), pieces, note: null, countedBy: 'Marta', difference, ...more })
  test('books what is missing', async () => {
    expect(await count({ 10000: 1, 5000: 1, 2000: 2, 500: 1, 200: 2 }, 'book')).toMatchObject({ difference: -1_00 })
    expect((await lines())[0]).toMatchObject({ kind: 'count', amount: -1_00, splits: [{ account: '2309' }] })
    expect((await call('expected', { bookId, date: day(3) })).expected).toBe(199_00)
  })
  test('works out the takings of an open drawer', async () => {
    await enter(day(3), -50_00, '1360')
    // 200 before, 50 taken to the bank, 388 there now: 238 taken in.
    await expect(count({ 10000: 3, 5000: 1, 2000: 1, 1000: 1, 500: 1, 200: 1, 100: 1 }, 'takings', { takings: [{ account: '8400', taxKey: null, amount: 200_00 }] })).rejects.toThrow('Teilbeträge')
    await count({ 10000: 3, 5000: 1, 2000: 1, 1000: 1, 500: 1, 200: 1, 100: 1 }, 'takings', { takings: [{ account: '8400', taxKey: null, amount: 238_00 }] })
    await call('close', { bookId, date: day(3) })
    expect([booked('8400'), booked('1776'), booked('1000')]).toEqual([-200_00, -38_00, 388_00])
    expect((await call('closings', { bookId, from: day(3), to: day(3) })).rows[0].countId).toBeGreaterThan(0)
  })
})

describe('Z reports', () => {
  const report = (more = {}) => ({ register: 'K1', number: '5', date: day(3), cases: [{ type: 'Umsatz', rate: 19, gross: 119_00 }, { type: 'Umsatz', rate: 7, gross: 53_50 }], payments: [{ type: 'Bar', name: 'Bar', amount: 100_00 }, { type: 'ECKarte', name: 'girocard', amount: 72_50 }], ...more })
  test('revenue per rate, cards on their own account, only cash in the drawer', async () => {
    await call('saveReport', { bookId, report: report() })
    expect((await lines())[0]).toMatchObject({ amount: 100_00, balance: 300_00 })
    await call('close', { bookId, date: day(3) })
    expect([booked('1000'), booked('1361'), booked('8400'), booked('8300'), booked('1776'), booked('1771')]).toEqual([300_00, 72_50, -100_00, -50_00, -19_00, -3_50])
  })
  test('refuses what does not add up and the same number twice, shows gaps', async () => {
    await expect(call('saveReport', { bookId, report: report({ payments: [{ type: 'Bar', name: '', amount: 172_00 }] }) })).rejects.toThrow('fehlen 0,50')
    await call('saveReport', { bookId, report: report() })
    await expect(call('saveReport', { bookId, report: report() })).rejects.toThrow('schon erfasst')
    await call('saveReport', { bookId, report: report({ number: '7' }) })
    expect((await call('reports', { bookId, from: day(1), to: day(31) })).gaps).toEqual([{ register: 'K1', missing: ['6'] }])
  })
  test('card fee: the clearing account keeps what the bank will receive', async () => {
    await call('saveReport', { bookId, report: report() })
    await call('close', { bookId, date: day(3) })
    await expect(call('settleCards', { bookId, date: day(5), gross: 80_00, payout: 79_00, taxed: false, text: 'Gebühr' })).rejects.toThrow('Offen sind nur 72,50')
    await call('settleCards', { bookId, date: day(5), gross: 72_50, payout: 71_78, taxed: false, text: 'Gebühr' })
    expect([booked('1361'), booked('4970')]).toEqual([71_78, 72])
    expect((await call('cards', { bookId })).rows).toHaveLength(2)
  })
  test('reads a DSFinV-K export: first shows, then books, never twice, keeps the file ten years', async () => {
    const own = await call('saveBook', { book: book({ name: 'Till', account: '1010', start: '2026-11-01', kind: 'till' }) })
    const folder = join(import.meta.dir, '../../src/data/formats/samples/dsfinvk')
    const zip = zipSync(Object.fromEntries(readdirSync(folder).map((n) => [n, new Uint8Array(readFileSync(join(folder, n)))])))
    const send = async (mapping?: object) => {
      const form = new FormData()
      form.append('file', new File([zip as Uint8Array<ArrayBuffer>], 'kasse.zip', { type: 'application/zip' }))
      if (mapping) form.append('mapping', JSON.stringify(mapping))
      const response = await w.fetch(`cash/${c.id}/${own}/import`, { method: 'POST', body: form })
      return [response.status, await response.json()] as const
    }
    const [, preview] = await send()
    expect(preview.closings).toEqual([{ register: 'KASSE-01', number: '17', date: '2026-11-20', total: 130_05, cash: -88_60, cards: 18_65, known: false, problems: [] }])
    expect(preview.cases).toHaveLength(6)
    const [status, result] = await send({ 'TrinkgeldAN|5|0': { account: '1740', taxKey: null } })
    expect([status, result]).toEqual([200, { imported: 1, skipped: 0, receipts: 6, devices: 0 }])
    await w.call('cash.close', { clientId: c.id, bookId: own, date: '2026-11-20' })
    expect([booked('1010'), booked('1740'), booked('1796'), booked('8400'), booked('8300')]).toEqual([-88_60, -2_00, -50_00, -15_00, -10_00])
    expect(w.db.one('SELECT kind, keepUntil FROM documents WHERE clientId = ?', [c.id])).toEqual({ kind: 'cash', keepUntil: '2036-12-31' })
    expect((await send({}))[0]).toBe(400)
  })
})

test('another client is out of reach', async () => {
  const other = testClient(w.db)
  const id = await enter(day(3), 10_00, '8400')
  for (const [name, input] of [['lines', { bookId, from: day(1), to: day(9) }], ['close', { bookId, date: day(5) }], ['removeEntry', { id }], ['reverseEntry', { bookId, id, date: day(4), reason: 'Test' }], ['count', { bookId, date: day(3), pieces: {}, note: null, countedBy: 'Marta', difference: 'keep' }], ['cards', { bookId }]] as const) {
    await expect(w.call(`cash.${name}`, { clientId: other.id, ...input })).rejects.toThrow('gibt es nicht')
  }
  expect((await w.fetch(`cash/${other.id}/${bookId}/pdf`)).status).toBe(404)
})

test('prints the cash report of a day and of a month, exports CSV and the sheet for the tax office', async () => {
  await enter(day(3), 119_00, '8400', { text: 'Tageseinnahme; bar' })
  await call('count', { bookId, date: day(3), pieces: { 10000: 3, 1000: 1, 500: 1, 200: 2 }, note: null, countedBy: 'Marta', difference: 'keep' })
  await call('close', { bookId, date: day(3) })
  for (const query of [`from=${day(3)}&to=${day(3)}`, `from=${day(1)}&to=${day(31)}`]) {
    const pdf = await w.fetch(`cash/${c.id}/${bookId}/pdf?${query}`)
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-')
  }
  const csv = await (await w.fetch(`cash/${c.id}/${bookId}/csv?from=${day(1)}&to=${day(31)}`)).text()
  expect(csv).toContain('"Ladenkasse";"1000";1;"03.12.2026";;"Tageseinnahme; bar";"";"8400";"Erlöse 19 % USt";;"119,00";"";"319,00";"ja";')
  await call('saveTill', { till: { kind: 'tablet', serial: 'S1', maker: null, software: null, tseKind: null, tseSerial: null, tseCertificate: null, place: null, acquired: '2026-12-01', retired: null, reportedAt: null, retiredReportedAt: null } })
  // § 146a Abs. 4 Satz 2 AO: within one month.
  expect((await call('tills'))[0].due).toBe('2027-01-01')
  expect((await w.fetch(`cash/${c.id}/tills`)).headers.get('content-type')).toBe('application/pdf')
})

test('the CSV never starts a formula in Excel, whatever somebody typed as text (CWE-1236)', async () => {
  await enter(day(3), 119_00, '8400', { text: '=HYPERLINK("http://boese.example";"Beleg")' })
  await enter(day(3), 1_00, '8400', { text: '@SUM(1)' })
  const csv = await (await w.fetch(`cash/${c.id}/${bookId}/csv?from=${day(1)}&to=${day(31)}`)).text()
  expect(csv).toContain(`"'=HYPERLINK(""http://boese.example"";""Beleg"")"`)
  expect(csv).toContain(`"'@SUM(1)"`)
  expect(csv).not.toMatch(/(^|;)"?[=@]/m)
})
