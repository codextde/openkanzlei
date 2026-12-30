/** Bikes (UStAE 15.24) and meals (UStAE 1.8 Abs. 9 to 12) for employees: wage tax value and VAT. */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { Canteen } from '../../src/core/payroll/kinds.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))

describe('bike', () => {
  const bike = (listPrice: number, extra: boolean, chart?: 'skr04') => person(w.db, { record: { bike: { listPrice, extra } }, chart }).lock('2026-07')
  test('instead of pay: 1 % of a quarter for wage tax, 1 % of the whole price for VAT', () => {
    // 3,999: a quarter is 999.75, rounded down 900; whole 3,900. 19/119 of 39.00 = 6.23.
    for (const chart of [undefined, 'skr04'] as const) {
      const { benefit, line, on } = bike(3_999_00, false, chart)
      expect(benefit).toBe(9_00)
      expect(line('3011')).toMatchObject({ amount: 9_00, tax: 'laufend' })
      expect(on).toMatchObject({ other: 32_77, vat19: 6_23, cost: -9_00, car: 0 })
    }
  })
  test('on top of the pay: free of tax (§ 3 Nr. 37 EStG), but not of VAT (Abs. 3 Satz 1)', () => {
    const { slip, line, on } = bike(3_999_00, true)
    expect(line('3010')).toMatchObject({ tax: 'frei', sv: 'frei' })
    expect(slip.taxable.regular).toBe(4_000_00)
    expect(slip.payout).toBe(person(w.db).lock('2026-07').slip.payout)
    expect(on).toMatchObject({ other: 32_77, vat19: 6_23 })
  })
  test('below 500 there is no supply for VAT (Abs. 3 Satz 5)', () => {
    expect(bike(499_00, false).on).toMatchObject({ other: 0, vat19: 0 })
    expect(bike(500_00, false).on.vat19).toBe(80)
  })
})

