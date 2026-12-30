/**
 * Company car: wage tax value and VAT base are two different figures.
 * UStAE 15.23 Abs. 10 and 11: VAT comes out of the flat value from the full list price. The section knows no deduction for
 * a co-payment of the employee and no cut for electric cars; both lower the value for wage tax only (R 8.1 Abs. 9 Nr. 4 LStR).
 * List price and distances are those of its example 1: 1 % of 30,000 = 300 and 0.03 % × 10 km = 90 a month, 19/119 of 390 = 62.27.
 */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { Car } from '../../src/core/payroll/record.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))

const kim = (car: Partial<Car>, chart: 'skr03' | 'skr04' = 'skr03') => person(w.db, { chart, record: { car: { listPrice: 30_000_00, ...car } } })
/** July 2026: benefit in the slip, base with VAT, VAT, cost of the benefit. */
function july(car: Partial<Car>, chart?: 'skr04') {
  const { benefit, on } = kim(car, chart).lock('2026-07')
  return { benefit, base: on.car + on.vat19, vat: on.vat19, cost: 0 - on.cost }
}

describe('company car: wage tax value and VAT', () => {
  test.each([
    ['1 %', {}, 300_00, 300_00, 47_90],
    ['1 % and 0.03 % commute', { km: 10 }, 390_00, 390_00, 62_27],
    ['driver\'s log', { method: 'logbook', logbook: 250_00 }, 250_00, 250_00, 39_92],
    // 1 % of 7,500 and 0.03 % of it for 10 km; VAT from the whole list price.
    ['electric car, a quarter', { km: 10, share: 0.25 }, 97_50, 390_00, 62_27],
  ] as [string, Partial<Car>, number, number, number][])('%s', (_, car, benefit, base, vat) => {
    expect(july(car)).toEqual({ benefit, base, vat, cost: benefit })
    // 100 a month from the employee; the benefit does not fall below zero.
    const left = Math.max(0, benefit - 100_00)
    expect(july({ ...car, copay: 100_00 })).toEqual({ benefit: left, base, vat, cost: left })
  })
  test('commute taxed at 15 %: the co-payment leaves the VAT alone as well', () => {
    // Entfernungspauschale 2026: 0.38 for every km, 10 km × 15 days = 57.00 of the 90.00.
    expect(july({ km: 10, flat15: true, copay: 100_00 })).toMatchObject({ benefit: 290_00, base: 390_00, vat: 62_27 })
  })
  test('the same in SKR04', () => {
    expect(july({ km: 10, copay: 100_00 }, 'skr04')).toEqual({ benefit: 290_00, base: 390_00, vat: 62_27, cost: 290_00 })
  })
})

describe('co-payment of 100: who gets the money how', () => {
  const pay = (car: Partial<Car>, chart?: 'skr04') => kim({ km: 10, copay: 100_00, ...car }, chart).lock('2026-07')
  test('kept back from the pay unless something else is agreed', () => {
    const own = pay({ copayWithheld: false })
    for (const chart of ['skr03', 'skr04'] as const) {
      const kept = pay({}, chart === 'skr04' ? chart : undefined)
      expect(kept.slip.net).toBe(own.slip.net)
      expect(kept.slip.payout).toBe(own.slip.payout - 100_00)
      expect(kept.line('8141')).toMatchObject({ kind: 'deduction', amount: 100_00 })
      expect(kept.line('3007')).toMatchObject({ amount: -100_00, text: 'wird vom Lohn einbehalten' })
      // The money covers what the benefit costs less; nothing is left open.
      expect(kept.on).toMatchObject({ free: 0, people: 0, vat19: 62_27 })
    }
  })
  test('paid by the employee: a claim until the money comes', () => {
    const own = pay({ copayWithheld: false })
    expect(own.line('8141')).toBeUndefined()
    expect(own.line('3007')).toMatchObject({ amount: -100_00, text: 'zahlt der Mitarbeiter selbst' })
    expect(own.on).toMatchObject({ free: 0, people: -100_00, vat19: 62_27 })
  })
  test('more than the benefit: the whole amount is due, the benefit stops at zero (BMF 3.3.2022 Rn. 56)', () => {
    const { benefit, line, on } = pay({ km: 0, copay: 325_00 })
    expect(benefit).toBe(0)
    expect(line('3007')!.amount).toBe(-300_00)
    expect(line('8141')!.amount).toBe(325_00)
    expect(on).toMatchObject({ free: 25_00, vat19: 47_90 })
  })
})

