import { beforeAll, expect, test } from 'bun:test'
import { componentSchedule, revaluationEffects } from '../../src/core/assets/components.ts'
import { type Asset, type BookPlan, schedule } from '../../src/core/assets/depreciation.ts'
import { rightOfUse, rightOfUseMonths } from '../../src/core/assets/leasing.ts'
import { regularCalendar } from '../../src/core/assets/years.ts'
import { sum } from '../../src/core/money.ts'
import type { Client } from '../../src/server/module.ts'
import { bookDepreciation, depreciationDue } from '../../src/server/modules/assets/service.ts'
import type { AssetInput } from '../../src/server/modules/assets/types.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const options = { calendar: regularCalendar() }
const machine = (plan: BookPlan, more: Partial<Asset> = {}): Asset => ({ acquired: '2026-01-01', cost: 100_000_000, books: { ifrs: plan }, ...more })
const linear = (years: number) => ({ kind: 'linear', months: years * 12 }) as const

test('IAS 16.43, 16.46: significant parts and the rest are written off on their own', () => {
  const { years } = componentSchedule(machine({ method: linear(10), components: [{ name: 'Steuerung', cost: 20_000_000, months: 60 }] }), 'ifrs', options)
  expect(years.map((y) => y.depreciation)).toEqual([...Array(5).fill(12_000_000), ...Array(5).fill(8_000_000)])
  expect(years.map((y) => y.closing).slice(-2)).toEqual([8_000_000, 0])
  expect(() => componentSchedule(machine({ method: linear(10), components: [{ name: 'Steuerung', cost: 100_000_001, months: 60 }] }), 'ifrs', options)).toThrow('mehr als die Anlage')
})

test('IAS 16.13, 16.70: a replaced part leaves with its book value, the new one starts its own life', () => {
  const components = [{ name: 'Ofenfutter', cost: 20_000_000, months: 60, until: '2028-12-31' }, { name: 'Ofenfutter neu', cost: 24_000_000, months: 48, from: '2029-01-01' }]
  const { years } = componentSchedule(machine({ method: linear(10), components }), 'ifrs', options)
  expect(years[2]).toMatchObject({ depreciation: 12_000_000, writeDown: 8_000_000, closing: 56_000_000 })
  expect(years[3]).toMatchObject({ additions: 24_000_000, depreciation: 14_000_000, closing: 66_000_000 })
})

test('IAS 16.31, 16.35: after a revaluation the new value is spread over the life that is left, over all parts by book value', () => {
  const event = { type: 'value', date: '2026-12-31', value: 53_900_000, free: true } as const
  const whole = schedule(machine({ method: linear(50) }, { cost: 50_000_000, events: [event] }), 'ifrs', options)
  expect(whole.years[0]).toMatchObject({ depreciation: 1_000_000, writeUp: 4_900_000, closing: 53_900_000 })
  expect(whole.years[1]!.depreciation).toBe(1_100_000)
  const parts = componentSchedule(machine({ method: linear(50), components: [{ name: 'Aufzug', cost: 20_000_000, months: 240 }] }, { cost: 50_000_000, events: [{ ...event, value: 96_800_000 }] }), 'ifrs', options)
  // End of 2026: 29,400,000 + 19,000,000 = 48,400,000, doubled
  expect(parts.years[0]).toMatchObject({ writeUp: 48_400_000, closing: 96_800_000 })
  expect(parts.years[1]!.depreciation).toBe(3_200_000)
})

test('IAS 36.117, 36.124: a reversal ends at the value without the impairment, goodwill never recovers', () => {
  const events: Asset['events'] = [{ type: 'value', date: '2027-12-31', value: 40_000_000 }, { type: 'value', date: '2029-12-31', value: 90_000_000 }]
  const { years } = schedule(machine({ method: linear(10) }, { events }), 'ifrs', options)
  expect(years.slice(1, 4).map((y) => [y.depreciation, y.writeDown, y.writeUp, y.closing])).toEqual([[10_000_000, 40_000_000, 0, 40_000_000], [5_000_000, 0, 0, 35_000_000], [5_000_000, 0, 30_000_000, 60_000_000]])
  expect(schedule(machine({ method: { kind: 'none' } }, { type: 'goodwill', events }), 'ifrs', options).years.at(-1)!.closing).toBe(40_000_000)
})

test('IAS 16.39, 16.40: gains go to equity, losses first use the surplus, gains first undo an earlier loss', () => {
  expect(revaluationEffects([[1000, 1200], [1200, 900], [900, 1050]])).toEqual([{ equity: 200, profit: 0, surplus: 200 }, { equity: -200, profit: -100, surplus: 0 }, { equity: 50, profit: 100, surplus: 50 }])
})

