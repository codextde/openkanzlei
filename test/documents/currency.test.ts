import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import type { Reading } from '../../src/server/modules/documents/read/types.ts'
import { applyReading } from '../../src/server/modules/documents/reader.ts'
import type { Doc } from '../../src/server/modules/documents/store.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { savePartner } from '../../src/server/modules/ledger/service.ts'
import { readFile } from '../../src/server/modules/documents/read/extract.ts'
import { renderPdf } from '../../src/server/pdf.ts'
import { testClient, type World, world } from '../helpers.ts'

/** Invoices in a foreign currency: the ledger is in euro (§ 244 HGB), the printed amount and the rate stay beside it. */
let w: World
let c: Client
let partner = 0
const call = (name: string, input: object) => w.call(`documents.${name}`, { clientId: c.id, ...input })
const reading = (over: Partial<Reading> & { currency: string; gross: number; date?: string; number?: string }): Reading => ({
  source: 'text', kind: 'invoice_in', credit: false, partnerId: partner, lines: [], skonto: null, paid: null, messages: [], pages: 1,
  taxes: [{ category: 'O', rate: 0, net: over.gross, tax: 0 }], ...over,
  fields: Object.fromEntries(Object.entries({ partner: 'Hudson Tools Inc.', number: over.number ?? 'INV-1', date: over.date ?? '2026-03-14', gross: over.gross, currency: over.currency, country: 'US' }).map(([k, value]) => [k, { value, sure: 1, from: 'text' }])),
})
let serial = 0
function put(r: Reading): number {
  const id = saveDocument(w.db, { clientId: c.id, name: `r${++serial}.pdf`, mime: 'application/pdf', bytes: new Uint8Array([serial]), kind: 'invoice_in', data: { autoKind: true } })
  applyReading(w.db, w.db.one<Doc>('SELECT * FROM documents WHERE id = ?', [id])!, r, 'Hudson Tools Inc.')
  return id
}
const money = (id: number) => w.db.one<Pick<Doc, 'amount' | 'currency' | 'fxAmount' | 'fxRate' | 'fxDate'>>('SELECT amount, currency, fxAmount, fxRate, fxDate FROM documents WHERE id = ?', [id])

beforeAll(async () => {
  w = await world()
  c = testClient(w.db)
  // Friday 13 March: no rate is published on the weekend. The last row keeps the test from asking the ECB.
  for (const [date, rate] of [['2026-03-13', 1.0921], ['2026-04-01', 1.25], ['2099-12-31', 9]] as const) w.db.insert('fxRates', { currency: 'USD', date, rate })
  w.db.insert('fxRates', { currency: 'GBP', date: '2099-12-31', rate: 9 })
  partner = savePartner(w.db, c, { kind: 'supplier', name: 'Hudson Tools Inc.', country: 'US', defaultAccount: '4980' })
})

test('the euro amount follows from the rate of the invoice date, or of the last banking day before it', () => {
  // 1 200.00 / 1.0921 = 1 098.80
  expect(money(put(reading({ currency: 'USD', gross: 120_000 })))).toEqual({ amount: 109_880, currency: 'USD', fxAmount: 120_000, fxRate: 1.0921, fxDate: '2026-03-13' })
  expect(money(put(reading({ currency: 'EUR', gross: 5_000, number: 'E-1' })))).toEqual({ amount: 5_000, currency: 'EUR', fxAmount: null, fxRate: null, fxDate: null })
  expect(money(put(reading({ currency: 'USD', gross: 10_000, credit: true, number: 'C-1' })))).toMatchObject({ amount: -9_157, fxAmount: -10_000 })
})

test('without a rate the amount stays open and the proposal says what is missing', async () => {
  const id = put(reading({ currency: 'GBP', gross: 8_000, number: 'GB-1' }))
  expect(money(id)).toEqual({ amount: null, currency: 'GBP', fxAmount: 8_000, fxRate: null, fxDate: null })
  const { proposal } = await call('propose', { id })
  expect(proposal.light).toBe('red')
  expect(proposal.problems.join(' ')).toContain('Kurs')
  await call('save', { id, fxRate: 0.8 })
  expect(money(id)).toEqual({ amount: 10_000, currency: 'GBP', fxAmount: 8_000, fxRate: 0.8, fxDate: null })
})

