import { expect, test } from 'bun:test'
import { addDays } from '../../src/core/dates.ts'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { age, daysToPay } from '../../src/core/opos/aging.ts'
import { looksLikeConsumer } from '../../src/core/opos/dunning.ts'
import { baseRateAt, defaultInterest, defaultPoints, defaultStart } from '../../src/core/opos/interest.ts'
import type { Client } from '../../src/server/module.ts'
import { addFiscalYear, fiscalYearAt, saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { getClient } from '../../src/server/access.ts'
import { balances, post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { allowances, bookAllowances } from '../../src/server/modules/opos/allowance.ts'
import { cancelRun, preview, run, runs } from '../../src/server/modules/opos/dunning.ts'
import { createRun, runPdf } from '../../src/server/modules/opos/runs.ts'
import { creditLimits, items, openItems, setCreditLimit } from '../../src/server/modules/opos/service.ts'
import { testClient, world } from '../helpers.ts'

const { db, call, fetch } = await world()
const invoice = (doc1: string, amount: number, date: string, account = '10001'): EntryInput => ({ date, amount, side: 'S', account, contra: '8400', doc1 })
const customer = (c: Client, account: string, name: string, more = {}) => savePartner(db, c, { kind: 'customer', account, name, termDays: 14, email: 'kunde@test.example', ...more })

test('§ 247 BGB: the base rate of each half year as published by the Bundesbank', () => {
  expect(['2016-07-01', '2022-12-31', '2023-07-01', '2024-06-30', '2025-06-30', '2026-06-30', '2026-12-31', '2027-01-01'].map(baseRateAt)).toEqual([-0.88, -0.88, 3.12, 3.62, 2.27, 1.27, 1.52, 2.02])
})

test('§ 288 BGB: nine points between businesses, five for consumers, the rate follows the half year', () => {
  expect([defaultPoints(false), defaultPoints(true)]).toEqual([9, 5])
  // 10.000 €: 181 days at 10,27 % are 509,28 €, 92 days at 10,52 % are 265,16 €.
  const both = defaultInterest([{ from: '2025-12-01', amount: 1_000_000 }], '2026-01-01', '2026-09-30', 9)
  expect(both.steps.map((s) => [s.from, s.to, s.days, s.rate, Math.round(s.interest)])).toEqual([['2026-01-01', '2026-06-30', 181, 10.27, 50928], ['2026-07-01', '2026-09-30', 92, 10.52, 26516]])
  expect(both.total).toBe(77444)
  // Leap year: 5.000 € for 91 days at 8,62 % over 366 days.
  expect(defaultInterest([{ from: '2023-12-01', amount: 500_000 }], '2024-01-01', '2024-03-31', 5).total).toBe(10716)
  // Half is paid on 1 February: 31 days on 1.000 €, then 28 days on 500 €, at 6,27 %.
  expect(defaultInterest([{ from: '2026-01-01', amount: 100_000 }, { from: '2026-02-01', amount: 50_000 }], '2026-01-01', '2026-02-28', 5).total).toBe(773)
})

test('§ 286 BGB: default starts with the reminder, between businesses at the latest after 30 days', () => {
  expect(defaultStart('2026-03-16', 'law', false, null)).toBe('2026-04-16')
  expect(defaultStart('2026-03-16', 'law', true, null)).toBeNull()
  expect(defaultStart('2026-03-16', 'law', true, '2026-04-01')).toBe('2026-04-02')
  expect(defaultStart('2026-03-16', 'due', true, null)).toBe('2026-03-17')
  // Saturday: due on Monday (§ 193 BGB).
  expect(defaultStart('2026-03-14', 'due', false, null)).toBe('2026-03-17')
})

test('age groups and days to pay', () => {
  const at = (days: number) => ({ dueDate: addDays('2026-12-31', -days), open: 100 })
  expect(age([at(-5), at(0), at(1), at(30), at(31), at(60), at(61), at(90), at(91)], '2026-12-31')).toEqual([200, 200, 200, 200, 100])
  expect(daysToPay([{ invoiced: '2026-01-01', due: '2026-01-15', paid: '2026-01-11', amount: 100 }, { invoiced: '2026-01-01', due: '2026-01-15', paid: '2026-01-31', amount: 300 }])).toEqual({ days: 25, late: 11 })
})

test('a business is told by its name or VAT number', () => {
  expect(['Sabine Vogt', 'Familie Kern'].map((n) => looksLikeConsumer(n, null))).toEqual([true, true])
  expect(['Moser GmbH', 'Architekturbüro Lenz', 'Wohnbau eG', 'Gemeinde Rosengarten', 'Goldener Adler GmbH & Co. KG'].map((n) => looksLikeConsumer(n, null))).toEqual([false, false, false, false, false])
  expect(looksLikeConsumer('Sabine Vogt', 'DE111111125')).toBe(false)
})

test('a run raises the level step by step, writes the letters and can be taken back', async () => {
  const c = testClient(db, { iban: 'DE02120300000000202051' })
  customer(c, '10001', 'Alpha GmbH')
  customer(c, '10002', 'Beta GmbH', { dunningBlocked: 1 })
  customer(c, '10003', 'Gamma GmbH')
  post(db, c.id, [invoice('1', 100_000, '2026-03-02'), invoice('2', 50_000, '2026-03-20'), invoice('3', 70_000, '2026-03-02', '10002'), invoice('4', 20_000, '2026-03-02', '10003'), { date: '2026-03-10', amount: 25_000, side: 'S', account: '1200', contra: '10003', doc1: 'Vorschuss' }])
  // Invoice 1 is due on 16 March; the first reminder goes out seven days later.
  expect(preview(db, c, '2026-03-22').letters).toEqual([])
  const first = preview(db, c, '2026-03-23')
  expect(first.letters).toMatchObject([{ account: '10001', level: 1, open: 100_000, interest: 0, fee: 0, total: 100_000, payUntil: '2026-04-02' }])
  expect(first.skipped.map((s) => [s.account, s.reason])).toEqual([['10002', 'partner'], ['10003', 'credit']])
  const one = await createRun(db, c, { date: '2026-03-23', accounts: ['10001'], without: [] }, null)
  expect(openItems(db, c.id, { account: '10001', asOf: '2026-03-23' }).map((i) => i.dunningLevel)).toEqual([1, 0])
  expect(preview(db, c, '2026-04-05').letters).toEqual([])
  // 14 days later, from 24 March on (after the first reminder) with interest: 14 days at 10,27 % on 1.000 €.
  const second = preview(db, c, '2026-04-06').letters[0]!
  expect(second).toMatchObject({ level: 2, open: 100_000, interest: 394, fee: 250, total: 100_644 })
  const two = await createRun(db, c, { date: '2026-04-10', accounts: ['10001'], without: [] }, null)
  expect(run(db, c.id, two).list).toMatchObject([{ level: 2, name: 'Alpha GmbH', sentAt: null }])
  expect(new TextDecoder().decode(runPdf(db, c.id, two).slice(0, 5))).toBe('%PDF-')
  expect(() => cancelRun(db, c.id, one, null)).toThrow('baut darauf auf')
  cancelRun(db, c.id, two, null)
  expect(items(db, c.id, { account: '10001', asOf: '2026-04-10' }).map((i) => i.dunningLevel)).toEqual([1, 0])
  cancelRun(db, c.id, one, null)
  expect(items(db, c.id, { account: '10001', asOf: '2026-04-10' }).map((i) => i.dunningLevel)).toEqual([0, 0])
  expect(runs(db, c.id).every((r) => r.cancelledAt)).toBe(true)
})

test('§ 288 Abs. 5 BGB: 40 € per claim from businesses instead of the letter fee, never from consumers', () => {
  let c = testClient(db)
  const defaults = preview(db, c, '2026-05-01')
  expect(defaults).toEqual({ letters: [], skipped: [] })
  saveClientSetting(db, c.id, 'opos', { flatFeeLevel: 1 })
  c = getClient(db, c.id)
  customer(c, '10001', 'Alpha GmbH')
  customer(c, '10002', 'Sabine Vogt')
  post(db, c.id, [invoice('1', 100_000, '2026-03-02'), invoice('2', 50_000, '2026-03-02'), invoice('3', 70_000, '2026-03-02', '10002')])
  expect(preview(db, c, '2026-05-01').letters.map((l) => [l.account, l.flatFee, l.fee])).toEqual([['10001', 8000, 0], ['10002', 0, 0]])
})

test('sending needs the mail server; runs of another client are refused', async () => {
  const c = testClient(db)
  const other = testClient(db)
  customer(c, '10001', 'Alpha GmbH')
  post(db, c.id, [invoice('1', 100_000, '2026-03-02')])
  const { id } = await call('opos.createRun', { clientId: c.id, date: '2026-05-01', accounts: ['10001'] })
  await expect(call('opos.sendRun', { clientId: c.id, id, letterIds: [1] })).rejects.toThrow('Postausgang')
  await expect(call('opos.run', { clientId: other.id, id })).rejects.toThrow('gibt es nicht')
  await expect(call('opos.cancelRun', { clientId: other.id, id })).rejects.toThrow('gibt es nicht')
  expect((await fetch(`opos/${other.id}/runs/${id}/letters.pdf`)).status).toBe(404)
  const file = await fetch(`opos/${c.id}/runs/${id}/letters.pdf`)
  expect([file.status, file.headers.get('content-type')]).toEqual([200, 'application/pdf'])
  for (const path of ['list.pdf?kind=customer', 'list.xlsx?kind=customer&form=balances', 'confirmations.pdf?asOf=2026-05-01', `handover.pdf?ids=${items(db, c.id, { asOf: '2026-05-01' })[0]!.id}`, 'handover.csv?ids=1']) expect((await fetch(`opos/${c.id}/${path}`)).status).toBe(200)
  expect((await fetch(`opos/${c.id}/list.pdf`, { headers: { cookie: '' } })).status).toBe(401)
})

test('a letter counts partial payments and credits, so that nobody is asked for too much', () => {
  const c = testClient(db)
  customer(c, '10001', 'Alpha GmbH')
  post(db, c.id, [invoice('1', 100_000, '2026-03-02'), { date: '2026-03-25', amount: 40_000, side: 'S', account: '1200', contra: '10001', doc1: '1' }, { date: '2026-04-01', amount: 5_000, side: 'H', account: '10001', contra: '8400', doc1: 'G1', text: 'Gutschrift Kulanz' }])
  expect(preview(db, c, '2026-04-10').letters[0]).toMatchObject({ open: 55_000, lines: [{ doc1: '1', amount: 100_000, open: 60_000 }, { doc1: 'G1', open: -5_000 }] })
})

test('§ 253 Abs. 4 HGB: allowances on the net claims; booking twice changes nothing', () => {
  const c = testClient(db)
  customer(c, '10001', 'Alpha GmbH')
  post(db, c.id, [invoice('1', 119_000, '2026-02-02'), invoice('2', 238_000, '2026-12-20')])
  const year = fiscalYearAt(db, c.id, '2026-12-31')!
  const [row] = allowances(db, c, year).rows
  expect(row).toMatchObject({ doc1: '1', open: 119_000, net: 100_000, suggested: 50, percent: 0 })
  db.insert('opAllowances', { clientId: c.id, fiscalYearId: year.id, itemId: row!.id, percent: 50 })
  // Single: 50 % of 1.000 €; general: 1 % of the other 2.000 €.
  expect(allowances(db, c, year)).toMatchObject({ base: 200_000, single: { target: 50_000, change: 50_000 }, general: { target: 2_000, change: 2_000 } })
  bookAllowances(db, c, year, 'all', null)
  const sums = balances(db, c.id, year)
  expect(['0998', '0996', '2451', '2450'].map((nr) => sums.get(nr)?.balance)).toEqual([-50_000, -2_000, 50_000, 2_000])
  expect(() => bookAllowances(db, c, year, 'all', null)).toThrow('stimmen schon')
  db.run('UPDATE opAllowances SET percent = 20')
  bookAllowances(db, c, year, 'all', null)
  expect(balances(db, c.id, year).get('2731')?.balance).toBe(-30_000)
  expect(() => allowances(db, testClient(db, { profitMethod: 'euer' }), year)).toThrow('Bilanzierung')
})

test('allowances of last year count before the opening is booked, and the chosen percentage goes on', () => {
  const c = testClient(db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(db, c.id, '2026-01-01')
  customer(c, '10001', 'Alpha GmbH')
  post(db, c.id, [invoice('1', 119_000, '2025-06-02'), invoice('2', 238_000, '2025-12-20')])
  const [last, year] = [fiscalYearAt(db, c.id, '2025-12-31')!, fiscalYearAt(db, c.id, '2026-12-31')!]
  db.insert('opAllowances', { clientId: c.id, fiscalYearId: last.id, itemId: items(db, c.id, { asOf: '2025-12-31' })[0]!.id, percent: 50, reason: 'Insolvenzantrag' })
  bookAllowances(db, c, last, 'all', null)
  // 50 % of 1.000 € and 1 % of 2.000 € stand on the accounts already: nothing to book as long as nothing changes.
  const same = { single: { target: 50_000, current: 50_000, change: 0 }, general: { target: 2_000, current: 2_000, change: 0 } }
  expect(allowances(db, c, year)).toMatchObject({ ...same, carriedFrom: last.name, rows: [{ percent: 50, reason: 'Insolvenzantrag' }, { percent: 0 }] })
  post(db, c.id, [{ date: '2026-01-01', amount: 50_000, side: 'S', account: '9000', contra: '0998', phase: 'open' }, { date: '2026-01-01', amount: 2_000, side: 'S', account: '9000', contra: '0996', phase: 'open' }])
  expect(allowances(db, c, year)).toMatchObject({ ...same, carriedFrom: null })
  post(db, c.id, [{ date: '2026-05-04', amount: 119_000, side: 'S', account: '1200', contra: '10001', doc1: '1' }])
  expect(allowances(db, c, year)).toMatchObject({ single: { target: 0, change: -50_000 } })
})

test('the letter knows when the customer is above the credit limit', () => {
  const c = testClient(db)
  customer(c, '10001', 'Alpha GmbH')
  post(db, c.id, [invoice('1', 100_000, '2026-03-02'), invoice('2', 50_000, '2026-04-20')])
  expect(creditLimits(db, c.id).size).toBe(0)
  setCreditLimit(db, c.id, '10001', 120_000)
  expect(creditLimits(db, c.id).get('10001')).toEqual({ limit: 120_000, open: 150_000 })
  expect(preview(db, c, '2026-04-22').letters[0]).toMatchObject({ open: 100_000, balance: 150_000, creditLimit: 120_000 })
  setCreditLimit(db, c.id, '10001', null)
  expect(creditLimits(db, c.id).size).toBe(0)
})
