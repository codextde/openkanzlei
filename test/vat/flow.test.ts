import { afterAll, describe, expect, setSystemTime, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { getClient } from '../../src/server/access.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { filings, getFiling } from '../../src/server/modules/elster/service.ts'
import { commitBatch, getEntry, post } from '../../src/server/modules/ledger/service.ts'
import { setDeadline } from '../../src/server/modules/practice/service.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { dueReturns, noteDeadlines } from '../../src/server/modules/vat/overview.ts'
import { testClient, world } from '../helpers.ts'

setSystemTime(new Date('2027-01-05T09:00:00Z'))
afterAll(() => void setSystemTime())

const w = await world()
const { db, call } = w
setSetting(db, 'firm', { name: 'Testkanzlei', street: 'Hauptstr. 1', zip: '74523', city: 'Schwäbisch Hall' })
const number = { taxNumber: '2884081508157', taxOffice: '2884' }
const line = (date: string, euro: number, side: 'S' | 'H', account: string, contra: string, extra: Partial<EntryInput> = {}): EntryInput => ({ date, amount: Math.round(euro * 100), side, account, contra, ...extra })
/** Handed in through the portal. */
async function byHand(clientId: number, id: number, date = '2027-01-04', ticket = 'et1') {
  const form = new FormData()
  form.append('date', date)
  form.append('ticket', ticket)
  form.append('file', new File(['%PDF-1.4 Protokoll'], 'protokoll.pdf', { type: 'application/pdf' }))
  const response = await w.fetch(`elster/${clientId}/${id}/manual`, { method: 'POST', body: form })
  if (!response.ok) throw new Error(((await response.json()) as { error: string }).error)
}
const stateOf = async (clientId: number, period: string) => (await call('vat.year', { clientId, year: Number(period.slice(0, 4)) })).periods.find((p: { period: string }) => p.period === period)

describe('from the books to the tax office', () => {
  const c = testClient(db, number)
  post(db, c.id, [line('2026-11-03', 11_900, 'S', '10001', '8400'), line('2026-11-04', 1_190, 'H', '70001', '3400')])

  test('prepared, checked and filed by hand: liability, transfer and deadline follow', async () => {
    await call('vat.saveSettings', { clientId: c.id, pay: 'transfer', zm: 'month', zmServicesLast: false, officeIban: 'DE02 1203 0000 0000 2020 51', officeBic: 'BYLADEM1001' })
    setDeadline(db, { clientId: c.id, kind: 'ustva', title: 'Voranmeldung', due: '2026-12-10', ref: `ustva:${c.id}:2026-11` })
    expect(await stateOf(c.id, '2026-11')).toMatchObject({ state: 'ready', payable: 171_000, due: '2026-12-10', openEntries: 2 })
    const { filingId } = await call('vat.prepare', { clientId: c.id, period: '2026-11' })
    expect(getFiling(db, c.id, filingId)).toMatchObject({ type: 'UStVA', amount: 171_000, corrected: false, summary: [['Umsatzsteuer', '1.900,00 €'], ['Vorsteuer', '190,00 €'], ['Zahllast', '1.710,00 €']] })
    expect(getFiling(db, c.id, filingId).xml).toContain('<Kz83>1710.00</Kz83>')
    expect(await stateOf(c.id, '2026-11')).toMatchObject({ state: 'prepared', filingStatus: 'draft' })
    expect((await call('elster.check', { clientId: c.id, id: filingId })).problems).toEqual([])

    await byHand(c.id, filingId)
    const row = db.one<{ entryId: number; status: string; reference: string; filedAt: string }>('SELECT entryId, status, reference, filedAt FROM vatReturns WHERE filingId = ?', [filingId])!
    expect(row).toMatchObject({ status: 'filed', reference: 'et1', filedAt: '2027-01-04' })
    // USt-Vorauszahlungen an Verbindlichkeiten aus USt-Vorauszahlungen, on the last day of the month
    expect(getEntry(db, c.id, row.entryId)).toMatchObject({ date: '2026-11-30', amount: 171_000, side: 'S', account: '1780', contra: '1797' })
    expect(db.one("SELECT purpose, amount, iban, date FROM bankPayments WHERE clientId = ? AND ref LIKE 'vat:ustva:2026-11:%'", [c.id])).toEqual({ purpose: 'tax', amount: 171_000, iban: 'DE02120300000000202051', date: '2027-01-05' })
    expect(db.value<string>('SELECT status FROM deadlines WHERE ref = ?', [`ustva:${c.id}:2026-11`])).toBe('done')
    expect(await stateOf(c.id, '2026-11')).toMatchObject({ state: 'filed', payable: 171_000 })
  })

  test('the booked liability is no turnover and changes nothing', async () => {
    expect((await call('vat.period', { clientId: c.id, period: '2026-11' })).changes.fields).toEqual([])
    expect(call('vat.prepare', { clientId: c.id, period: '2026-11' })).rejects.toThrow('dieselben')
  })

  test('a later booking asks for a corrected return with Kz 10, and only the difference is owed (§ 153 AO)', async () => {
    for (const { id } of db.all<{ id: number }>("SELECT id FROM batches WHERE clientId = ? AND status = 'open'", [c.id])) commitBatch(db, c.id, id)
    post(db, c.id, [line('2026-11-28', 595, 'H', '70002', '4920', { taxKey: '9' }), line('2026-11-03', 11_900, 'S', '10001', '8400', { reversal: true })])
    const state = await stateOf(c.id, '2026-11')
    // Sales of 10,000 gone, input tax 95 more: 0 - 190 - 95 = -285
    expect(state).toMatchObject({ state: 'changed', payable: -28_500, difference: -199_500 })
    const { changes } = await call('vat.period', { clientId: c.id, period: '2026-11' })
    expect(changes.fields.map((f: { kz: string; before: number; after: number }) => [f.kz, f.before, f.after])).toEqual([['81', 1_000_000, 0], ['66', 19_000, 28_500], ['83', 171_000, -28_500]])
    const { filingId } = await call('vat.prepare', { clientId: c.id, period: '2026-11' })
    const { xml } = getFiling(db, c.id, filingId)
    // What fell away is said with a zero, otherwise the tax office keeps the old figure.
    expect(['<Kz10>1</Kz10>', '<Kz81>0</Kz81>', '<Kz66>285.00</Kz66>', '<Kz83>-285.00</Kz83>'].filter((part) => !xml.includes(part))).toEqual([])
    await byHand(c.id, filingId)
    const entryId = db.value<number>('SELECT entryId FROM vatReturns WHERE filingId = ?', [filingId])!
    expect(getEntry(db, c.id, entryId)).toMatchObject({ amount: 199_500, side: 'H', account: '1780', contra: '1797' })
    expect(await stateOf(c.id, '2026-11')).toMatchObject({ state: 'corrected', payable: -28_500 })
    expect(filings(db, c.id, { type: 'UStVA', period: '2026-11' })).toHaveLength(2)
  })

  test('what was filed is fixed in the database', () => {
    expect(() => db.run("UPDATE vatReturns SET payable = 1 WHERE status = 'filed'")).toThrow('festgeschrieben')
    expect(() => db.run("DELETE FROM filings WHERE status = 'manual'")).toThrow('festgeschrieben')
    expect(() => db.run("UPDATE filings SET amount = 1 WHERE status = 'manual'")).toThrow('festgeschrieben')
  })

  test('a draft can be thrown away and new figures replace it', async () => {
    post(db, c.id, [line('2026-12-01', 119, 'S', '10001', '8400')])
    const first = await call('vat.prepare', { clientId: c.id, period: '2026-12' })
    post(db, c.id, [line('2026-12-02', 119, 'S', '10001', '8400')])
    const second = await call('vat.prepare', { clientId: c.id, period: '2026-12' })
    expect([second.filingId, getFiling(db, c.id, second.filingId).amount]).toEqual([first.filingId, 3_800])
    await call('vat.drop', { clientId: c.id, kind: 'ustva', period: '2026-12' })
    expect(await stateOf(c.id, '2026-12')).toMatchObject({ state: 'ready', filingId: null })
  })
})

test('Dauerfristverlängerung: 1/11 due in February and taken off in December (§§ 46 to 48 UStDV)', async () => {
  const c = testClient(db, { ...number, vatExtension: true, fiscalYearStart: '2025-01-01' })
  addFiscalYear(db, c.id, '2026-01-01')
  // 2025: 57,894.74 net at 19 % = 11,000.00 euros of tax, all in January
  post(db, c.id, [line('2025-01-10', 68_894.74, 'S', '10001', '8400'), line('2026-12-10', 11_900, 'S', '10001', '8400')])
  // The form cuts the base to 57,894 euros: 10,999.86; one eleventh in whole euros is 999
  expect((await call('vat.year', { clientId: c.id, year: 2026 })).special[0]).toMatchObject({ basis: 1_099_986, amount: 99_900, due: '2026-02-10' })
  const { filingId } = await call('vat.prepareSpecial', { clientId: c.id, year: 2026, amount: 99_900 })
  expect(getFiling(db, c.id, filingId).xml).toContain('<Kz38>999</Kz38>')
  await byHand(c.id, filingId, '2026-02-09')
  const entryId = db.value<number>('SELECT entryId FROM vatReturns WHERE filingId = ?', [filingId])!
  expect(getEntry(db, c.id, entryId)).toMatchObject({ amount: 99_900, account: '1781', contra: '1797' })
  expect(await stateOf(c.id, '2026-12')).toMatchObject({ due: '2027-02-10', payable: 190_000 - 99_900 })
})

test('with an EÜR nothing is owed in the books before it is paid (§ 11 EStG)', async () => {
  const c = testClient(db, { ...number, profitMethod: 'euer', legalForm: 'einzelunternehmen', vatPeriod: 'quarter' })
  post(db, c.id, [line('2026-08-10', 119, 'S', '1200', '8400')])
  const { filingId } = await call('vat.prepare', { clientId: c.id, period: '2026-Q3' })
  expect(getFiling(db, c.id, filingId).xml).toContain('<Zeitraum>43</Zeitraum>')
  await byHand(c.id, filingId)
  expect(db.one('SELECT status, entryId FROM vatReturns WHERE filingId = ?', [filingId])).toEqual({ status: 'filed', entryId: null })
})

test('a new rhythm from next year on leaves the old year alone (§ 18 Abs. 2 UStG)', async () => {
  const c = testClient(db, { ...number, vatPeriod: 'quarter' })
  // 47,394 euros net at 19 % = 9,004.86 euros of tax: over 9,000 means monthly
  post(db, c.id, [line('2026-03-10', 56_400, 'S', '10001', '8400')])
  const { next } = await call('vat.year', { clientId: c.id, year: 2026 })
  expect(next).toMatchObject({ year: 2027, rhythm: 'month', now: 'quarter', change: true, complete: true })
  await call('vat.setRhythm', { clientId: c.id, from: 2027, rhythm: 'month' })
  expect((await call('vat.year', { clientId: c.id, year: 2026 })).rhythm).toBe('quarter')
  expect((await call('vat.year', { clientId: c.id, year: 2027 })).rhythm).toBe('month')
})

test('missing master data shows up in the check, not as a crash', async () => {
  const c = testClient(db)
  post(db, c.id, [line('2026-11-10', 119, 'S', '10001', '8400')])
  const { filingId } = await call('vat.prepare', { clientId: c.id, period: '2026-11' })
  const { problems } = await call('elster.check', { clientId: c.id, id: filingId })
  expect(problems.map((p: { level: string }) => p.level)).toContain('error')
  expect(getFiling(db, c.id, filingId).status).toBe('draft')
})

test('one overview for the firm: prepared in one go, a failure does not stop the others', async () => {
  const good = testClient(db, { ...number, name: 'Gut GmbH' })
  const empty = testClient(db, { ...number, name: 'Fertig GmbH' })
  for (const c of [good, empty]) post(db, c.id, [line('2026-11-10', 119, 'S', '10001', '8400')])
  await byHand(empty.id, (await call('vat.prepare', { clientId: empty.id, period: '2026-11' })).filingId)
  const rows = (await call('vat.firmMonth', { month: '2026-11' })) as { clientId: number; kind: string; state: string; amount: number }[]
  expect(rows.filter((r) => r.clientId === good.id || r.clientId === empty.id).map((r) => [r.clientId, r.kind, r.state, r.amount])).toEqual([[good.id, 'ustva', 'ready', 1_900], [empty.id, 'ustva', 'filed', 1_900]])
  const results = await call('vat.prepareMany', { items: [empty, good].map((c) => ({ clientId: c.id, kind: 'ustva', period: '2026-11' })) })
  expect(results.map((r: { clientId: number; filingId: number | null; error: string | null }) => [r.clientId, r.filingId !== null, r.error])).toEqual([[empty.id, false, 'Die Zahlen sind dieselben wie in der abgegebenen Voranmeldung.'], [good.id, true, null]])
})

test('deadlines are entered with the due date and ticked off when the return is filed', async () => {
  const c = testClient(db, { ...number, vatExtension: true })
  post(db, c.id, [line('2026-11-10', 119, 'S', '10001', '8400')])
  noteDeadlines(db, getClient(db, c.id))
  const book = () => Object.fromEntries(db.all<{ ref: string; due: string; status: string }>('SELECT ref, due, status FROM deadlines WHERE clientId = ?', [c.id]).map((d) => [d.ref.replace(`:${c.id}:`, ' '), [d.due, d.status]]))
  // The 10th of January 2027 is a Sunday.
  expect(book()).toMatchObject({ 'ustva 2026-11': ['2027-01-11', 'open'], 'ustva 2026-12': ['2027-02-10', 'open'], 'ustsva 2027': ['2027-02-10', 'open'] })
  await byHand(c.id, (await call('vat.prepare', { clientId: c.id, period: '2026-11' })).filingId)
  expect(book()['ustva 2026-11']).toEqual(['2027-01-11', 'done'])
  expect(dueReturns(db, getClient(db, c.id), '2026-11').map((r) => r.state)).toEqual(['filed'])
})