describe('corrections', () => {
  let id = 0
  test('another date takes its rate, another amount the same rate', async () => {
    id = put(reading({ currency: 'USD', gross: 50_000, number: 'K-1' }))
    await call('save', { id, date: '2026-04-02' })
    expect(money(id)).toEqual({ amount: 40_000, currency: 'USD', fxAmount: 50_000, fxRate: 1.25, fxDate: '2026-04-01' })
    await call('save', { id, amount: 25_000 })
    expect(money(id)).toMatchObject({ amount: 20_000, fxAmount: 25_000 })
  })
  test('a rate typed by hand stays until it is taken back', async () => {
    await call('save', { id, fxRate: 2 })
    await call('save', { id, date: '2026-04-03' })
    expect(money(id)).toEqual({ amount: 12_500, currency: 'USD', fxAmount: 25_000, fxRate: 2, fxDate: null })
    await call('save', { id, fxRate: null })
    expect(money(id)).toMatchObject({ amount: 20_000, fxRate: 1.25, fxDate: '2026-04-01' })
  })
  test('it was euro after all', async () => {
    await call('save', { id, currency: 'EUR' })
    expect(money(id)).toEqual({ amount: 25_000, currency: 'EUR', fxAmount: null, fxRate: null, fxDate: null })
    await call('save', { id, currency: 'USD' })
    expect(money(id)).toMatchObject({ amount: 20_000, fxAmount: 25_000 })
  })
})

test('posted in euro with currency, amount and rate on every entry', async () => {
  const id = put(reading({ currency: 'USD', gross: 100_001, number: 'B-1', date: '2026-04-01', taxes: [{ category: 'O', rate: 0, net: 100_001, tax: 0 }] }))
  const { proposal } = await call('propose', { id })
  // 1 000.01 / 1.25 = 800.008
  expect(proposal).toMatchObject({ gross: 80_001, fx: { currency: 'USD', amount: 100_001, rate: 1.25, date: '2026-04-01' } })
  expect(proposal.hints.join(' ')).toContain('1 € = 1,25 USD')
  const line = proposal.lines[0]
  const { entries } = await call('book', { id, booking: { date: '2026-04-01', number: 'B-1', settle: proposal.settle, lines: [{ ...line, account: '4980', amount: 30_000 }, { ...line, account: '4964', amount: 50_001 }].map(({ account, taxKey, amount, text }) => ({ account, taxKey, amount, text })) } })
  const rows = w.db.all<{ amount: number; currency: string; fxAmount: number; fxRate: number }>(`SELECT amount, currency, fxAmount, fxRate FROM entries WHERE id IN (${entries.join(',')}) ORDER BY id`)
  expect(rows).toEqual([{ amount: 30_000, currency: 'USD', fxAmount: 37_500, fxRate: 1.25 }, { amount: 50_001, currency: 'USD', fxAmount: 62_501, fxRate: 1.25 }])
})

test('the same invoice twice is found by the printed amount, a different currency is another invoice', () => {
  const first = put(reading({ currency: 'USD', gross: 77_700, number: 'D-1' }))
  const again = put(reading({ currency: 'USD', gross: 77_700, number: 'D-1', date: '2026-04-01' }))
  const euro = put(reading({ currency: 'EUR', gross: 77_700, number: 'D-1' }))
  const twin = (id: number) => w.db.value('SELECT duplicateOf FROM documents WHERE id = ?', [id])
  expect([twin(again), twin(euro)]).toEqual([first, null])
})

test('no SEPA transfer for an invoice in dollars', async () => {
  const id = put(reading({ currency: 'USD', gross: 10_000, number: 'P-1' }))
  const { payment } = await call('propose', { id })
  expect(payment.possible).toBe(false)
  expect(payment.why).toContain('USD')
})

test('an English invoice in dollars is read', async () => {
  const invoice = (date: string) => renderPdf({
    content: [{ text: 'Hudson Tools Inc.', fontSize: 15 }, '12 Mill Road, Albany NY 12207, USA', { text: 'Invoice', fontSize: 14, margin: [0, 20] }, { text: 'Bill to: Test GmbH, Hauptstraße 1, 70173 Stuttgart' },
      { table: { body: [['Invoice number', 'HT-2031'], ['Invoice date', date]] }, layout: 'noBorders' },
      { table: { widths: ['*', 90], body: [['Description', 'Amount'], ['Router bits, set of 12', '1,150.00'], ['Shipping', '50.00'], ['Total due', '$1,200.00']] }, margin: [0, 20] }],
  })
  const context = { self: { name: 'Test GmbH', vatId: null, iban: null, taxNumber: null }, partners: [] }
  const { reading } = await readFile(await invoice('March 14, 2026'), 'application/pdf', context)
  expect({ kind: reading.kind, number: reading.fields.number?.value, date: reading.fields.date?.value, gross: reading.fields.gross?.value, currency: reading.fields.currency?.value }).toEqual({ kind: 'invoice_in', number: 'HT-2031', date: '2026-03-14', gross: 120_000, currency: 'USD' })
  // Month or day first? Somebody has to look, the rate depends on it.
  expect((await readFile(await invoice('03/05/2026'), 'application/pdf', context)).reading.fields.date!.sure).toBeLessThan(0.8)
})