describe('meals', () => {
  const canteen = (own: Partial<Canteen>): Canteen => ({ mode: 'own', price: 0, cost: 0, withheld: true, drinks: true, ...own })
  const eat = (own: Partial<Canteen>, year: 2025 | 2026, quantity = 1) => person(w.db, { settings: { canteen: canteen(own) }, year }).lock(`${year}-07`, [{ nr: '3040', quantity }])
  test('own canteen, examples 1 and 2 of Abs. 11 (values of 2025)', () => {
    // 4.40 is the official value. Paid 1.00: base 4.40, VAT 0.70. Paid 4.50: base 4.50, VAT 0.72.
    const cheap = eat({ price: 1_00 }, 2025)
    expect(cheap.line('3040')).toMatchObject({ quantity: 1, amount: 3_40, tax: 'pauschal25' })
    expect(cheap.line('8150')!.amount).toBe(1_00)
    expect(cheap.on).toMatchObject({ claims: 0, vat7: 0 })
    expect(cheap.on.other + cheap.on.vat19).toBe(4_40)
    const paid = eat({ price: 4_50 }, 2025)
    expect(paid.line('3040')?.amount ?? 0).toBe(0)
    expect(paid.on).toMatchObject({ other: 3_78, vat19: 72 })
  })
  test('paid at the till: the payroll adds only what is missing up to the official value', () => {
    const { line, on } = eat({ price: 1_00, withheld: false }, 2025)
    expect(line('8150')).toBeUndefined()
    expect(on.other + on.vat19).toBe(3_40)
  })
  test('meals bought from a restaurant, example 1 of Abs. 12: 5.00 each, 2.00 kept back, base 4.20', () => {
    const { line, on } = eat({ mode: 'bought', cost: 5_00, price: 2_00 }, 2025, 100)
    expect(line('3040')!.amount).toBe(240_00)
    expect(line('8150')!.amount).toBe(200_00)
    expect(on).toMatchObject({ claims: 0, other: 420_17, vat19: 79_83 })
  })
  test('from 2026 food at 7 %, drinks at 19 % with 30 % of the price (§ 12 Abs. 2 Nr. 15 UStG, UStAE 10.1 Abs. 12)', () => {
    // 4.57: food 3.20 with 0.21, drinks 1.37 with 0.22.
    for (const chart of ['skr03', 'skr04'] as const) {
      const { on } = person(w.db, { settings: { canteen: canteen({}) }, chart }).lock('2026-07', [{ nr: '3040', quantity: 1 }])
      expect(on).toMatchObject({ food: 2_99, vat7: 21, other: 1_15, vat19: 22 })
    }
    // Without drinks everything at 7 %: 100 × 4.57, 7/107 = 29.90.
    expect(eat({ drinks: false }, 2026, 100).on).toMatchObject({ other: 0, vat19: 0, food: 427_10, vat7: 29_90 })
  })
  test('free board: official value with VAT (Abs. 9)', () => {
    // 345.00 in 2026: food 241.50 with 15.80, drinks 103.50 with 16.53.
    const { benefit, on } = person(w.db).lock('2026-07', [{ nr: '3030', amount: 345_00 }])
    expect(benefit).toBe(345_00)
    expect(on).toMatchObject({ vat7: 15_80, vat19: 16_53, free: 0, cost: -345_00 })
  })
  test('caterer who sells in his own name: no supply of the employer; the money kept back is owed to him', () => {
    const { on } = eat({ mode: 'caterer', price: 2_00 }, 2026, 10)
    expect(on).toMatchObject({ vat7: 0, vat19: 0, claims: 20_00, free: 25_70 })
  })
  test('subsidy for meals bought by the employee: no VAT (Abs. 12, example 2)', () => {
    expect(person(w.db).lock('2026-07', [{ nr: '3042', amount: 50_00 }]).on).toMatchObject({ vat7: 0, vat19: 0, free: 50_00 })
  })
  test('without a word about the canteen the slip asks for it', () => {
    expect(person(w.db).lock('2026-07', [{ nr: '3040', quantity: 1 }]).slip.warnings.join(' ')).toContain('Kantine')
  })
})

describe('entering days, trips and meals', () => {
  test('counts are whole numbers without an amount, at most 31 days a month', async () => {
    const { client, employeeId } = person(w.db, { record: { car: { listPrice: 30_000_00, km: 10, commute: 'trips' } } })
    const cell = (nr: string, value: number) => w.call('payroll.setCell', { clientId: client.id, month: '2026-07', employeeId, nr, value })
    await cell('3003', 14)
    expect(cell('3003', 32)).rejects.toThrow('31')
    expect(cell('3003', 1.5)).rejects.toThrow('ganze Zahl')
    expect(w.call('payroll.saveMovement', { clientId: client.id, month: '2026-07', row: { employeeId, nr: '3040', amount: 50_00 } })).rejects.toThrow('Anzahl')
    expect(cell('3011', 5)).rejects.toThrow('berechnet das Programm')
    // The column stands ready every month for people who drive.
    const grid = await w.call<any>('payroll.grid', { clientId: client.id, month: '2026-11' })
    expect(grid.used).toContain('3003')
  })
  test('own name and account of a calculated wage type reach slip and ledger', async () => {
    const { client, lock } = person(w.db, { record: { car: { listPrice: 30_000_00 } } })
    const types = await w.call<any[]>('payroll.wageTypes', { clientId: client.id })
    const { own: _, standard: __, hidden: ___, calculated: ____, counted: _____, ...car } = types.find((t) => t.nr === '3000')
    await w.call('payroll.saveWageType', { clientId: client.id, ...car, name: 'Dienstwagen', account: '4145' })
    const { line, on } = lock('2026-07')
    expect(line('3000')).toMatchObject({ name: 'Dienstwagen', amount: 300_00, accounts: { skr03: '4145' } })
    expect(on.cost).toBe(0)
  })
})
