import { afterAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import type { TillReceipt } from '../../src/core/cash/export.ts'
import { getClient } from '../../src/server/access.ts'
import type { Client } from '../../src/server/module.ts'
import { bookDepreciation } from '../../src/server/modules/assets/service.ts'
import { tillFindings } from '../../src/server/modules/cash/service.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { autoCheck } from '../../src/server/modules/closing/checks.ts'
import { closeChecks } from '../../src/server/modules/closing/close.ts'
import { bookHelper, helperOverview, helperView } from '../../src/server/modules/closing/helpers/index.ts'
import { statementOf } from '../../src/server/modules/closing/workbench.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { eur } from '../../src/server/modules/reports/service.ts'
import { bookFigures, businessProfit } from '../../src/server/modules/taxes/books.ts'
import { testClient, type World, world } from '../helpers.ts'
import { sale, till, zipOf } from './tills.ts'

setSystemTime(new Date('2027-12-20T09:00:00Z'))
afterAll(() => void setSystemTime())

let w: World
let c: Client
let book: number
const call = <T = any>(name: string, input = {}) => w.call<T>(name, { clientId: c.id, ...input })
const start = (o: Parameters<typeof testClient>[1] = {}) => {
  c = testClient(w.db, { fiscalYearStart: '2027-01-01', ...o })
}
const fy = (date = '2027-12-31') => fiscalYearAt(w.db, c.id, date)!
type Line = { date: string; euro: number; account: string | null; text?: string; receipt?: string | null; taxKey?: string | null; id?: number }
const typed = (l: Line) => ({ date: l.date, amount: Math.round(l.euro * 100), text: l.text ?? 'Barzahlung', receipt: l.receipt ?? null, splits: [{ account: l.account, taxKey: l.taxKey ?? null, amount: Math.round(l.euro * 100) }], costCenter: null, documentId: null })
const enter = (l: Line) => call<number>('cash.saveEntry', { bookId: book, entry: typed(l) })
const check = (l: Line) => call<string | null>('cash.limitCheck', { bookId: book, id: l.id, entry: typed(l) })
const openBook = async () => {
  for (const nr of ['70001', '70002', '70003']) invoice('2027-07-01', 1, `alt${nr}`, nr)
  book = await call<number>('cash.saveBook', { book: { name: 'Kasse', account: '1000', start: '2027-07-01', opening: 100_000_00, kind: 'drawer', transfer: 'day', cardAccount: null, costCenter: null, active: true } })
}
const invoice = (date: string, euro: number, doc1: string, account = '70001', contra = '4980') => post(w.db, c.id, [{ date, amount: euro * 100, side: 'H', account, contra, taxKey: '9', doc1, text: 'Eingangsrechnung' }])[0]!
const refused = (share = 'whole') => { const h = helperView(w.db, c, fy(), 'cashLimit'); return [share, h.state, h.drafts.map((d) => [d.debit, d.credit, d.amount / 100])] }

beforeEach(async () => {
  w = await world()
  start()
})

describe('typing a line in the cash book (Art. 80 VO (EU) 2024/1624)', () => {
  beforeEach(openBook)
  test('names the rule above 10,000 euros, from 10 July 2027, and still takes the line', async () => {
    expect(await check({ date: '2027-07-09', euro: -11_900, account: '4980' })).toBeNull()
    expect(await check({ date: '2027-07-10', euro: -10_000, account: '4980' })).toBeNull()
    expect(await check({ date: '2027-07-10', euro: -11_900, account: '4980' })).toContain('§ 4 Abs. 5 Satz 1 Nr. 14 EStG')
    expect(await enter({ date: '2027-07-10', euro: -11_900, account: '4980', taxKey: '9' })).toBeNumber()
  })
  test('parts of one invoice count together, two invoices do not', async () => {
    await enter({ date: '2027-08-02', euro: -6_000, account: '70001', receipt: 'RE 4711' })
    expect(await check({ date: '2027-08-20', euro: -6_000, account: '70001', receipt: '4711' })).toContain('Mit der Zahlung vom 02.08.2027 sind es 12.000,00 €.')
    expect(await check({ date: '2027-08-20', euro: -6_000, account: '70001', text: 'Rest Rechnung 4711' })).toContain('12.000,00 €')
    expect(await check({ date: '2027-08-20', euro: -6_000, account: '70001', receipt: '4712' })).toBeNull()
    expect(await check({ date: '2027-08-20', euro: -6_000, account: '70002', receipt: '4711' })).toBeNull()
    // Without any number: the same partner on the same day.
    await enter({ date: '2027-09-01', euro: -6_000, account: '70003' })
    expect(await check({ date: '2027-09-01', euro: -6_000, account: '70003' })).toContain('12.000,00 €')
    expect(await check({ date: '2027-09-02', euro: -6_000, account: '70003' })).toBeNull()
  })
  test('wages, taxes, private money and the bank are not meant', async () => {
    for (const account of ['4120', '1755', '1780', '1360', '2100']) expect([account, await check({ date: '2027-08-02', euro: -15_000, account })]).toEqual([account, null])
    expect(await check({ date: '2027-08-02', euro: 15_000, account: '1360' })).toBeNull()
  })
  test('money from a customer, and the takings of a day', async () => {
    expect(await check({ date: '2027-08-02', euro: 12_000, account: '10001', receipt: 'RE-1' })).toContain('annehmen')
    expect(await check({ date: '2027-08-02', euro: 12_000, account: '8400', text: 'Küche' })).toContain('Die Tageseinnahme von vielen Kunden ist nicht gemeint.')
    expect(await check({ date: '2027-08-02', euro: 12_000, account: '8400', text: 'Tageseinnahme' })).toBeNull()
    await enter({ date: '2027-08-02', euro: 12_000, account: '8400', text: 'Tageseinnahme 19 %' })
    expect(await call('cash.limitFindings')).toEqual([])
    await enter({ date: '2027-08-03', euro: 12_000, account: '8400', text: 'Küche Schulz', receipt: 'RE-77' })
    expect(await call('cash.limitFindings')).toMatchObject([{ way: 'in', total: 12_000_00, payments: [{ text: 'Küche Schulz' }] }])
  })
  test('a line that is changed does not count twice', async () => {
    const id = await enter({ date: '2027-08-02', euro: -6_000, account: '70001', receipt: '4711' })
    expect(await check({ id, date: '2027-08-02', euro: -9_000, account: '70001', receipt: '4711' })).toBeNull()
  })
})

describe('booking on a cash account', () => {
  const line = (amount: number, over = {}) => ({ entry: { date: '2027-08-02', amount, side: 'S', account: '70001', contra: '1000', taxKey: null, doc1: '4711', text: 'Barzahlung', ...over } })
  test('the preview of a booking says it, too', async () => {
    const notes = async (o: ReturnType<typeof line>) => ((await call('booking.preview', o)) as { notes: string[] }).notes.filter((n) => n.includes('2024/1624'))
    expect(await notes(line(10_000_00))).toEqual([])
    expect(await notes(line(10_000_01))).toHaveLength(1)
    expect(await notes(line(12_000_00, { contra: '1200' }))).toEqual([])
    post(w.db, c.id, [{ date: '2027-08-01', amount: 6_000_00, side: 'S', account: '70001', contra: '1000', doc1: '4711' }])
    expect((await notes(line(6_000_00)))[0]).toContain('12.000,00 €')
  })
})

describe('§ 4 Abs. 5 Satz 1 Nr. 14 EStG: what was paid is not deductible', () => {
  test('two payments of one invoice: the net costs move to the refused ones, once, and reach the tax return', async () => {
    invoice('2027-08-01', 11_900, '4711')
    for (const [date, euro] of [['2027-08-02', 5_900], ['2027-08-20', 6_000]] as const) post(w.db, c.id, [{ date, amount: euro * 100, side: 'S', account: '70001', contra: '1000', doc1: '4711', text: 'Rechnung 4711 bar' }])
    expect(refused()).toEqual(['whole', 'open', [['2308', '4980', 10_000]]])
    const before = bookFigures(w.db, c, [fy()])
    expect(bookHelper(w.db, c, fy(), 'cashLimit', null)).toBe(1)
    expect(refused()[1]).toBe('booked')
    expect(bookHelper(w.db, c, fy(), 'cashLimit', null)).toBe(0)
    const after = bookFigures(w.db, c, [fy()])
    expect(after.result).toBe(before.result)
    expect(after.addBacks.other.amount - before.addBacks.other.amount).toBe(10_000_00)
    // The input tax stays: § 15 Abs. 1a UStG does not name number 14.
    expect(w.db.value('SELECT SUM(debit - credit) FROM postings WHERE clientId = ? AND account = ?', [c.id, '1576'])).toBe(1_900_00)
  })
  test('only what is above the limit, if the firm reads the law like that', async () => {
    invoice('2027-08-01', 11_900, '4711')
    post(w.db, c.id, [{ date: '2027-08-02', amount: 11_900_00, side: 'S', account: '70001', contra: '1000', doc1: '4711' }])
    await call('closing.saveHelper', { fiscalYearId: fy().id, key: 'cashLimit', input: { share: 'excess' } })
    // 1,900 of 11,900 euros are above the limit, 10,000 euros net × 1,900 / 11,900.
    expect(refused('excess')).toEqual(['excess', 'open', [['2308', '4980', 1_596.64]]])
  })
  test('an invoice paid partly by bank: only the part paid in cash', () => {
    invoice('2027-08-01', 23_800, '4711')
    post(w.db, c.id, [{ date: '2027-08-02', amount: 11_900_00, side: 'S', account: '70001', contra: '1000', doc1: '4711' }, { date: '2027-08-02', amount: 11_900_00, side: 'S', account: '70001', contra: '1200', doc1: '4711' }])
    expect(refused()[2]).toEqual([['2308', '4980', 10_000]])
  })
  test('EÜR: refused in the year of the payment, the profit rises by the net costs', async () => {
    start({ legalForm: 'einzelunternehmen', profitMethod: 'euer' })
    addFiscalYear(w.db, c.id, '2028-01-01')
    post(w.db, c.id, [{ date: '2027-08-01', amount: 11_900_00, side: 'H', account: '1000', contra: '4980', taxKey: '9', doc1: 'B1', text: 'Maschinenteile' }])
    invoice('2027-12-10', 11_900, '99')
    post(w.db, c.id, [{ date: '2028-01-10', amount: 11_900_00, side: 'S', account: '70001', contra: '1000', doc1: '99' }])
    const [y27, y28] = [fy(), fy('2028-12-31')]
    const profit = () => [y27, y28].map((y) => eur(w.db, c.id, y).profit / 100)
    const before = profit()
    for (const y of [y27, y28]) expect(bookHelper(w.db, c, y, 'cashLimit', null)).toBe(1)
    expect(profit().map((p, i) => p - before[i]!)).toEqual([10_000, 10_000])
    expect(businessProfit(w.db, c, [y27])!.profit / 100).toBe(profit()[0]!)
    expect(eur(w.db, c.id, y27).lines.find((l) => l.id === 'aus.168')).toMatchObject({ amount: 10_000_00, deductible: false })
  })
  test('accrual: an invoice of the year before, paid in the new year, belongs to the year of the costs', async () => {
    addFiscalYear(w.db, c.id, '2028-01-01')
    invoice('2027-12-10', 11_900, '99')
    await call('closing.carry', { fiscalYearId: fy().id }).catch(() => null)
    post(w.db, c.id, [{ date: '2028-01-10', amount: 11_900_00, side: 'S', account: '70001', contra: '1000', doc1: '99' }])
    expect(refused()[2]).toEqual([['2308', '4980', 10_000]])
    expect(helperView(w.db, c, fy('2028-12-31'), 'cashLimit').notes.join()).toContain('2027')
  })
  test('a machine: the depreciation of every year, after it stands in the register', async () => {
    const [entryId] = post(w.db, c.id, [{ date: '2027-08-02', amount: 11_900_00, side: 'H', account: '70001', contra: '0210', taxKey: '9', doc1: '5', text: 'Drehbank' }])
    post(w.db, c.id, [{ date: '2027-08-03', amount: 11_900_00, side: 'S', account: '70001', contra: '1000', doc1: '5' }])
    expect(helperView(w.db, c, fy(), 'cashLimit')).toMatchObject({ drafts: [], notes: [expect.stringContaining('0210')] })
    await call('assets.capture', { entryId, account: '0210', assets: [{ name: 'Drehbank', account: '0210', acquired: '2027-08-02', cost: 10_000_00, plans: { hgb: { method: { kind: 'linear', months: 60 } } } }] })
    bookDepreciation(w.db, c.id, fy().id, { mode: 'year' })
    // 10,000 / 5 years, 5 of 12 months.
    expect(refused()[2]).toEqual([['2308', '4830', 833.33]])
  })
  test('SKR04 has its own accounts', () => {
    start({ chart: 'skr04' })
    invoice('2027-08-01', 11_900, '4711', '70001', '6300')
    post(w.db, c.id, [{ date: '2027-08-02', amount: 11_900_00, side: 'S', account: '70001', contra: '1600', doc1: '4711' }])
    expect(refused()[2]).toEqual([['6968', '6300', 10_000]])
  })
  test('paid without an invoice: says so and books nothing', () => {
    post(w.db, c.id, [{ date: '2027-08-02', amount: 11_900_00, side: 'S', account: '70001', contra: '1000', doc1: '4711' }])
    expect(helperView(w.db, c, fy(), 'cashLimit')).toMatchObject({ state: 'open', drafts: [], missing: expect.stringContaining('11.900,00 €') })
  })
  test('without such a payment the list of year-end entries stays as it was', () => {
    expect(helperOverview(w.db, c, fy()).map((h) => h.key as string)).not.toContain('cashLimit')
    post(w.db, c.id, [{ date: '2027-08-02', amount: 11_900_00, side: 'H', account: '1000', contra: '4980', taxKey: '9' }])
    expect(helperOverview(w.db, c, fy()).find((h) => h.key === 'cashLimit')).toMatchObject({ state: 'open' })
  })
})

describe('the list of the year end', () => {
  test('names the costs that are not moved yet, with the way there, until they are booked', () => {
    const check = () => autoCheck('kasse_negativ', { db: w.db, client: c, fy: fy(), statement: statementOf(w.db, fy()), size: null })
    const warned = () => closeChecks(w.db, c, fy()).find((x) => x.key === 'helpers')!
    post(w.db, c.id, [{ date: '2027-08-01', amount: 20_000_00, side: 'S', account: '1000', contra: '0800', taxKey: '40' }])
    expect(check()).toEqual({ ok: true, text: 'Kasse nie im Minus' })
    post(w.db, c.id, [{ date: '2027-08-02', amount: 11_900_00, side: 'H', account: '1000', contra: '4980', taxKey: '9' }])
    expect(check()).toMatchObject({ ok: false, page: 'abschluss/buchungen?hilfe=cashLimit' })
    expect(warned()).toMatchObject({ state: 'hint', page: 'abschluss/buchungen', text: expect.stringContaining('Barzahlungen über 10.000 €') })
    bookHelper(w.db, c, fy(), 'cashLimit', null)
    expect(check()).toEqual({ ok: true, text: 'Kasse nie im Minus' })
    expect(warned().text).not.toContain('Barzahlungen')
  })
  test('the figures of the E-Bilanz stay whole: the costs move inside the books, not next to them', () => {
    post(w.db, c.id, [{ date: '2027-08-02', amount: 11_900_00, side: 'H', account: '1000', contra: '4980', taxKey: '9' }])
    bookHelper(w.db, c, fy(), 'cashLimit', null)
    expect(w.db.all('SELECT DISTINCT book FROM postings WHERE clientId = ? AND account = ?', [c.id, '2308'])).toEqual([{ book: 'all' }])
  })
})

describe('reading the data of a till', () => {
  const day = '2027-08-02'
  const table = (more = {}) => sale(day, '10:00', 1, { lines: [{ text: 'Einbauküche', quantity: 1, price: 12_000_00, rate: 19 }], ...more })
  const send = async (receipts: TillReceipt[], save: boolean) => {
    const form = new FormData()
    form.append('file', new File([zipOf({ ...till, unit: null, closings: [{ number: '7', createdAt: `${day}T18:00:00+02:00`, date: day, receipts }] })], 'kasse.zip'))
    if (save) form.append('mapping', '{}')
    return (await w.fetch(`cash/${c.id}/import`, { method: 'POST', body: form })).json() as Promise<any>
  }
  const found = () => tillFindings(w.db, c.id).find((f) => f.check === 'cashLimit')
  test('a receipt above the limit is named before and after, the takings of many receipts are not', async () => {
    const many = [2, 3, 4].map((n) => sale(day, `11:0${n}`, n, { lines: [{ text: 'Tisch', quantity: 1, price: 6_000_00, rate: 19 }] }))
    expect((await send([table(), ...many], false)).overLimit).toEqual([{ date: day, closing: '7', receipt: '1', cash: 12_000_00 }])
    await send([table(), ...many], true)
    expect(found()).toMatchObject({ tone: 'bad', count: 1, amount: 12_000_00, rows: [{ receipt: '1' }] })
  })
  test('a card pays the rest, or the money only comes from the safe: nothing', async () => {
    const receipts = [table({ card: 2_000_00 }), sale(day, '12:00', 2, { lines: [{ text: 'Einlage', quantity: 1, price: 15_000_00, rate: 0, type: 'Privateinlage' }] })]
    expect((await send(receipts, false)).overLimit).toEqual([])
    await send(receipts, true)
    expect(found()).toBeUndefined()
  })
})

describe('the page Kasse', () => {
  beforeEach(openBook)
  const close = () => call('cash.close', { bookId: book, date: '2027-09-30' })
  test('a finding stays until the costs are moved, or somebody says why it is none', async () => {
    await enter({ date: '2027-08-02', euro: -11_900, account: '4980', taxKey: '9', text: 'Regale' })
    await close()
    expect(await call('cash.limitFindings')).toMatchObject([{ way: 'out', total: 11_900_00, refused: 10_000_00, payments: [{ text: 'Regale', cashEntryId: expect.any(Number) }] }])
    bookHelper(w.db, getClient(w.db, c.id), fy(), 'cashLimit', null)
    expect(await call('cash.limitFindings')).toEqual([])
  })
  test('a payment is set aside with a reason, only of the own client', async () => {
    await enter({ date: '2027-08-02', euro: -6_000, account: '70001', receipt: '4711' })
    const id = await enter({ date: '2027-08-03', euro: -6_000, account: '70001', receipt: '4711' })
    expect(await call('cash.limitFindings')).toHaveLength(1)
    await expect(call('cash.clearLimit', { payments: [{ cashEntryId: id, entryId: null }], kind: 'apart', reason: '' })).rejects.toThrow('Grund')
    const other = testClient(w.db)
    await expect(w.call('cash.clearLimit', { clientId: other.id, payments: [{ cashEntryId: id, entryId: null }], kind: 'apart', reason: 'Anderer Auftrag' })).rejects.toThrow()
    await call('cash.clearLimit', { payments: [{ cashEntryId: id, entryId: null }], kind: 'apart', reason: 'Anderer Auftrag' })
    expect(await call('cash.limitFindings')).toEqual([])
    expect(await check({ date: '2027-08-04', euro: -6_000, account: '70001', receipt: '4711' })).toContain('12.000,00 €')
  })
})
