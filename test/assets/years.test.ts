import { beforeAll, expect, test } from 'bun:test'
import { type Asset, type Method, schedule } from '../../src/core/assets/depreciation.ts'
import { fiscalCalendar, regularCalendar } from '../../src/core/assets/years.ts'
import { sum } from '../../src/core/money.ts'
import type { Client } from '../../src/server/module.ts'
import { saveAsset } from '../../src/server/modules/assets/register.ts'
import { assetSchedule, bookDepreciation, depreciationDue } from '../../src/server/modules/assets/service.ts'
import type { AssetInput, Plan } from '../../src/server/modules/assets/types.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))

const yearOf = (c: Client, date: string) => fiscalYearAt(w.db, c.id, date)!
const machine: AssetInput = { name: 'Drehbank', account: '0210', acquired: '2024-05-10', cost: 1_200_000, plans: { hgb: { method: { kind: 'linear', months: 60 } } } }
const declining = (months: number, rate: number): Plan => ({ method: { kind: 'declining', months, rate } })
const due = (c: Client, date: string) => sum(depreciationDue(w.db, c.id, yearOf(c, date).id).map((d) => d.amount))
/** Calendar years up to 2025, a short year from January to June 2026, then July to June. */
const change = (c: Client) => {
  addFiscalYear(w.db, c.id, '2026-01-01', '2026-06-30')
  addFiscalYear(w.db, c.id, '2026-07-01')
}

test('§ 7 Abs. 2 EStG: a changed fiscal year leaves the depreciation of booked years alone', () => {
  const c = testClient(w.db, { fiscalYearStart: '2024-01-01' })
  addFiscalYear(w.db, c.id, '2025-01-01')
  saveAsset(w.db, c.id, { ...machine, plans: { hgb: declining(120, 2000) } })
  for (const date of ['2024-06-01', '2025-06-01']) bookDepreciation(w.db, c.id, yearOf(c, date).id, { mode: 'year' })
  change(c)
  expect([due(c, '2024-06-01'), due(c, '2025-06-01')]).toEqual([0, 0])
  const rows = ['2024-06-01', '2025-06-01', '2026-03-01', '2026-09-01'].map((date) => assetSchedule(w.db, c.id, yearOf(c, date).id)[0]!)
  // 12.000 x 20 % x 8/12; 10.400 x 20 %; 8.320 x 20 % x 6/12; 7.488 x 20 %
  expect(rows.map((r) => r.depreciationYear)).toEqual([160_000, 208_000, 83_200, 149_760])
})

test('§ 7 Abs. 1 Satz 4, Abs. 2 EStG, § 8b EStDV: a short fiscal year takes its months from the book value at its start', () => {
  const c = testClient(w.db, { fiscalYearStart: '2025-01-01' })
  change(c)
  saveAsset(w.db, c.id, { ...machine, acquired: '2025-08-04', cost: 10_000_000, plans: { hgb: declining(120, 3000) } })
  // 100.000 x 30 % x 5/12 = 12.500; 87.500 x 30 % x 6/12 = 13.125; 74.375 x 30 %
  expect(['2025-06-01', '2026-03-01', '2026-09-01'].map((date) => due(c, date))).toEqual([1_250_000, 1_312_500, 2_231_250])
})

test('§ 6 Abs. 2a Satz 2 EStG: a short year takes a full fifth of a pool, the pool ends with the fifth fiscal year', () => {
  const c = testClient(w.db, { fiscalYearStart: '2025-01-01' })
  change(c)
  addFiscalYear(w.db, c.id, '2027-07-01')
  addFiscalYear(w.db, c.id, '2028-07-01')
  saveAsset(w.db, c.id, { ...machine, account: '0485', acquired: '2025-03-03', cost: 90_000, plans: { hgb: { method: { kind: 'pool' } } } })
  expect(['2025-06-01', '2026-03-01', '2026-09-01', '2027-09-01', '2028-09-01'].map((date) => due(c, date))).toEqual([18_000, 18_000, 18_000, 18_000, 18_000])
  expect(assetSchedule(w.db, c.id, yearOf(c, '2028-09-01').id)[0]).toMatchObject({ costDisposals: 90_000, bookValue: 0 })
})

test('§ 7g Abs. 5 EStG: two fiscal years that start in the same calendar year have their own share', async () => {
  const c = testClient(w.db, { fiscalYearStart: '2025-01-01', profitMethod: 'euer', legalForm: 'einzelunternehmen' })
  change(c)
  saveAsset(w.db, c.id, { ...machine, acquired: '2025-01-07', plans: { tax: { ...machine.plans.hgb!, special: { kind: 'sme', shares: { 2025: 1000, 2026: 500, 2026.1: 2000 } } } } })
  const special = (date: string) => assetSchedule(w.db, c.id, yearOf(c, date).id, 'tax')[0]!.special
  expect(['2025-06-01', '2026-03-01', '2026-09-01'].map(special)).toEqual([120_000, 60_000, 240_000])
  const id = w.db.value<number>('SELECT id FROM assets WHERE clientId = ?', [c.id])
  const { books } = await w.call('assets.asset', { clientId: c.id, id, fiscalYearId: yearOf(c, '2026-03-01').id })
  expect(books[0].years.slice(0, 4).map((y: any) => [y.name, y.from, y.to])).toEqual([['2025', '2025-01-01', '2025-12-31'], ['2026', '2026-01-01', '2026-06-30'], ['2026/27', '2026-07-01', '2027-06-30'], ['2027/28', '2027-07-01', '2028-06-30']])
})

