import { beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import { readDatev } from '../../src/core/exchange/datevFile.ts'
import type { Client } from '../../src/server/module.ts'
import { commitBatch, deleteEntry, post, reverseEntry, savePartner, updateEntry } from '../../src/server/modules/ledger/service.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { testClient, type World, world } from '../helpers.ts'
import { download, sample, send, take, text, trial, withNumbers } from './help.ts'

let w: World
let c: Client
let year: number
beforeEach(async () => {
  w = await world()
  setSetting(w.db, 'firm', { name: 'Testkanzlei', consultantNumber: 1001 })
  c = withNumbers(w, testClient(w.db))
  year = w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])!
})
const all = { from: '2026-01-01', to: '2026-12-31', content: ['bookings'], onlyNew: true }
async function exported(options: Record<string, unknown> = {}) {
  const { id } = await w.call('exchange.runExport', { clientId: c.id, fiscalYearId: year, ...all, ...options })
  return download(w, `exchange/${c.id}/export/${id}`)
}
const rowsOf = (files: Record<string, Uint8Array>) =>
  Object.entries(files).filter(([name]) => name.startsWith('EXTF_Buchungsstapel')).flatMap(([, bytes]) => {
    const rows: string[][] = []
    readDatev(bytes).rows((cells) => rows.push([...cells]))
    return rows
  })

