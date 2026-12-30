import { describe, expect, test } from 'bun:test'
import { countDays, type DayCount, monthBasis } from '../../src/core/payroll/abroadDays.ts'
import { splitPay } from '../../src/core/payroll/abroad.ts'
import type { AbroadMonth } from '../../src/core/payroll/abroadDays.ts'
import { type Abroad, newAbroad, newStay, type Stay } from '../../src/core/payroll/abroadKinds.ts'
import type { PayLine } from '../../src/core/payroll/slip.ts'

const count = (total: number, abroad: number, home = total - abroad): DayCount => ({ total, treaty: abroad, decree: 0, home })
const facts = (regular: DayCount, once = regular, more: Partial<AbroadMonth> = {}): AbroadMonth => ({ regular, once, lastYear: count(0, 0), left: regular, basis: 'month', kind: 'treaty', direct: [], countries: ['ES'], ...more })
const line = (nr: string, amount: number, tax: 'laufend' | 'sonstig' = 'laufend') => ({ nr, amount, tax, kind: 'earning' }) as PayLine
const month = (m: AbroadMonth, regular: number, once = 0, lines: PayLine[] = [line('1000', regular), line('2000', once, 'sonstig')], calendar = 30) => {
  const r = splitPay(m, lines, { regular, once, late: 0, calendar })
  return { taxable: [r.regular, r.once], exempt: [r.pay?.treaty.regular ?? 0, r.pay?.treaty.once ?? 0], days: r.days }
}

describe('Aufteilung nach Arbeitstagen, BMF 08.10.2024, BStBl I S. 1308', () => {
  test('Rn. 21: Prognose für das Jahr', () => {
    expect(month(facts(count(224, 60)), 5_000_00)).toEqual({ taxable: [3_660_71, 0], exempt: [1_339_29, 0], days: 21 })
    expect(month(facts(count(224, 60)), 5_000_00, 10_000_00)).toEqual({ taxable: [3_660_71, 7_321_43], exempt: [1_339_29, 2_678_57], days: 21 })
    expect(month(facts(count(214, 80)), 5_000_00)).toMatchObject({ taxable: [3_130_84, 0], exempt: [1_869_16, 0] })
  })
  test('Rn. 21: Überprüfung am Ende des Jahres', () => {
    expect(month(facts(count(219, 80)), 5_000_00, 10_000_00)).toEqual({ taxable: [3_173_52, 6_347_03], exempt: [1_826_48, 3_652_97], days: 19 })
    expect(month(facts(count(219, 80)), 5_000_00, 8_000_00)).toMatchObject({ taxable: [3_173_52, 5_077_63] })
  })
  test('Rn. 23: Tage des einzelnen Monats', () => {
    // January: only in Germany, monthly table. April: ten days abroad, ten of leave, no tax. October: four of five days abroad.
    expect(month(facts(count(20, 0)), 5_000_00)).toEqual({ taxable: [5_000_00, 0], exempt: [0, 0], days: null })
    expect(month(facts(count(10, 10)), 5_000_00)).toEqual({ taxable: [0, 0], exempt: [5_000_00, 0], days: 0 })
    expect(month(facts(count(5, 4)), 5_000_00)).toEqual({ taxable: [1_000_00, 0], exempt: [4_000_00, 0], days: 6 })
    // July: the holiday bonus is split by the year, so the daily table applies to the whole month.
    expect(month(facts(count(20, 0), count(175, 50)), 5_000_00, 2_000_00)).toEqual({ taxable: [5_000_00, 1_428_57], exempt: [0, 571_43], days: 30 })
  })
  test('Rn. 23: Überprüfung am Ende der Beschäftigung', () => {
    expect(month(facts(count(156, 54)), 5_000_00, 2_000_00)).toEqual({ taxable: [3_269_23, 1_307_69], exempt: [1_730_77, 692_31], days: 19 })
  })
  test('H 39b.5 LStH: ein Tag mit Arbeit in beiden Staaten zählt je zur Hälfte, als Steuertag ganz', () => {
    expect(month(facts({ total: 20, treaty: 12.5, decree: 0, home: 8 }), 10_000_00)).toEqual({ taxable: [3_750_00, 0], exempt: [6_250_00, 0], days: 12 })
  })
})

