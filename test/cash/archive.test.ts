import { beforeEach, describe, expect, test } from 'bun:test'
import { zipSync } from 'fflate'
import { tarFiles } from '../../src/core/cash/tse/tar.ts'
import { type LogEvent, writeTar } from '../../src/core/cash/tse/write.ts'
import { processData, signReceipts, utcTime, writeDsfinvk } from '../../src/core/cash/write.ts'
import type { Client } from '../../src/server/module.ts'
import { checkPending } from '../../src/server/modules/cash/devices.ts'
import { runImport } from '../../src/server/modules/cash/import.ts'
import { eachTillReceipt, tillClosings, tillFiles, tillFindings, tillLines, tillReceipt, tillReceipts, tillRegisters, tillVoids } from '../../src/server/modules/cash/service.ts'
import { readUpload } from '../../src/server/modules/cash/upload.ts'
import { testClient, type World, world } from '../helpers.ts'
import { dfkaOf, sale, tarOf, twoDays, unit, zipOf } from './tills.ts'

let w: World
let c: Client
const range = { from: '2026-12-01', to: '2026-12-31' }
const call = <T = any>(name: string, input = {}, clientId = c.id) => w.call<T>(`cash.${name}`, { clientId, ...input })
type Part = [name: string, content: Uint8Array<ArrayBuffer> | string]
async function send(parts: Part[], { book, save = true, clientId = c.id }: { book?: number; save?: boolean; clientId?: number } = {}) {
  const form = new FormData()
  for (const [name, content] of parts) form.append('file', new File([content], name))
  if (save) form.append('mapping', '{}')
  const response = await w.fetch(`cash/${clientId}/${book ? `${book}/` : ''}import`, { method: 'POST', body: form })
  return [response.status, await response.json()] as [number, any]
}
const counts = () => ['tillFiles', 'tillClosings', 'tillReceipts', 'tillLines', 'tillTransactions'].map((t) => w.db.value<number>(`SELECT COUNT(*) FROM ${t}`))
const booked = () => w.db.all('SELECT account, SUM(debit - credit) AS amount FROM postings WHERE clientId = ? GROUP BY account ORDER BY account', [c.id])
const bookOf = () => call<number>('saveBook', { book: { name: 'Theke', account: '1000', start: '2026-12-01', opening: 0, kind: 'till', transfer: 'day', cardAccount: null, costCenter: null, active: true } })
const finding = (check: string, options = {}) => tillFindings(w.db, c.id, options).find((f) => f.check === check)!
const texts = (check: string, options = {}) => finding(check, options).rows.map((r) => r.text)

beforeEach(async () => {
  w = await world()
  c = testClient(w.db, { legalForm: 'einzelunternehmen' })
})

