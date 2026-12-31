import { afterAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import { createApp } from '../../src/server/app.ts'
import type { Client } from '../../src/server/module.ts'
import { bookDepreciation } from '../../src/server/modules/assets/service.ts'
import { limitNote, overCashLimit } from '../../src/server/modules/cash/limit.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { autoCheck } from '../../src/server/modules/closing/checks.ts'
import { bookAll, bookHelper, helperView } from '../../src/server/modules/closing/helpers/index.ts'
import { statementOf } from '../../src/server/modules/closing/workbench.ts'
import { modules } from '../../src/server/modules/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { createSession } from '../../src/server/modules/system/auth.ts'
import { testClient, type World, world } from '../helpers.ts'

/** Whole cases of § 4 Abs. 5 Satz 1 Nr. 14 EStG and Art. 80 VO (EU) 2024/1624: refunds, advances, discounts, years. */
setSystemTime(new Date('2028-12-20T09:00:00Z'))
afterAll(() => void setSystemTime())

let w: World
let c: Client
const start = (o: Parameters<typeof testClient>[1] = {}) => {
  c = testClient(w.db, { fiscalYearStart: '2027-01-01', ...o })
  addFiscalYear(w.db, c.id, '2028-01-01')
}
beforeEach(async () => {
  w = await world()
  start()
})
type Extra = Partial<Parameters<typeof post>[2][number]>
/** Debit an credit. */
const book = (date: string, euro: number, account: string, contra: string, more: Extra = {}) => post(w.db, c.id, [{ date, amount: Math.round(euro * 100), side: 'S', account, contra, ...more }])[0]!
const invoice = (date: string, euro: number, doc1: string, contra = '4980', more: Extra = {}) => book(date, euro, '70001', contra, { side: 'H', taxKey: '9', doc1, ...more })
const call = <T = any>(name: string, input = {}) => w.call<T>(name, { clientId: c.id, ...input })
const fy = (date = '2027-12-31') => fiscalYearAt(w.db, c.id, date)!
const helper = (date?: string) => helperView(w.db, c, fy(date), 'cashLimit')
const drafts = (date?: string) => helper(date).drafts.map((d) => [d.debit, d.credit, d.amount / 100])
const cases = () => overCashLimit(w.db, c).map((o) => [o.way, o.total / 100, o.payments.length])
const balance = (nr: string, books = "'all','hgb'") => w.db.value<number>(`SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND account = ? AND book IN (${books})`, [c.id, nr])! / 100

describe('what belongs together (Art. 80 Abs. 1: linked operations)', () => {
  test('four rents of 3,500 euros are four deals, "August 2027" is no invoice number', () => {
    for (const [name, month] of [['August', '08'], ['September', '09'], ['Oktober', '10'], ['November', '11']]) {
      invoice(`2027-${month}-01`, 3_500, `M${month}`, '4210', { taxKey: null, text: `Miete ${name} 2027` })
      book(`2027-${month}-03`, 3_500, '70001', '1000', { doc1: `M${month}`, text: `Miete ${name} 2027` })
    }
    expect([cases(), drafts()]).toEqual([[], []])
  })
  test('a number in the text counts after "Rechnung", or when the partner has such an invoice', () => {
    invoice('2027-08-01', 12_000, '88123')
    for (const [day, text] of [['02', 'Rate 1 zu 88123'], ['09', 'Rate 2 zu 88123']]) book(`2027-08-${day}`, 6_000, '70001', '1000', { text })
    for (const [day, text] of [['16', 'Rechnung 555 Teil 1'], ['23', 'Rechnung 555 Teil 2']]) book(`2027-08-${day}`, 6_000, '70002', '1000', { text })
    for (const day of ['16', '23']) book(`2027-08-${day}`, 6_000, '70003', '1000', { text: 'Lieferung 88123' })
    expect(cases()).toEqual([['out', 12_000, 2], ['out', 12_000, 2]])
  })
  test('receipt numbers that start again every year join nothing', () => {
    book('2027-08-02', 6_000, '4980', '1000', { doc1: 'K-012', taxKey: '9', text: 'Regale' })
    book('2028-02-02', 6_000, '4980', '1000', { doc1: 'K-012', taxKey: '9', text: 'Lampen' })
    expect(cases()).toEqual([])
    book('2028-02-20', 6_000, '4980', '1000', { doc1: 'K-012', taxKey: '9', text: 'Lampen, Rest' })
    expect(cases()).toEqual([['out', 12_000, 2]])
  })
  test('the takings of a day are many deals, whatever they are called', async () => {
    const bookId = await call('cash.saveBook', { book: { name: 'Kasse', account: '1000', start: '2027-07-01', opening: 0, kind: 'drawer', transfer: 'day', cardAccount: null, costCenter: null, active: true } })
    const enter = (i: number, text: string) => call('cash.saveEntry', { bookId, entry: { date: `2027-08-0${i + 1}`, amount: 11_900_00, text, receipt: `Z-21${i}`, splits: [{ account: '8400', taxKey: null, amount: 11_900_00 }], costCenter: null, documentId: null } })
    for (const [i, text] of ['Tageskasse 02.08.', 'Kassenbericht 214', 'Z 214', 'Tagesabschluss', 'Barverkauf', 'Tageseinnahme', 'Verkauf'].entries()) await enter(i, text)
    expect(await call('cash.limitFindings')).toEqual([])
    await enter(8, 'Küche Schulz, Rechnung 77')
    expect(await call('cash.limitFindings')).toHaveLength(1)
  })
})

describe('what is left to refuse', () => {
  test('goods returned, with a credit note and the money back: nothing', async () => {
    invoice('2027-08-01', 11_900, '4711')
    book('2027-08-05', 11_900, '70001', '1000', { doc1: '4711' })
    expect(drafts()).toEqual([['2308', '4980', 10_000]])
    book('2027-08-20', 11_900, '70001', '4980', { taxKey: '9', doc1: 'GS4711', text: 'Gutschrift zu 4711' })
    expect([balance('4980'), drafts()]).toEqual([0, []])
    book('2027-08-25', 11_900, '1000', '70001', { doc1: 'GS4711', text: 'Rückzahlung' })
    expect([cases(), drafts(), await call('cash.limitFindings')]).toEqual([[], [], []])
  })
  test('the same without a partner', () => {
    book('2027-08-05', 11_900, '4980', '1000', { taxKey: '9', doc1: '4711' })
    book('2027-08-15', 11_900, '1000', '4980', { taxKey: '9', doc1: '4711', text: 'Rückgabe' })
    expect([balance('4980'), cases(), drafts()]).toEqual([0, [], []])
  })
  test('a part of 2,380 euros comes back: 8,000 of 10,000 euros stay refused, with or without a credit note', () => {
    invoice('2027-08-01', 11_900, '4711')
    book('2027-08-05', 11_900, '70001', '1000', { doc1: '4711' })
    book('2027-08-25', 2_380, '1000', '70001', { doc1: '4711', text: 'Rückzahlung' })
    expect(drafts()).toEqual([['2308', '4980', 8_000]])
    book('2027-08-26', 2_380, '70001', '4980', { taxKey: '9', doc1: 'GS4711' })
    expect(drafts()).toEqual([['2308', '4980', 8_000]])
  })
  test('never more than stands on the account: the costs were booked away without naming the invoice', () => {
    invoice('2027-08-01', 11_900, '4711')
    book('2027-08-05', 11_900, '70001', '1000', { doc1: '4711' })
    book('2027-08-26', 4_000, '1360', '4980')
    expect(drafts()).toEqual([['2308', '4980', 6_000]])
  })
  test('2 % discount: 11,662 euros paid are 9,800 euros of costs', () => {
    invoice('2027-08-01', 11_900, '4711')
    book('2027-08-05', 11_662, '70001', '1000', { discount: 238_00, taxKey: '9', doc1: '4711' })
    expect(drafts()).toEqual([['2308', '4980', 9_800]])
  })
  test('an advance of a customer that goes back is no purchase', async () => {
    book('2027-08-01', 11_900, '1200', '1718', { doc1: 'A1' })
    book('2027-08-10', 11_900, '1718', '1000', { doc1: 'A1', text: 'Anzahlung zurück' })
    expect([cases(), helper().state, await call('cash.limitFindings')]).toEqual([[], 'none', []])
  })
  test.each(['1518', '1510', '0299'])('an advance on %s: open until the invoice clears it, then its costs', (nr) => {
    const check = () => autoCheck('kasse_negativ', { db: w.db, client: c, fy: fy(), statement: statementOf(w.db, fy()), size: null })
    book('2027-07-11', 50_000, '1000', '0800', { taxKey: '40' })
    book('2027-08-05', 11_900, nr, '1000', { doc1: 'AZ1', text: 'Anzahlung Beratung' })
    expect(helper()).toMatchObject({ state: 'open', drafts: [], notes: [], missing: expect.stringContaining('11.900,00 €') })
    expect(check()).toMatchObject({ ok: false })
    invoice('2027-10-01', 23_800, '800')
    book('2027-10-01', 11_900, '70001', nr, { doc1: '800' })
    expect(drafts()).toEqual([['2308', '4980', 10_000]])
    bookHelper(w.db, c, fy(), 'cashLimit', null)
    expect(check()).toMatchObject({ ok: true })
  })
  test('business meals are refused once: 10,000 euros, not 13,000', () => {
    book('2027-09-01', 11_900, '4650', '1000', { taxKey: '9', doc1: 'B77', text: 'Sommerfest Kunden' })
    bookAll(w.db, c, fy(), null)
    expect(['4650', '4654', '2308'].map((nr) => balance(nr))).toEqual([0, 0, 10_000])
    expect(bookAll(w.db, c, fy(), null)).toBe(0)
  })
  test('30 % of the meals were moved before: together still 10,000 euros', () => {
    book('2027-09-01', 11_900, '4650', '1000', { taxKey: '9', doc1: 'B77' })
    book('2027-09-30', 3_000, '4654', '4650')
    bookAll(w.db, c, fy(), null)
    expect(['4650', '4654', '2308'].map((nr) => balance(nr))).toEqual([0, 3_000, 7_000])
  })
  test('a faster depreciation for tax stays in the tax books', async () => {
    const entryId = invoice('2027-08-02', 11_900, '5', '0210', { text: 'Drehbank' })
    book('2027-08-03', 11_900, '70001', '1000', { doc1: '5' })
    await call('assets.capture', { entryId, account: '0210', assets: [{ name: 'Drehbank', account: '0210', acquired: '2027-08-02', cost: 10_000_00, plans: { hgb: { method: { kind: 'linear', months: 60 } }, tax: { method: { kind: 'linear', months: 36 } } } }] })
    bookDepreciation(w.db, c.id, fy().id, { mode: 'year' })
    // Five months: 833.33 of 60 months, 1,388.89 of 36.
    expect([balance('4830'), balance('4830', "'all','tax'")]).toEqual([833.33, 1_388.89])
    bookHelper(w.db, c, fy(), 'cashLimit', null)
    expect([balance('4830'), balance('4830', "'all','tax'"), balance('2308'), balance('2308', "'all','tax'")]).toEqual([0, 0, 833.33, 1_388.89])
    expect(helper().state).toBe('booked')
  })
})

describe('who has looked at it, and who may', () => {
  const clear = (ids: number[], kind: string) => call('cash.clearLimit', { payments: ids.map((entryId) => ({ entryId, cashEntryId: null })), kind, reason: 'mit dem Kunden geklärt' })
  test('a third part after "Erledigt" is named with all three: 18,000 euros', async () => {
    const ids = ['01', '02'].map((day) => book(`2027-08-${day}`, 6_000, '1000', '10001', { doc1: 'A1' }))
    await clear(ids, 'done')
    expect(await call('cash.limitFindings')).toEqual([])
    expect(limitNote(w.db, c, { date: '2027-09-01', parts: [{ account: '10001', amount: 6_000_00 }], text: '', doc: 'A1', documentId: null })).toContain('18.000,00 €')
    book('2027-09-01', 6_000, '1000', '10001', { doc1: 'A1' })
    expect(await call('cash.limitFindings')).toMatchObject([{ total: 18_000_00, payments: [{ cleared: true }, { cleared: true }, { cleared: false }] }])
  })
  test('costs in a closed year: corrected in the tax return, and nothing is open any more', async () => {
    invoice('2027-12-10', 11_900, '99')
    w.db.run("UPDATE fiscalYears SET status = 'closed' WHERE id = ?", [fy().id])
    const id = book('2028-01-10', 11_900, '70001', '1000', { doc1: '99' })
    expect(await call('cash.limitFindings')).toMatchObject([{ closed: true, year: { name: '2027' }, refused: 10_000_00 }])
    expect(helper('2028-12-31').notes.join()).toContain('berichtigte Steuererklärung')
    await clear([id], 'done')
    expect([await call('cash.limitFindings'), helper('2028-12-31').notes]).toEqual([[], []])
  })
  test('what the rule does not mean is refused no longer', async () => {
    const id = book('2027-08-05', 11_900, '4980', '1000', { taxKey: '9', doc1: '4711' })
    await clear([id], 'exempt')
    expect([cases(), drafts()]).toEqual([[], []])
  })
  test('texts of the ledger only with the right to the books', async () => {
    const id = book('2027-08-05', 30_000, '4950', '1000', { doc1: 'HON-7', text: 'Vergleich Scheidung Meyer, Anwalt' })
    const session = (perms: object) => createSession(w.db, w.db.insert('users', { email: `${Math.random()}@test.example`, name: 'Kollegin', kind: 'staff', role: 'staff', allClients: 1, perms: JSON.stringify(perms), createdAt: new Date().toISOString() }))
    const as = async (perms: object, name: string) => (await createApp({ db: w.db, modules })(new Request(`http://localhost/api/cash.${name}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `ok_session=${session(perms)}` }, body: JSON.stringify({ clientId: c.id }) }))).text()
    expect(await as({ bank: 'read' }, 'limitFindings')).toBe('[]')
    expect(await as({ bank: 'read', rewe: 'read' }, 'limitFindings')).toContain('Meyer')
    await clear([id], 'done')
    expect(await as({ bank: 'read' }, 'limitCleared')).toBe('[]')
    expect(await as({ bank: 'read', rewe: 'read' }, 'limitCleared')).toContain('Meyer')
  })
})