describe('Direkt zuordenbarer Lohn, BMF 12.12.2023, BStBl I S. 2179', () => {
  test('Rn. 235: Auslandszulage ist ganz steuerfrei, der Rest nach Tagen', () => {
    // The letter rounds the pay of a day first and gets 50,910 €.
    expect(month(facts(count(220, 140)), 110_000_00, 0, [line('1000', 80_000_00), line('1650', 30_000_00)])).toMatchObject({ exempt: [80_909_09, 0], taxable: [29_090_91, 0] })
  })
  test('Rn. 234: 145 von 240 Tagen', () => expect(month(facts(count(240, 145)), 120_000_00)).toMatchObject({ exempt: [72_500_00, 0] }))
  test('Rn. 241: Bonus für das Vorjahr nach dessen Tagen', () => {
    const m = facts(count(220, 150), count(220, 150), { lastYear: count(250, 230), direct: [{ nr: '2030', to: 'lastYear' }] })
    expect(month(m, 60_000_00, 10_000_00, [line('1000', 60_000_00), line('2030', 10_000_00, 'sonstig')]).exempt).toEqual([40_909_09, 9_200_00])
  })
  test('Prämie nur für Arbeit im Inland bleibt steuerpflichtig, Nachzahlung für das Vorjahr auch', () => {
    const m = facts(count(20, 10), count(200, 100), { direct: [{ nr: '2030', to: 'home' }] })
    expect(month(m, 5_000_00, 1_000_00, [line('1000', 5_000_00), line('2030', 1_000_00, 'sonstig')]).taxable).toEqual([2_500_00, 1_000_00])
    const r = splitPay(m, [line('1000', 5_000_00)], { regular: 5_000_00, once: 300_00, late: 300_00, calendar: 30 })
    expect([r.regular, r.once]).toEqual([2_500_00, 300_00])
  })
  test('Zulage ohne Freistellung im Monat bleibt steuerpflichtig', () => {
    expect(month(facts(count(20, 0), count(200, 100), { kind: null }), 5_500_00, 0, [line('1000', 5_000_00), line('1650', 500_00)])).toEqual({ taxable: [5_500_00, 0], exempt: [0, 0], days: null })
  })
})

const received: Stay['certificate'] = { received: true, office: null, issued: null, from: null, until: null }
const stay = (start: string, end: string, more: Partial<Stay> = {}): Stay => ({ ...newStay(start, end), country: 'ES', tax: 'treaty', certificate: received, ...more })
const person = (abroad: Abroad, more = {}) => ({
  abroad, place: 'HH' as const, absences: [] as { id: number; kind: 'vacation' | 'sick'; start: string; end: string }[],
  record: () => ({ start: '2025-01-01', end: null as string | null, week: [8, 8, 8, 8, 8, 0, 0], vacationDays: 30 }), ...more,
})

describe('Arbeitstage zählen', () => {
  test('Wochenenden, Feiertage und Fehlzeiten zählen nicht (BMF 12.12.2023, Rn. 230)', () => {
    // March 2026: 22 weekdays, stay from the 9th to the 20th, two days of leave in it.
    const f = person(newAbroad([stay('2026-03-09', '2026-03-20')]), { absences: [{ id: 1, kind: 'vacation', start: '2026-03-12', end: '2026-03-13' }] })
    expect(countDays(f, ['2026-03'])).toEqual({ total: 20, treaty: 8, decree: 0, home: 12 })
    // April has Good Friday and Easter Monday.
    expect(countDays(f, ['2026-04'])).toMatchObject({ total: 20, treaty: 0 })
  })
  test('ohne Bescheinigung ist kein Tag steuerfrei, sonst nur in ihrem Zeitraum (H 39.5 LStH)', () => {
    const open = person(newAbroad([stay('2026-03-09', '2026-03-20', { certificate: { ...received, received: false } })]))
    expect(countDays(open, ['2026-03'])).toMatchObject({ treaty: 0, home: 22 })
    expect(monthBasis(open, '2026-03', '2026-03')).toBeNull()
    const late = person(newAbroad([stay('2026-03-09', '2026-03-20', { certificate: { ...received, from: '2026-03-16' } })]))
    expect(countDays(late, ['2026-03'])).toMatchObject({ treaty: 5, home: 17 })
  })
  test('eingetragene Tage gehen vor, gemischte zählen halb', () => {
    const f = person({ ...newAbroad([stay('2026-03-02', '2026-03-31')]), days: [{ month: '2026-03', abroad: 12, home: 7, both: 1 }] })
    expect(countDays(f, ['2026-03'])).toEqual({ total: 20, treaty: 12.5, decree: 0, home: 8 })
  })
  test('Rn. 5: die Prognose zieht den Jahresurlaub und schon bekannte Krankheit ab', () => {
    const f = person({ ...newAbroad([stay('2026-02-02', '2026-03-31')]), method: 'year' }, { absences: [{ id: 1, kind: 'sick', start: '2026-10-05', end: '2026-10-16' }, { id: 2, kind: 'vacation', start: '2026-07-06', end: '2026-07-17' }] })
    const possible = countDays(person(newAbroad()), Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)).total
    expect(possible).toBe(254)
    expect(monthBasis(f, '2026-02', '2026-02')!.regular).toMatchObject({ total: possible - 30, treaty: 42 })
    expect(monthBasis(f, '2026-10', '2026-10')!.regular).toMatchObject({ total: possible - 40, treaty: 42 })
    // At the end of the year the days that were really worked count (Rn. 17): ten days of leave were taken.
    expect(monthBasis(f, '2026-02', '2026-12')).toMatchObject({ basis: 'final', regular: { total: possible - 20, treaty: 42 } })
  })
  test('Rn. 240: mit einer neuen Stelle beginnt ein neuer Zeitraum', () => {
    const f = person({ ...newAbroad([stay('2026-02-02', '2026-03-31')]), periods: ['2026-04'] })
    expect(monthBasis(f, '2026-03', '2026-12')!.regular).toMatchObject({ total: 63, treaty: 42 })
    expect(monthBasis(f, '2026-05', '2026-12')!.regular).toMatchObject({ treaty: 0 })
    expect(monthBasis(f, '2026-05', '2026-12')!.once).toMatchObject({ total: 254, treaty: 42 })
  })
})