describe('loading', () => {
  test('DSFinV-K and TSE in one archive, never twice', async () => {
    const days = twoDays()
    const tar = tarOf(days.events)
    const zip: Part = ['kasse.zip', zipOf(days, { 'tse.tar': tar })]
    const [, preview] = await send([zip], { save: false })
    expect(preview).toMatchObject({ formats: ['DSFinV-K'], fresh: 2, refused: null, cases: [], devices: [{ name: 'tse.tar', serial: unit.serial, messages: 23, known: false }] })
    expect(counts()).toEqual([0, 0, 0, 0, 0])
    expect(await send([zip])).toEqual([200, { imported: 0, skipped: 0, receipts: 11, devices: 1 }])
    const after = counts()
    expect(after).toEqual([2, 2, 11, 22, 11])
    expect((await send([zip]))[0]).toBe(400)
    // The same content packed in another way, and only one half of it.
    expect((await send([...writeDsfinvk(days)]))[1].error).toBe('Alles in dieser Datei ist schon im Kassenarchiv.')
    expect((await send([['neu.tar', writeTar([...tarFiles(tar)].reverse()) as Uint8Array<ArrayBuffer>]]))[0]).toBe(400)
    expect(counts()).toEqual(after)
    expect(w.db.all('SELECT kind, keepUntil, title FROM documents WHERE clientId = ?', [c.id])).toEqual([{ kind: 'cash', keepUntil: '2036-12-31', title: 'Kassendaten (DSFinV-K, TSE-Export) bis 2026-12-02' }])
  })
  test('the same closing as DFKA file changes nothing, a new one is added', async () => {
    const days = twoDays()
    await send([['kasse.zip', zipOf({ ...days, closings: [days.closings[0]!] })]])
    const zip = zipSync(Object.fromEntries(dfkaOf(days).map((closing, i) => [`z${i}.json`, new TextEncoder().encode(JSON.stringify(closing))]))) as Uint8Array<ArrayBuffer>
    expect(await send([['taxonomie.zip', zip]])).toEqual([200, { imported: 0, skipped: 0, receipts: 3, devices: 0 }])
    expect(tillRegisters(w.db, c.id)).toMatchObject([{ name: 'K1', from: '2026-12-01', to: '2026-12-02', closings: 2, receipts: 11 }])
  })
  test('DFKA closings are booked exactly like DSFinV-K', async () => {
    const days = twoDays()
    const results: unknown[] = []
    for (const part of [['kasse.zip', zipOf(days)], ['kasse.json', JSON.stringify(dfkaOf(days))]] as Part[]) {
      w = await world()
      c = testClient(w.db, { legalForm: 'einzelunternehmen' })
      const book = await bookOf()
      expect(await send([part], { book })).toEqual([200, { imported: 2, skipped: 0, receipts: 11, devices: 0 }])
      await call('close', { bookId: book, date: '2026-12-02' })
      results.push(booked())
      expect((await send([part], { book }))[1].error).toContain('sind schon erfasst')
    }
    expect(results[0]).toEqual(results[1])
    // 19 %: 24.00 on day one, 19.20 on day two; 7 %: 12.30 on each; 1.00 tip; 10.50 of it by card.
    expect(results[0]).toEqual([{ account: '1000', amount: 58_30 }, { account: '1361', amount: 10_50 }, { account: '1590', amount: -1_00 }, { account: '1771', amount: -1_60 }, { account: '1776', amount: -6_90 }, { account: '8300', amount: -23_00 }, { account: '8400', amount: -36_30 }])
  })
  test('days that are closed go into the archive only, and say why', async () => {
    const days = twoDays()
    const book = await bookOf()
    await call('close', { bookId: book, date: '2026-12-05' })
    const [, preview] = await send([['kasse.zip', zipOf(days)]], { book, save: false })
    expect(preview).toMatchObject({ fresh: 2, refused: expect.stringContaining('ist abgeschlossen') })
    expect((await send([['kasse.zip', zipOf(days)]], { book }))[0]).toBe(400)
    expect(counts()).toEqual([0, 0, 0, 0, 0])
    expect(await send([['kasse.zip', zipOf(days)]])).toMatchObject([200, { imported: 0, receipts: 11 }])
  })
  test('a file whose rows are mixed up is read all the same', async () => {
    const files = writeDsfinvk(twoDays())
    const [head, ...rows] = files.get('lines.csv')!.trimEnd().split('\r\n')
    files.set('lines.csv', [head, ...rows.reverse()].join('\r\n'))
    expect((await send([...files]))[1]).toMatchObject({ receipts: 11 })
    expect(counts().slice(0, 4)).toEqual([1, 2, 11, 22])
  })
  test('refuses what is no till file, and half an export', async () => {
    expect((await send([['a.pdf', '%PDF-']]))[1].error).toContain('keine Kassendaten')
    const files = writeDsfinvk(twoDays())
    files.delete('payment.csv')
    expect((await send([...files]))[1].error).toBe('Im Export fehlt die Datei payment.csv.')
    files.delete('cashpointclosing.csv')
    expect((await send([...files]))[1].error).toBe('Im Export fehlt die Datei cashpointclosing.csv.')
    const broken = tarOf(twoDays().events)
    expect((await send([['tse.tar', broken.slice(0, broken.length - 3000)]]))[1].error).toContain('unvollständig')
    expect(counts()).toEqual([0, 0, 0, 0, 0])
  })
  test('a wrongly loaded file can be taken out, one with booked closings cannot', async () => {
    const days = twoDays()
    await send([['kasse.zip', zipOf(days, { 'tse.tar': tarOf(days.events) })]])
    for (const file of (await call('archive')).files) await call('removeTillFile', { id: file.id })
    expect(counts()).toEqual([0, 0, 0, 0, 0])
    await send([['kasse.zip', zipOf(days)]], { book: await bookOf() })
    await expect(call('removeTillFile', { id: (await call('archive')).files[0].id })).rejects.toThrow('im Kassenbuch')
  })
})