describe('Import', () => {
  test('sample file of twelve rows gives the trial balance worked out by hand', async () => {
    const { ids } = await send(w, c.id, [{ name: 'EXTF_Buchungsstapel.csv', bytes: await sample('EXTF_Buchungsstapel.csv') }])
    expect((await take(w, c.id, ids[0]!)).result.booked).toBe(12)
    expect(await trial(w, c.id, year)).toEqual({
      1000: -3570, 1200: 116_620 - 230_860 - 150_000, 1571: 350, 1574: 11_305, 1576: 38_000 + 1_900 - 1_140 + 570 - 1_900, 1771: -3_500, 1774: -11_305, 1776: -19_000 + 380,
      3400: 200_000, 3425: 59_500, 3736: -6_000, 4210: 150_000, 4930: 3_000, 4940: 5_000, 8120: -106_383, 8300: -50_000, 8400: -100_000, 8736: 2_000,
      10002: 53_500, 10003: 106_383, 70002: -5_350, 70004: -59_500,
    })
  })

  test('partners arrive with address, bank account and terms', async () => {
    const { ids } = await send(w, c.id, [{ name: 'EXTF_Debitoren_Kreditoren.csv', bytes: await sample('EXTF_Debitoren_Kreditoren.csv') }])
    await take(w, c.id, ids[0]!)
    expect(w.db.one('SELECT name, street, zip, city, vatId, iban, customerNumber, termDays FROM partners WHERE account = ?', ['10001'])).toEqual({
      name: 'Musterbau Nordlicht GmbH', street: 'Beispielweg 1', zip: '00001', city: 'Musterstadt', vatId: 'DE999999999', iban: 'DE44999999990000010001', customerNumber: 'K-10001', termDays: 30,
    })
    expect(w.db.one('SELECT kind, termDays, discountDays, discountPercent FROM partners WHERE account = ?', ['70001'])).toEqual({ kind: 'supplier', termDays: 30, discountDays: 14, discountPercent: 3 })
    await w.call('exchange.undoImport', { clientId: c.id, id: ids[0] })
    expect(w.db.value('SELECT COUNT(*) FROM partners')).toBe(0)
  })

  test('one wrong row stops the whole file, and says which', async () => {
    const good = text(await sample('EXTF_Buchungsstapel.csv'))
    const bad = good.replace(';4210;1200;', ';4299;1200;').replace(';"8";0511;', ';"77";0511;')
    const { ids } = await send(w, c.id, [{ name: 'x.csv', bytes: bad }])
    const { bookings } = await w.call('exchange.importCheck', { clientId: c.id, id: ids[0] })
    expect(bookings.problems.map((p: any) => [p.kind, p.value, p.lines])).toEqual([['account', '4299', [10]], ['key', '77', [7]]])
    await expect(take(w, c.id, ids[0]!)).rejects.toThrow('Konto 4299 gibt es im Kontenplan nicht. (Zeile 10)')
    expect(w.db.value('SELECT COUNT(*) FROM entries')).toBe(0)

    await take(w, c.id, ids[0]!, { accounts: { 4299: { like: '4210', name: 'Lagerhalle' } }, keys: { 77: '8' } })
    expect(w.db.one('SELECT name, basedOn FROM accountOverrides WHERE clientId = ? AND nr = ?', [c.id, '4299'])).toEqual({ name: 'Lagerhalle', basedOn: '4210' })
    expect((await trial(w, c.id, year))[4299]).toBe(150_000)
  })

  test('the same file again brings nothing twice; two equal rows in one file stay two', async () => {
    const bytes = await sample('EXTF_Buchungsstapel.csv')
    const { ids } = await send(w, c.id, [{ name: 'a.csv', bytes }])
    await take(w, c.id, ids[0]!)
    const again = await send(w, c.id, [{ name: 'a.csv', bytes }])
    const { bookings } = await w.call('exchange.importCheck', { clientId: c.id, id: again.ids[0] })
    expect([bookings.duplicates.length, bookings.ready]).toEqual([12, 0])
    await expect(take(w, c.id, again.ids[0]!)).rejects.toThrow('schon da')

    const lines = text(bytes).split('\r\n')
    const twice = await send(w, c.id, [{ name: 'b.csv', bytes: [...lines.slice(0, 3), lines[2], ''].join('\r\n') }])
    const check = (await w.call('exchange.importCheck', { clientId: c.id, id: twice.ids[0] })).bookings
    expect([check.duplicates.length, check.ready]).toEqual([1, 1])
  })

  test('undo works until something is locked', async () => {
    const { ids } = await send(w, c.id, [{ name: 'a.csv', bytes: await sample('EXTF_Buchungsstapel.csv') }])
    await take(w, c.id, ids[0]!)
    expect(await w.call('exchange.undoImport', { clientId: c.id, id: ids[0] })).toEqual({ removed: 12 })
    expect([w.db.value('SELECT COUNT(*) FROM entries'), w.db.value('SELECT COUNT(*) FROM partners'), w.db.value('SELECT COUNT(*) FROM costCenters')]).toEqual([0, 0, 0])

    await take(w, c.id, ids[0]!)
    commitBatch(w.db, c.id, w.db.value<number>("SELECT id FROM batches WHERE clientId = ? AND origin = 'import'", [c.id])!)
    await expect(w.call('exchange.undoImport', { clientId: c.id, id: ids[0] })).rejects.toThrow('12 Buchungen sind schon festgeschrieben')
  })

  test('a file for the other chart is refused', async () => {
    const other = testClient(w.db, { chart: 'skr04' })
    const { ids } = await send(w, other.id, [{ name: 'a.csv', bytes: await sample('EXTF_Buchungsstapel.csv') }])
    await expect(take(w, other.id, ids[0]!)).rejects.toThrow('Die Datei ist nach SKR03 gebucht, der Mandant nach SKR04.')
  })
})