test('§ 7g Abs. 3 EStG: the third following fiscal year ends earlier when one of them is short', async () => {
  const c = testClient(w.db, { fiscalYearStart: '2025-01-01', profitMethod: 'euer', legalForm: 'einzelunternehmen' })
  change(c)
  await w.call('assets.saveDeduction', { clientId: c.id, fiscalYearId: yearOf(c, '2025-06-01').id, name: 'Fräse', planned: 2_000_000, amount: 1_000_000, profit: 9_000_000 })
  const { list } = await w.call('assets.deductions', { clientId: c.id, fiscalYearId: yearOf(c, '2025-06-01').id })
  expect(list[0]).toMatchObject({ open: 1_000_000, from: '2026-01-01', to: '2028-06-30' }) // 1-6/2026, 2026/27, 2027/28
})

test('founded in the middle of a month: the first month counts once, also when the asset leaves in the first year', async () => {
  const c = testClient(w.db, { fiscalYearStart: '2026-04-15', fiscalYearEnd: '2026-12-31' })
  const id = saveAsset(w.db, c.id, { ...machine, acquired: '2026-04-20' })
  expect(due(c, '2026-06-01')).toBe(180_000) // 12.000 / 60 x 9
  await w.call('assets.dispose', { clientId: c.id, id, date: '2026-09-30', kind: 'scrap' })
  expect(assetSchedule(w.db, c.id, yearOf(c, '2026-06-01').id)[0]).toMatchObject({ depreciationYear: 120_000, depreciationDisposals: 120_000, bookValue: 0 })
})

test('years are numbered by the calendar year they start in, gaps are filled, the rhythm goes on at both ends', () => {
  const calendar = fiscalCalendar([{ start: '2028-07-01', end: '2029-06-30' }, { start: '2024-01-01', end: '2024-12-31' }, { start: '2026-01-01', end: '2026-06-30' }])
  const first = calendar.at('2023-02-28')
  expect(Array.from({ length: 8 }, (_, n) => calendar.shift(first, n)).map((p) => [p.year, p.name, p.from, p.to, p.months])).toEqual([
    [2023, '2023', '2023-01-01', '2023-12-31', 12], [2024, '2024', '2024-01-01', '2024-12-31', 12], [2025, '2025', '2025-01-01', '2025-12-31', 12], [2026, '2026', '2026-01-01', '2026-06-30', 6],
    [2026.1, '2026/27', '2026-07-01', '2027-06-30', 12], [2027, '2027/28', '2027-07-01', '2028-06-30', 12], [2028, '2028/29', '2028-07-01', '2029-06-30', 12], [2029, '2029/30', '2029-07-01', '2030-06-30', 12],
  ])
})

test('every method: years before a change stay, the plan still ends exactly, also when it is taken over in between', () => {
  const calendar = fiscalCalendar([{ start: '2025-01-01', end: '2025-12-31' }, { start: '2026-01-01', end: '2026-12-31' }, { start: '2027-01-01', end: '2027-04-30' }, { start: '2027-05-01', end: '2028-04-30' }])
  const methods: Method[] = [{ kind: 'linear', months: 77 }, { kind: 'declining', months: 96, rate: 2500 }, { kind: 'pool' }, { kind: 'electricCar' }, { kind: 'building', rate: 300 }, { kind: 'buildingDeclining' }]
  for (const method of methods)
    for (const acquired of ['2025-07-15', '2026-02-01', '2027-03-20', '2027-11-30']) {
      const asset: Asset = { acquired, cost: 1_234_567, books: { hgb: { method } } }
      const plan = schedule(asset, 'hgb', { calendar })
      expect(plan.total).toBe(asset.cost)
      expect(plan.years.filter((y) => y.year < 2027)).toEqual(schedule(asset, 'hgb', { calendar: regularCalendar() }).years.filter((y) => y.year < 2027))
      for (const y of plan.years) expect(sum(y.months.map((m) => m.depreciation))).toBe(y.depreciation)
      const at = plan.years.find((y) => y.year === 2027.1)!
      if (acquired < at.from) expect(schedule({ ...asset, books: { hgb: { method, takeover: { date: at.from, value: at.opening } } } }, 'hgb', { calendar }).years).toEqual(plan.years.filter((y) => y.year >= 2027.1))
    }
})

test('a share planned for the time after a shortened period is dropped with a warning and does not block the register', () => {
  const plan = { method: { kind: 'linear', months: 120 }, special: { kind: 'sme', shares: { 2025: 2000, 2029: 1000 } } } as const
  const asset: Asset = { acquired: '2025-02-01', cost: 1_000_000, books: { tax: plan } }
  expect(schedule(asset, 'tax').years.map((y) => y.special).filter(Boolean)).toEqual([200_000, 100_000])
  const short = schedule(asset, 'tax', { calendar: fiscalCalendar([{ start: '2025-01-01', end: '2025-12-31' }, { start: '2026-01-01', end: '2026-06-30' }]) })
  expect(short.years.map((y) => y.special).filter(Boolean)).toEqual([200_000])
  expect(short.warnings[0]).toContain('mit 2028/29') // the fifth after 2025, 1-6/2026, 2026/27, 2027/28
})