describe('service', () => {
  beforeEach(async () => void (await send([['kasse.zip', zipOf(twoDays())]])))
  test('closings, receipts by span and register, lines, voids', () => {
    expect(tillClosings(w.db, c.id, { from: '2026-12-02' }).map((z) => [z.number, z.total, z.receipts])).toEqual([['8', 31_50, 3]])
    const [register] = tillRegisters(w.db, c.id)
    const page = tillReceipts(w.db, c.id, { registerId: register!.id, to: '2026-12-01' }, { limit: 3, offset: 1 })
    expect([page.count, page.rows.map((r) => r.number)]).toEqual([8, ['7', '6', '5']])
    expect(tillReceipts(w.db, c.id, { types: ['Beleg'], to: '2026-12-01' })).toMatchObject({ count: 6, gross: 37_30 })
    expect([...eachTillReceipt(w.db, c.id)]).toHaveLength(11)
    expect(tillReceipts(w.db, c.id, { search: 'tisch 4' }).rows.map((r) => r.number)).toEqual(['2'])
    expect(tillReceipts(w.db, c.id, { search: 'trinkgeld' }).rows.map((r) => r.number)).toEqual(['7'])
    expect(tillReceipts(w.db, c.id, { search: '%' }).count).toBe(0)
    const seven = tillReceipts(w.db, c.id, { search: 'trinkgeld' }).rows[0]!
    expect(tillLines(w.db, c.id, [seven.id]).get(seven.id)).toMatchObject([{ text: 'Kaffee', quantity: 2, price: 3_20, rate: 19, void: false }, { text: 'Kuchen', void: true }, { text: 'Trinkgeld', type: 'TrinkgeldAN' }])
    expect(tillVoids(w.db, c.id).map((v) => [v.receipt.number, v.original?.number])).toEqual([['5', '4']])
  })
  test('the page gets a receipt with both directions of a void', async () => {
    const id = (number: string) => tillReceipts(w.db, c.id, { to: '2026-12-01' }).rows.find((r) => r.number === number)!.id
    expect(await call('receipt', { id: id('5') })).toMatchObject({ original: { number: '4' }, takenBackBy: null, lines: [{ quantity: -2 }, {}] })
    expect(await call('receipt', { id: id('4') })).toMatchObject({ original: null, takenBackBy: { number: '5' } })
  })
  test('another client is out of reach', async () => {
    const other = testClient(w.db)
    const [file] = (await call('archive')).files
    const id = tillReceipts(w.db, c.id).rows[0]!.id
    await expect(call('receipt', { id }, other.id)).rejects.toThrow('gibt es nicht')
    await expect(call('removeTillFile', { id: file.id }, other.id)).rejects.toThrow('gibt es im Kassenarchiv nicht')
    expect(await call('archive', {}, other.id)).toEqual({ files: [], registers: [] })
    expect(await call('receipts', range, other.id)).toMatchObject({ rows: [], count: 0 })
    expect(await call('findings', range, other.id)).toEqual([])
    const [register] = tillRegisters(w.db, c.id)
    expect(await call('receipts', { ...range, registerId: register!.id }, other.id)).toMatchObject({ count: 0 })
    expect(() => tillReceipt(w.db, other.id, id)).toThrow('gibt es nicht')
    expect([tillClosings(w.db, other.id), tillVoids(w.db, other.id), [...eachTillReceipt(w.db, other.id)], tillLines(w.db, other.id, [id]).size]).toEqual([[], [], [], 0])
    // A cash book of somebody else.
    const book = await bookOf()
    expect((await send([['kasse.zip', zipOf(twoDays())]], { book, clientId: other.id }))[0]).toBe(404)
  })
  test('people without the right for the client see nothing', async () => {
    const [userId, file] = [w.db.insert('users', { email: 'x@test.example', name: 'X', kind: 'staff', role: 'staff', allClients: 0, passwordHash: '', perms: JSON.stringify({ bank: 'write' }), createdAt: '' }), zipOf(twoDays())]
    w.db.run('UPDATE sessions SET userId = ?', [userId])
    await expect(call('archive')).rejects.toThrow('Dafür fehlt das Recht')
    expect((await send([['kasse.zip', file]]))[0]).toBe(403)
  })
})