describe('Export', () => {
  const sale = { date: '2026-03-10', amount: 119_000, side: 'S', account: '10001', contra: '8400', doc1: 'RE 1/2026', text: 'Tisch' } as const
  beforeEach(() => void savePartner(w.db, c, { kind: 'customer', name: 'Kundin', account: '10001' }))

  test('comes back with the same balances, also with keys that have no common number', async () => {
    savePartner(w.db, c, { kind: 'supplier', name: 'Lieferant', account: '70001' })
    post(w.db, c.id, [
      sale, { ...sale, amount: 107_000, contra: '8300', doc1: '2' }, { ...sale, amount: 50_000, contra: '8200', taxKey: '42', doc1: '3' }, { ...sale, amount: 40_000, contra: '8200', taxKey: '46', doc1: '4' },
      { date: '2026-03-20', amount: 116_620, side: 'S', account: '1200', contra: '10001', doc1: 'RE 1/2026', discount: 2_380, taxKey: '3' },
      { date: '2026-04-02', amount: 23_800, side: 'H', account: '70001', contra: '3400', doc1: 'L-1' }, { date: '2026-04-03', amount: 23_800, side: 'H', account: '70001', contra: '3400', doc1: 'L-1', reversal: true },
      { date: '2026-12-31', amount: 10_000, side: 'S', account: '4830', contra: '0420', phase: 'close', book: 'tax' }, { date: '2026-01-01', amount: 500_000, side: 'S', account: '1200', contra: '9000', phase: 'open' },
    ])
    const preview = await w.call('exchange.exportPreview', { clientId: c.id, fiscalYearId: year, ...all })
    expect(preview.notes.map((n: any) => n.text).join(' ')).toMatch(/Schlüssel 42: Konto 8130 statt 8200.*Schlüssel 46: Konto 8337 statt 8200/)
    const files = await exported({ content: ['bookings', 'partners'] })
    const copy = testClient(w.db)
    const up = await send(w, copy.id, Object.entries(files).filter(([n]) => n.startsWith('EXTF')).map(([name, bytes]) => ({ name, bytes })))
    for (const id of up.ids) await take(w, copy.id, id)
    const copyYear = w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [copy.id])!
    const [mine, theirs] = [await trial(w, c.id, year), await trial(w, copy.id, copyYear)]
    const net = mine[8200]!
    delete mine[8200]
    expect(net).toBe(-90_000)
    expect(theirs).toEqual({ ...mine, 8130: -50_000, 8337: -40_000 })
    expect(w.db.all("SELECT phase, book, account FROM entries WHERE clientId = ? AND phase <> 'run' ORDER BY date", [copy.id])).toEqual([{ phase: 'open', book: 'all', account: '1200' }, { phase: 'close', book: 'tax', account: '4830' }])
  })

  test('document numbers keep only the characters of the format', async () => {
    post(w.db, c.id, [sale])
    expect(rowsOf(await exported())[0]!.slice(0, 11)).toEqual(['1190,00', 'S', '', '', '', '', '10001', '8400', '', '1003', 'RE-1/2026'])
  })

  test('only what is new goes out again; changed and deleted rows go as Generalumkehr', async () => {
    const [first, second] = post(w.db, c.id, [sale, { ...sale, doc1: '2', amount: 20_000 }])
    await exported()
    await expect(exported()).rejects.toThrow('hat sich nichts geändert')
    updateEntry(w.db, c.id, first!, { ...sale, amount: 238_000 })
    deleteEntry(w.db, c.id, second!)
    const rows = rowsOf(await exported())
    expect(rows.map((r) => [r[0], r[1], r[10], r[117]])).toEqual([['1190,00', 'H', 'RE-1/2026', '1'], ['2380,00', 'S', 'RE-1/2026', ''], ['200,00', 'H', '2', '1']])
    await expect(exported()).rejects.toThrow('hat sich nichts geändert')

    const last = (await w.call('exchange.exports', { clientId: c.id, kinds: ['datev'] }))[0]
    await w.call('exchange.cancelExport', { clientId: c.id, id: last.id })
    expect(rowsOf(await exported())).toHaveLength(3)
  })

  test('locked entries go out locked, a storno stays a storno', async () => {
    const [id] = post(w.db, c.id, [sale])
    commitBatch(w.db, c.id, w.db.value<number>('SELECT batchId FROM entries WHERE id = ?', [id!])!)
    reverseEntry(w.db, c.id, id!)
    const files = await exported()
    const headers = Object.entries(files).filter(([n]) => n.startsWith('EXTF')).map(([n, bytes]) => [n.includes('_offen'), readDatev(bytes).header.locked])
    expect(headers.sort()).toEqual([[false, true], [true, false]])
    expect(rowsOf(files).map((r) => r[113]).sort()).toEqual(['0', '1'])
  })

  test('no number is made up: without consultant and client number there is no file, and the page can save them', async () => {
    const fresh = testClient(w.db)
    const years = w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [fresh.id])!
    post(w.db, fresh.id, [sale])
    const run = () => w.call('exchange.runExport', { clientId: fresh.id, fiscalYearId: years, ...all })
    await expect(run()).rejects.toThrow('Für die Übergabe fehlt die Mandantennummer beim Empfänger.')
    setSetting(w.db, 'firm', { name: 'Testkanzlei' })
    await expect(run()).rejects.toThrow('Für die Übergabe fehlen die Beraternummer und die Mandantennummer beim Empfänger.')
    await expect(w.call('exchange.exportPreview', { clientId: fresh.id, fiscalYearId: years, ...all })).rejects.toThrow('Für die Übergabe fehlen')
    const save = (consultant: number | null, clientNumber: number | null) => w.call('exchange.saveSettings', { clientId: fresh.id, consultant, clientNumber, lock: 'here', vatTransfers: false })
    await expect(save(12, 77)).rejects.toThrow('Die Beraternummer hat vier bis sieben Stellen.')
    await save(null, 77)
    await expect(run()).rejects.toThrow('Für die Übergabe fehlt die Beraternummer beim Empfänger.')
    await save(29098, 77)
    const files = await download(w, `exchange/${fresh.id}/export/${(await run()).id}`)
    expect(readDatev(Object.entries(files).find(([n]) => n.startsWith('EXTF'))![1]).header).toMatchObject({ consultant: 29098, client: 77 })
  })
})