describe('commute by single trips: 0.002 % for each day (BMF 3.3.2022 Rn. 13)', () => {
  const trips = (days: number) => [{ nr: '3003', quantity: days }]
  test('only the days actually driven count, for VAT from the full list price', () => {
    // 14 days: 0.028 % of 30,000 × 10 km = 84.00; electric: a quarter of it, 21.00. VAT 19/119 of 384.00.
    const petrol = kim({ km: 10, commute: 'trips' }).lock('2026-07', trips(14))
    expect(petrol.benefit).toBe(384_00)
    expect(petrol.line('3003')).toMatchObject({ quantity: 14, amount: 84_00 })
    expect(petrol.on).toMatchObject({ vat19: 61_31, cost: -384_00 })
    const electric = kim({ km: 10, commute: 'trips', share: 0.25 }).lock('2026-07', trips(14))
    expect(electric.benefit).toBe(75_00 + 21_00)
    expect(electric.on.vat19).toBe(61_31)
  })
  test('example 1 of the letter: 6 × 14, 5 × 19, then one of four days in December', () => {
    const { lock } = kim({ km: 10, commute: 'trips' })
    const commute = Array.from({ length: 12 }, (_, n) => lock(`2026-${String(n + 1).padStart(2, '0')}`, trips(n < 6 ? 14 : n < 11 ? 19 : 4)).line('3003')!)
    // 0.028 %, 0.038 % and 0.002 % of 300,000.
    expect(commute.map((l) => l.amount)).toEqual([...Array(6).fill(84_00), ...Array(5).fill(114_00), 6_00])
    expect(commute.at(-1)!.quantity).toBe(1)
    expect(commute.at(-1)!.how.join(' ')).toContain('180')
  })
  test('15 % flat tax goes by the same days, not by 15 (Rn. 13 d)', () => {
    // 0.38 × 10 km × 14 days = 53.20 of the 84.00.
    const { line, on } = kim({ km: 10, commute: 'trips', flat15: true }).lock('2026-07', trips(14))
    expect(line('3004')!.amount).toBe(53_20)
    expect(line('3003')!.amount).toBe(30_80)
    expect(on.vat19).toBe(61_31)
  })
  test('nothing entered is said on the slip', () => {
    const { benefit, slip } = kim({ km: 10, commute: 'trips' }).lock('2026-07')
    expect(benefit).toBe(300_00)
    expect(slip.warnings.join(' ')).toContain('3003')
  })
})

describe('driver\'s log: VAT from the net costs (UStAE 15.23 Abs. 11 Satz 2 Nr. 2)', () => {
  test('example 2: 35 % of 9,000 a year = 262.50 a month, plus 19 %', () => {
    // 200.00 of it with and 62.50 without input VAT. For wage tax the costs count with VAT: 238.00 + 62.50.
    const { benefit, on } = kim({ method: 'logbook', logbook: 300_50, privateNet: 200_00, privateNoVat: 62_50 }).lock('2026-07')
    expect(benefit).toBe(300_50)
    expect(on).toMatchObject({ car: 262_50, vat19: 49_88, cost: -300_50 })
  })
  test('electric car: the lower value for wage tax does not touch the VAT', () => {
    const { benefit, on } = kim({ method: 'logbook', share: 0.25, logbook: 120_00, privateNet: 200_00, privateNoVat: 62_50 }).lock('2026-07')
    expect(benefit).toBe(120_00)
    expect(on).toMatchObject({ car: 262_50, vat19: 49_88, cost: -120_00 })
  })
})

describe('trips to the family home', () => {
  test('UStAE 15.23 Abs. 11 Nr. 1, example 1: every trip counts for VAT, for wage tax only those beyond one a week', () => {
    // 20 trips of 150 km a year, here in one month: 0.002 % × 30,000 × 150 × 20 = 1,800. Four of them are the weekly ones.
    const { benefit, line, on } = kim({ km: 10, homeKm: 150 }).lock('2026-07', [{ nr: '3006', quantity: 16 }, { nr: '3008', quantity: 4 }])
    expect(line('3006')).toMatchObject({ quantity: 16, amount: 1_440_00 })
    expect(line('3008')).toMatchObject({ quantity: 4, amount: 0 })
    expect(benefit).toBe(390_00 + 1_440_00)
    expect(on.car + on.vat19).toBe(2_190_00)
    // 19/119 of it is 349.66; the tax of the four lines is rounded one by one.
    expect(Math.abs(on.vat19 - 349_66)).toBeLessThanOrEqual(1)
  })
  test.each([
    // Example 1 of the section: 3,600 + 1,080 + 1,800.
    ['UStAE 15.23', { km: 10, homeKm: 150 }, 20, 390_00 * 12, 6_480_00, 1_034_62],
    // Leaflet of a tax firm (December 2025): list price 40,000, 15 km, 46 trips of 200 km, co-payment 100 a month.
    ['leaflet', { listPrice: 40_000_00, km: 15, homeKm: 200, copay: 100_00 }, 46, 5_760_00, 14_320_00, 2_286_39],
  ] as [string, Partial<Car>, number, number, number, number][])('a whole year, one trip a week: %s', (_, car, trips, wage, base, vat) => {
    const { lock } = kim(car)
    const year = Array.from({ length: 12 }, (_, m) => lock(`2026-${String(m + 1).padStart(2, '0')}`, [{ nr: '3008', quantity: Math.floor((trips * (m + 1)) / 12) - Math.floor((trips * m) / 12) }]))
    expect(year.reduce((n, l) => n + l.benefit, 0)).toBe(wage)
    const { on } = year.at(-1)!
    expect(on.car + on.vat19).toBe(base)
    // Three lines a month, each rounded to the cent.
    expect(Math.abs(on.vat19 - vat)).toBeLessThanOrEqual(18)
  })
  test('without the distance the slip says what is missing', () => {
    expect(kim({}).lock('2026-07', [{ nr: '3006', quantity: 1 }]).slip.warnings.join(' ')).toContain('Entfernung')
  })
})