describe('checks', () => {
  test('a proper till: only voids, training, struck lines and the discount show up', async () => {
    await send([['kasse.zip', zipOf(twoDays())]])
    const found = Object.fromEntries(tillFindings(w.db, c.id).map((f) => [f.check, [f.tone, f.count, f.amount]]))
    expect(found).toEqual({
      receiptGaps: ['good', 0, null], closingGaps: ['good', 0, null], closingTotals: ['good', 0, 0], voids: ['plain', 1, -10_50], lineVoids: ['plain', 1, 4_10], training: ['plain', 1, 10_50], hours: ['good', 0, 0], zero: ['good', 0, 0],
      // 1.60 of 10.50 is 15 %.
      discounts: ['good', 0, 0], duration: ['good', 0, 0], tseFailures: ['good', 0, 0],
    })
    expect(finding('discounts', { discountPercent: 15 }).rows).toMatchObject([{ receipt: '3', closing: '7', date: '2026-12-01', time: '09:20', amount: 1_60, text: 'Nachlass 15 %' }])
    expect([texts('voids'), texts('training'), texts('lineVoids')]).toEqual([['Storno zu Beleg 4'], ['Bediener Azubi'], ['Kuchen 4,10 EUR']])
  })
  test('missing receipts and closings, numbers used twice, a counter that runs on over days', async () => {
    const days = twoDays()
    const [first, second] = [days.closings[0]!, days.closings[1]!]
    first.receipts = first.receipts.filter((r) => r.number !== '2' && r.number !== '3')
    second.receipts.forEach((r, i) => (r.number = String(11 + i)))
    second.receipts.push(sale('2026-12-02', '10:00', 13, { uid: 'x' }))
    await send([['kasse.zip', zipOf({ ...days, closings: [first, second, { ...second, number: '10', createdAt: '2026-12-04T18:00:00+01:00', date: '2026-12-04', receipts: [] }] })]])
    expect([finding('receiptGaps').count, texts('receiptGaps')]).toEqual([5, ['Es fehlen die Nummern 2 bis 3.', 'Zwischen Abschluss 7 und 8 fehlen die Nummern 9 bis 10.', 'Doppelt vergeben: 13.']])
    expect(finding('closingGaps')).toMatchObject({ count: 1, rows: [{ closing: '10', text: 'Vor Abschluss 10 fehlt 9.' }] })
  })
  test('a closing that does not say what its receipts say', async () => {
    const files = writeDsfinvk(twoDays())
    files.set('transactions.csv', files.get('transactions.csv')!.split('\r\n').filter((row) => !row.includes('"2026-12-01/1"')).join('\r\n'))
    await send([...files])
    expect(finding('closingTotals')).toMatchObject({ count: 1, amount: -10_50, rows: [{ closing: '7', text: 'Belege 26,80 €, Abschluss 37,30 €.' }] })
  })
  test('unusual hours, zero receipts, long open receipts', async () => {
    const days = Array.from({ length: 12 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`)
    const closings = days.map((day, i) => ({
      number: String(i + 1), date: day, createdAt: `${day}T23:59:00+01:00`,
      receipts: [sale(day, '10:00', 1), sale(day, '15:00', 2), ...(i === 4 ? [sale(day, '23:10', 3), sale(day, '16:00', 4, { end: `${day}T20:00:00` }), sale(day, '16:30', 5, { lines: [] }), sale(day, '16:40', 6, { lines: [{ text: 'Essen', quantity: 1, price: 50_00, rate: 19 }, { text: 'Gutschein', quantity: 1, price: -50_00, rate: 0, type: 'MehrzweckgutscheinEinloesung' }] })] : [])],
    }))
    await send([['kasse.zip', zipOf({ ...twoDays(), closings })]])
    // 16:00 and 23:00 on one day out of twelve.
    expect(texts('hours')).toEqual(['Beginn um 16:00 Uhr', 'Beginn um 16:30 Uhr', 'Beginn um 16:40 Uhr', 'Beginn um 23:10 Uhr'])
    expect(texts('hours', { hours: [8, 23] })).toEqual(['Beginn um 23:10 Uhr'])
    // A redeemed voucher pays 50.00 with 50.00: no zero receipt.
    expect(finding('zero').rows.map((r) => r.receipt)).toEqual(['5'])
    expect(texts('duration')).toEqual(['240 Minuten'])
    expect(finding('tseFailures')).toMatchObject({ tone: 'bad', count: 1, rows: [], text: expect.stringContaining('Kasse K1: Kein Beleg nennt eine TSE') })
  })
  test('single receipts without a signature', async () => {
    const days = twoDays()
    days.closings[1]!.receipts[1]!.tse = null
    Object.assign(days.closings[1]!.receipts[2]!.tse!, { transaction: null, counter: null, error: 'TSE nicht erreichbar' })
    await send([['kasse.zip', zipOf(days)]])
    expect(texts('tseFailures')).toEqual(['Keine Transaktionsnummer der TSE.', 'TSE meldet: TSE nicht erreichbar'])
  })
})

describe('receipts against the TSE', () => {
  const words = async () => {
    const { device } = (await call('archive')).files.find((f: any) => f.format === 'tse')
    return [...device.log, ...device.comparison].filter((r: any) => r.tone !== 'plain').map((r: any) => r.text)
  }
  test('everything fits', async () => {
    const days = twoDays()
    await send([['kasse.zip', zipOf(days, { 'tse.tar': tarOf(days.events) })]])
    expect(await words()).toEqual(['Alle 23 Signaturen stimmen.', 'Keine Transaktion fehlt: 1 bis 11.', 'Der Signaturzähler läuft ohne Lücke: 1 bis 23.', 'Belege und TSE stimmen überein: 11 Vorgänge mit gleicher Art und gleichem Betrag.'])
    expect(finding('tseCompare')).toMatchObject({ tone: 'good', count: 0 })
  })
  test('a receipt left out of the export, one with another amount, one the TSE does not know', async () => {
    const days = twoDays()
    const tar = tarOf(days.events.filter((e) => e.transaction !== 6))
    const [first, second] = [days.closings[0]!, days.closings[1]!]
    first.receipts = first.receipts.filter((r) => r.number !== '3')
    const changed = second.receipts[1]!
    const smaller = sale('2026-12-02', '09:10', 2, { lines: [{ text: 'Kaffee', quantity: 1, price: 3_20, rate: 19 }] })
    Object.assign(changed, { ...smaller, tse: changed.tse })
    await send([['kasse.zip', zipOf(days)]])
    await send([['export_tse.tar', tar]])
    expect(await words()).toEqual([
      'Alle 21 Signaturen stimmen.', 'Transaktion 6 fehlt.', 'Im Signaturzähler fehlen 2 Nummern: 12 bis 13. Entweder ist der Export gefiltert, oder es wurden Nachrichten entfernt.',
      'Zu einem Vorgang der TSE fehlt der Beleg: Transaktion 3.', 'Ein Beleg nennt eine Transaktion, die in der TSE fehlt: 6.', 'Ein Beleg weicht von der TSE ab: Beleg 2 (Kasse 3,20 €, TSE 10,50 €).',
    ])
    expect(finding('tseCompare', { from: '2026-12-01', to: '2026-12-01' })).toMatchObject({ count: 2, rows: [{ text: 'Transaktion 3 der TSE hat keinen Beleg.', amount: 8_90, date: '2026-12-01', time: '09:20' }, { receipt: '6', text: 'Transaktion 6 fehlt in der TSE.' }] })
  })
  test('version 3.0 signs the items on their own: they count for the receipt they name', async () => {
    const days = twoDays()
    const text = (s: string) => `"${s.replaceAll('"', '""')}"`
    const criteria = (uid: string, place = '') => [uid, place, '', ''].map(text).join('_')
    const kinds: Record<string, string> = { Beleg: 'Kassenbeleg-V2', AVTraining: 'Training-V2', AVVorbestellung: 'Vorbestellung-V2' }
    let [transaction, counter] = [0, 0]
    const sign = (time: string, processType: string, processData: string): LogEvent[] => {
      const at = { transaction: ++transaction, clientId: 'SN-0815' }
      return [{ ...at, time, counter: ++counter, operation: 'startTransaction' }, { ...at, time, counter: ++counter, operation: 'finishTransaction', processType, processData }]
    }
    const events = days.closings.flatMap((c) => c.receipts).flatMap((r) => {
      if (r.type === 'AVBestellung') r.type = 'AVVorbestellung'
      const time = utcTime(r.end)
      const items = sign(time, r.type === 'AVTraining' ? 'TrainingPositionen-V2' : 'Positionen-V2', `${criteria(r.uid, r.group)}^${r.lines.map((l) => `${l.quantity}_1_${text(l.text)}_${(l.price / 100).toFixed(2)}`).join('^')}`)
      const closing = sign(time, kinds[r.type]!, `${criteria(r.uid, r.group)}^${processData(r).split('^').slice(1).join('^')}`)
      r.tse = { ...r.tse!, transaction, counter }
      return [...items, ...closing]
    })
    await send([['kasse.zip', zipOf(days, { 'tse.tar': tarOf(events) })]])
    expect((await words()).at(-1)).toBe('Belege und TSE stimmen überein: 11 Vorgänge mit gleicher Art und gleichem Betrag.')
    // The same signatures, but the export lacks the third receipt: both its transactions stand alone.
    days.closings[0]!.receipts.splice(2, 1)
    w = await world()
    c = testClient(w.db, { legalForm: 'einzelunternehmen' })
    await send([['kasse.zip', zipOf(days, { 'tse.tar': tarOf(events) })]])
    expect(await words()).toContain('Zu 2 Vorgängen der TSE fehlt der Beleg: Transaktion 5 und 6.')
  })
  test('transactions outside the loaded closings and of other tills are no finding', async () => {
    const days = twoDays()
    const others = days.events.filter((e) => e.transaction === 11).map((e) => ({ ...e, transaction: 12, counter: e.counter + 2, clientId: 'SN-9999' }))
    await send([['kasse.zip', zipOf({ ...days, closings: [days.closings[0]!] })]])
    await send([['tse.tar', tarOf([...days.events, ...others])]])
    const { device } = (await call('archive')).files[0]
    expect(device.comparison).toEqual([{ tone: 'good', text: 'Belege und TSE stimmen überein: 8 Vorgänge mit gleicher Art und gleichem Betrag.' }, { tone: 'plain', text: 'Die TSE hat auch für andere Kassen signiert, von denen keine Belege geladen sind: SN-9999 (1).' }])
  })
  test('two exports of one TSE: a transaction may end in the second', async () => {
    const { events } = twoDays()
    await send([['a.tar', tarOf(events.filter((e) => e.counter <= 8))]])
    expect(await words()).toContain('Eine Transaktion wurde begonnen und nicht beendet: 4.')
    await send([['b.tar', tarOf(events.filter((e) => e.counter > 8))]])
    const { files } = await call('archive')
    expect(files.flatMap((f: any) => f.device.log.map((r: any) => r.text)).filter((t: string) => t.includes('nicht beendet'))).toEqual([])
    expect(w.db.one('SELECT COUNT(*) AS n, COUNT(start) AS begun, COUNT("end") AS ended FROM tillTransactions')).toEqual({ n: 11, begun: 11, ended: 11 })
  })
})

test('signatures are checked in slices and go on where they stopped', async () => {
  const receipts = Array.from({ length: 1000 }, (_, i) => sale('2026-12-01', '09:00', i + 1))
  const tar = tarOf(signReceipts(receipts, unit, 'SN-0815', { transaction: 1, counter: 1 }))
  const files = [{ name: 'tse.tar', bytes: tar }]
  runImport(w.db, c, null, readUpload(files), files, {}, null)
  const state = () => ({ ...tillFiles(w.db, c.id)[0]!, ...JSON.parse(w.db.value<string>('SELECT signatures FROM tillFiles')!) })
  await checkPending(w.db, 0)
  const half = state()
  expect(half).toMatchObject({ pending: true, total: 2000, wrong: [] })
  expect(half.checked).toBeGreaterThan(0)
  expect(half.checked).toBeLessThan(2000)
  expect(half.device.log[0].text).toMatch(/^[\d.]+ von 2\.000 Signaturen sind geprüft\. Der Rest läuft im Hintergrund\.$/)
  await checkPending(w.db)
  expect(state()).toMatchObject({ pending: false, checked: 2000, good: 2000, device: { log: expect.arrayContaining([{ tone: 'good', text: 'Alle 2.000 Signaturen stimmen.' }]) } })
})

test('demo: the receipts add up to what is booked, the checks have something to show', async () => {
  const { seedDemo, demoClient } = await import('../../src/server/demo.ts')
  const { modules } = await import('../../src/server/modules/index.ts')
  const { Db } = await import('../../src/server/db.ts')
  const { migrate } = await import('../../src/server/app.ts')
  const db = new Db(':memory:')
  migrate(db, modules)
  await seedDemo(db, { cash: modules.cash })
  const { id } = demoClient(db, 'linde')
  const closings = tillClosings(db, id)
  for (const report of db.all<{ number: string; total: number; payments: string }>("SELECT number, total, payments FROM cashReports WHERE clientId = ? AND register = 'Kasse 1'", [id])) {
    const closing = closings.find((c) => c.register === 'Kasse 1' && c.number === report.number)!
    expect([closing.total, [...closing.payments].sort((a, b) => a.type.localeCompare(b.type))]).toEqual([report.total, JSON.parse(report.payments)])
    expect(tillReceipts(db, id, { closingId: closing.id, types: ['Beleg'] }).gross).toBe(report.total)
  }
  // Seven closings are one week of takings in the cash book.
  const weeks = closings.filter((c) => c.register === 'Theke')
  for (let i = 0; i < weeks.length; i += 7) {
    const days = weeks.slice(i, i + 7)
    expect(days.reduce((n, c) => n + c.total, 0)).toBe(db.value<number>("SELECT SUM(amount) FROM cashEntries WHERE clientId = ? AND date = ? AND text LIKE 'Tageseinnahmen%'", [id, days.at(-1)!.date])!)
  }
  expect(tillFindings(db, id).filter((f) => f.count).map((f) => f.check)).toEqual(['receiptGaps', 'voids', 'lineVoids', 'training', 'discounts', 'tseCompare'])
  expect(tillFiles(db, id).find((f) => f.device)).toMatchObject({ pending: false, device: { log: [{ tone: 'good', text: expect.stringMatching(/^Alle [\d.]+ Signaturen stimmen\.$/) }, {}, {}], trust: [{ tone: 'good' }, { tone: 'good', text: expect.stringMatching(/^Keines der Zertifikate ist gesperrt/) }], comparison: [{ tone: 'bad' }] } })
}, 30_000)