describe('Rechte', () => {
  test('files, imports and exports of another client stay closed', async () => {
    const other = testClient(w.db)
    const { ids } = await send(w, c.id, [{ name: 'a.csv', bytes: await sample('EXTF_Buchungsstapel.csv') }])
    await take(w, c.id, ids[0]!)
    const { id } = await w.call('exchange.runExport', { clientId: c.id, fiscalYearId: year, ...all })
    for (const [name, input] of [['importCheck', { id: ids[0] }], ['undoImport', { id: ids[0] }], ['runImport', { id: ids[0] }], ['cancelExport', { id }], ['runExport', { fiscalYearId: year, ...all }], ['compare', { yearId: year }]] as const)
      await expect(w.call(`exchange.${name}`, { clientId: other.id, ...input })).rejects.toThrow(/gibt es nicht/)
    expect((await w.fetch(`exchange/${other.id}/export/${id}`)).status).toBe(404)
  })

  test('somebody who may only read cannot import, export or undo', async () => {
    const userId = w.db.insert('users', { email: 'lesen@test.example', name: 'Leserin', kind: 'staff', role: 'staff', passwordHash: await Bun.password.hash('sehr-geheim-2', { algorithm: 'bcrypt', cost: 4 }), createdAt: '2026-01-01' })
    w.db.insert('clientAccess', { userId, clientId: c.id, perms: JSON.stringify({ rewe: 'read' }) })
    const login = await w.fetch('system.login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'lesen@test.example', password: 'sehr-geheim-2' }) })
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!
    const call = (name: string, input: object) => w.fetch(`exchange.${name}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ clientId: c.id, ...input }) })
    expect((await call('imports', {})).status).toBe(200)
    expect((await call('runExport', { fiscalYearId: year, ...all })).status).toBe(403)
    await expect(send(w, c.id, [{ name: 'a.csv', bytes: await sample('EXTF_Buchungsstapel.csv') }], cookie)).rejects.toThrow('fehlt das Recht')
  })
})

test('the header names the moment in German time', async () => {
  post(w.db, c.id, [{ date: '2026-03-02', amount: 11_900, side: 'S', account: '1200', contra: '8400' }])
  setSystemTime(new Date('2027-01-03T23:30:15Z'))
  try {
    const [, bytes] = Object.entries(await exported()).find(([name]) => name.startsWith('EXTF_Buchungsstapel'))!
    expect(text(bytes).split(';')[5]).toMatch(/^20270104003015/)
  } finally {
    setSystemTime()
  }
})