test('IFRS 16.26, 16.36: ten payments of 50,000 in advance at 5 % are a debt of 355,391 after the first one', () => {
  const lease = { start: '2026-07-01', months: 120, every: 12, payment: 5_000_000, special: 0 }
  expect(Math.round(rightOfUse(lease, 5).liability / 100)).toBe(355_391)
  const months = rightOfUseMonths(lease, 5)
  const year = months.filter((m) => m.month <= '2026-12')
  expect(year.length).toBe(6)
  // 355,391 x (1.05 ^ 0.5 - 1) and 405,391 x 6/120
  expect([Math.round(sum(year.map((m) => m.interest)) / 100), Math.round(sum(year.map((m) => m.depreciation)) / 100)]).toEqual([8_776, 20_270])
  expect(Math.round(months.at(-1)!.liability)).toBe(0)
})

const yearOf = (c: Client, y = 2026) => fiscalYearAt(w.db, c.id, `${y}-06-01`)!.id
const press: AssetInput = { name: 'Presse', account: '0210', acquired: '2026-01-05', cost: 100_000_000, plans: { hgb: { method: linear(10) }, ifrs: { method: linear(20), model: 'revaluation', components: [{ name: 'Werkzeuge', cost: 20_000_000, months: 60 }] } } }

test('IFRS lives in the register only: nothing of it is booked', async () => {
  const c = testClient(w.db)
  const { id } = await w.call('assets.save', { clientId: c.id, asset: press })
  await w.call('assets.revalue', { clientId: c.id, id, date: '2026-12-31', value: 100_000_000, books: ['ifrs'], note: 'Gutachten' })
  expect(depreciationDue(w.db, c.id, yearOf(c)).map((d) => [d.book, d.amount])).toEqual([['all', 10_000_000]])
  bookDepreciation(w.db, c.id, yearOf(c))
  expect(w.db.value("SELECT COUNT(*) FROM entries WHERE clientId = ? AND origin LIKE 'asset:event%'", [c.id])).toBe(0)
  const { books } = await w.call('assets.asset', { clientId: c.id, id, fiscalYearId: yearOf(c) })
  expect(books.map((b: any) => [b.book, b.value])).toEqual([['hgb', 90_000_000], ['tax', 90_000_000], ['ifrs', 100_000_000]])
})

test('a new life counts for one component when it names one (IAS 16.51)', async () => {
  const c = testClient(w.db)
  addFiscalYear(w.db, c.id, '2027-01-01')
  const { id } = await w.call('assets.save', { clientId: c.id, asset: press })
  await w.call('assets.newLife', { clientId: c.id, id, date: '2027-01-01', monthsLeft: 24, books: ['ifrs'], component: 'Werkzeuge', note: 'Mehr Schichten' })
  const { books } = await w.call('assets.asset', { clientId: c.id, id, fiscalYearId: yearOf(c, 2027) })
  expect(books.find((b: any) => b.book === 'ifrs').years.slice(0, 2).map((y: any) => y.plan)).toEqual([8_000_000, 12_000_000]) // 4 + 4 million, then 4 + 16/2
})

test('the reconciliation shows every asset and lease under HGB, tax law and IFRS', async () => {
  const c = testClient(w.db)
  const { id } = await w.call('assets.save', { clientId: c.id, asset: { ...press, plans: { ...press.plans, tax: { method: linear(10), special: { kind: 'sme', shares: { 2026: 4000 } } } } } })
  await w.call('assets.revalue', { clientId: c.id, id, date: '2026-12-31', value: 100_000_000, books: ['ifrs'], note: 'Gutachten' })
  const lease = { name: 'Halle', lessor: 'Vermieter GmbH', start: '2026-01-01', months: 120, every: 12, payment: 5_000_000, account: '4210', rate: 5, terms: { object: 'building' } }
  await w.call('assets.saveLease', { clientId: c.id, lease })
  await w.call('assets.saveLease', { clientId: c.id, lease: { ...lease, name: 'Drucker', terms: { ifrsExempt: true } } })
  const report = await w.call('assets.report', { clientId: c.id, name: 'ifrs', fiscalYearId: yearOf(c), book: 'hgb' })
  const row = (name: string) => report.rows.find((r: any) => String(r.cells[1] ?? r.cells[0]).startsWith(name)).cells.slice(2)
  // HGB, tax, IFRS, IFRS less HGB, IFRS less tax, expense HGB, expense IFRS, in equity
  expect(row('Presse')).toEqual([90_000_000, 50_000_000, 100_000_000, 10_000_000, 50_000_000, 10_000_000, 8_000_000, 8_000_000])
  const right = row('Nutzungsrecht Halle')
  expect(right.slice(0, 3).map((v: number) => Math.round(v / 100))).toEqual([0, 0, 364_852]) // 405,391 x 9/10
  expect(Math.round(row('Leasingverbindlichkeit Halle')[2] / 100)).toBe(-373_161) // 355,391 x 1.05
  expect(right.slice(5, 7).map((v: number) => Math.round(v / 100))).toEqual([50_000, 58_309]) // rent; 40,539 + 17,770 interest
  expect(report.rows.some((r: any) => String(r.cells[1]).includes('Drucker'))).toBe(false)
})
