import { describe, expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { computeVat, specialPrepayment, totals, vatForm } from '../../src/core/vat/form.ts'
import { elsterPeriod, periodAt, periodLabel, periodRange, previousPeriod } from '../../src/core/vat/periods.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { getClient } from '../../src/server/access.ts'
import { post, reverseEntry } from '../../src/server/modules/ledger/service.ts'
import { lineEntries, vatOf, vatRhythmOf } from '../../src/server/modules/vat/service.ts'
import { testClient, world } from '../helpers.ts'

const { db } = await world()
const euro = (n: number) => Math.round(n * 100)
const line = (date: string, amount: number, side: 'S' | 'H', account: string, contra: string, extra: Partial<EntryInput> = {}): EntryInput => ({ date, amount: euro(amount), side, account, contra, ...extra })

test('Kz 83 of the official example for the UStVA 2026', () => {
  const values = Object.fromEntries(Object.entries({ 35: 10_000, 36: 1600, 66: 15_000, 69: 200, 81: 150_000, 86: 25_000 }).map(([k, v]) => [k, v * 100]))
  // 150,000 x 19 % + 25,000 x 7 % + 1,600 = 31,850; less 15,000 input tax, plus 200
  expect(totals(vatForm(2026), values)).toEqual({ lines: { tax: 3_185_000, remaining: 1_685_000, before: 1_705_000 }, payable: 1_705_000 })
})

test('special prepayment: official example of the 2027 instructions (§ 47 UStDV)', () => {
  expect(specialPrepayment(euro(39_000 + 5_000))).toBe(euro(4_000))
  expect(specialPrepayment(euro(10_999.99))).toBe(euro(999))
  // Only six months of business last year: the sum is turned into a full year (§ 47 Abs. 2 UStDV).
  expect(specialPrepayment(euro(5_500), 6)).toBe(euro(1_000))
  expect(specialPrepayment(euro(-2_000))).toBe(0)
})

test('periods', () => {
  expect(periodRange('2026-Q1')).toEqual({ from: '2026-01-01', to: '2026-03-31' })
  expect(periodAt('2026-08-15', 'quarter')).toBe('2026-Q3')
  expect(previousPeriod('2026-01')).toBe('2025-12')
  expect(previousPeriod('2026-Q1')).toBe('2025-Q4')
  expect([elsterPeriod('2026-07'), elsterPeriod('2026-Q2')]).toEqual(['07', '42'])
  expect(periodLabel('2026-Q4')).toBe('4. Quartal 2026')
})

describe('a month with every common case, calculated by hand', () => {
  const c = testClient(db)
  post(db, c.id, [
    line('2026-11-02', 11_900, 'S', '10001', '8400'),
    line('2026-11-05', 119.5, 'H', '10001', '8400', { text: 'Gutschrift' }),
    line('2026-11-06', 1_070.55, 'S', '10002', '8300'),
    line('2026-11-07', 5_000.99, 'S', '10003', '8125', { vatId: 'ATU12345675' }),
    line('2026-11-07', 2_000, 'S', '10004', '8120'),
    line('2026-11-08', 1_500, 'S', '10005', '8336', { vatId: 'NL123456789B13' }),
    line('2026-11-08', 700, 'S', '10006', '8337'),
    line('2026-11-09', 300, 'S', '1200', '8100'),
    line('2026-11-09', 400, 'S', '1200', '8338'),
    line('2026-11-10', 5_950, 'H', '70001', '3400'),
    line('2026-11-10', 214, 'H', '70002', '3300'),
    line('2026-11-11', 3_000, 'H', '70003', '3425'),
    line('2026-11-11', 1_000.5, 'H', '70003', '3420'),
    line('2026-11-12', 100, 'H', '70004', '4806', { taxKey: '506' }),
    line('2026-11-12', 200, 'H', '70005', '4806', { taxKey: '94' }),
    line('2026-11-12', 100, 'H', '70005', '4806', { taxKey: '95' }),
    line('2026-11-13', 123.45, 'S', '1588', '1200', { text: 'Einfuhrumsatzsteuer' }),
    line('2026-11-14', 50, 'S', '1200', '1783', { text: '§ 14c' }),
    line('2026-11-16', 11_662, 'S', '1200', '10001', { discount: euro(238), taxKey: '3' }),
    line('2026-11-20', 119, 'S', '2406', '10001', { text: 'Forderungsausfall' }),
    // Not part of the return: payment of the tax itself and an entry in another month.
    line('2026-11-10', 777, 'S', '1780', '1200'),
    line('2026-12-01', 1_190, 'S', '10001', '8400'),
  ])
  const f = vatOf(db, c, '2026-11')

  test('fields of the form', () => {
    expect(f.values).toEqual({
      // 10,000.00 - 100.42 credit note - 200.00 discount - 100.00 bad debt = 9,599.58
      '81': euro(9_599), '86': euro(1_000), '41': euro(5_000), '43': euro(2_000), '48': euro(300), '89': euro(3_000), '93': euro(1_000),
      '46': euro(100), '47': euro(19), '84': euro(300), '85': euro(57), '60': euro(700), '21': euro(1_500), '45': euro(400),
      '66': euro(964), '61': euro(640.04), '62': euro(123.45), '67': euro(57), '69': euro(50), '50': euro(100),
      // 1,823.81 + 70 + 570 + 70 + 19 + 57 = 2,609.81; - 1,784.49 = 825.32; + 50
      '83': euro(875.32),
    })
    expect(f.lines).toEqual({ tax: euro(2_609.81), remaining: euro(825.32), before: euro(875.32) })
  })

  test('the difference to the tax accounts is the rounding of the form', () => {
    expect(f.booked).toBe(euro(875.51))
    expect(f.rounding).toBe(euro(-0.19))
  })

  test('each line opens its entries, and they add up to it', () => {
    const entries = lineEntries(db, c, '2026-11', '81', () => true)
    expect(entries.map((e) => e.amount)).toEqual([1_000_000, -10_042, -20_000, -10_000])
    for (const kz of Object.keys(f.exact)) expect([kz, lineEntries(db, c, '2026-11', kz, () => true).reduce((t, e) => t + e.amount, 0)]).toEqual([kz, f.exact[kz]!])
  })
})

test('Generalumkehr takes a sale out of its own period', () => {
  const c = testClient(db)
  const [id] = post(db, c.id, [line('2026-03-15', 11_900, 'S', '10001', '8400')])
  reverseEntry(db, c.id, id!, { date: '2026-04-02' })
  expect(vatOf(db, c, '2026-03').payable).toBe(euro(1_900))
  expect(vatOf(db, c, '2026-04').values).toEqual({ '81': euro(-10_000), '83': euro(-1_900) })
})

test('negative bases are cut towards zero', () => {
  const c = testClient(db)
  post(db, c.id, [line('2026-03-15', 119.99, 'H', '10001', '8400')])
  expect(vatOf(db, c, '2026-03').values).toEqual({ '81': euro(-100), '83': euro(-19) })
})

test('Ist-Versteuerung: the sale counts when it is paid (§ 20, § 13 Abs. 1 Nr. 1 Buchst. b UStG), input tax at once', () => {
  const c = testClient(db, { vatMethod: 'ist' })
  post(db, c.id, [line('2026-01-20', 11_900, 'S', '10001', '8400', { doc1: 'R1' }), line('2026-01-21', 1_190, 'H', '70001', '3400')])
  expect(vatOf(db, c, '2026-01').values).toEqual({ '66': euro(190), '83': euro(-190) })
  post(db, c.id, [line('2026-02-10', 5_950, 'S', '1200', '10001', { doc1: 'R1' })])
  expect(vatOf(db, c, '2026-02').values).toEqual({ '81': euro(5_000), '83': euro(950) })
  expect(vatOf(db, c, '2026-Q1').payable).toBe(euro(760))
  // Cash sales count at once.
  post(db, c.id, [line('2026-03-02', 119, 'S', '1000', '8400')])
  expect(vatOf(db, c, '2026-03').values).toEqual({ '81': euro(100), '83': euro(19) })
})

test('small business (§ 19 UStG): no tax on sales, but on services from abroad (§ 13b), without deduction', () => {
  const c = testClient(db, { vatMethod: 'none', vatPeriod: 'none' })
  post(db, c.id, [line('2026-03-02', 1_190, 'S', '1200', '8195'), line('2026-03-05', 100, 'H', '70001', '4806', { taxKey: '506' }), line('2026-03-06', 119, 'H', '1200', '4930', { taxKey: '9' })])
  expect(vatOf(db, c, '2026-Q1').values).toEqual({ '48': euro(1_190), '46': euro(100), '47': euro(19), '83': euro(19) })
})

test('tax moved to the settlement accounts at year end is no turnover, a correction of input tax is', () => {
  const c = testClient(db)
  post(db, c.id, [line('2026-12-30', 1_900, 'S', '1776', '1789'), line('2026-12-30', 300, 'S', '1789', '1576'), line('2026-12-10', 40, 'H', '1576', '4900')])
  expect(vatOf(db, c, '2026-12').values).toEqual({ '66': euro(-40), '83': euro(40) })
})

test('tax booked without its base brings the base behind it', () => {
  const c = testClient(db)
  post(db, c.id, [line('2026-06-10', 19, 'S', '4900', '1776')])
  expect(vatOf(db, c, '2026-06').values).toEqual({ '81': euro(100), '83': euro(19) })
})

test('base and tax of a pair are always given together', () => {
  expect(computeVat(2026, [{ code: 'RC13B19', role: 'base', base: 50, tax: 0 }, { code: 'RC13B19', role: 'out', base: 0, tax: 10 }]).values).toEqual({ '84': 0, '85': 10, '83': 10 })
})

test('works with SKR04 and longer account numbers', () => {
  const c = testClient(db, { chart: 'skr04', accountLength: 6 })
  post(db, c.id, [line('2026-05-02', 11_900, 'S', '1000001', '440000'), line('2026-05-03', 100, 'H', '7000001', '683700', { taxKey: '506' }), line('2026-05-04', 77.77, 'S', '143300', '180000')])
  expect(vatOf(db, c, '2026-05').values).toEqual({ '81': euro(10_000), '46': euro(100), '47': euro(19), '67': euro(19), '62': euro(77.77), '83': euro(1_822.23) })
})

test('the rhythm of past years survives a change', () => {
  const c = testClient(db, { vatPeriod: 'quarter' })
  saveClientSetting(db, c.id, 'vat', { until: { 2026: 'month' } })
  const changed = getClient(db, c.id)
  expect([2025, 2026, 2027].map((y) => vatRhythmOf(changed, y))).toEqual(['month', 'month', 'quarter'])
})
