/** Collective pay tables: step and version changes, pay by hours, annual payment, levies of the pension funds. */
import { describe, expect, test } from 'bun:test'
import { readGrid } from '../../src/core/payroll/tariffPaste.ts'
import { type EmployeeRecord, zRecord } from '../../src/core/payroll/record.ts'
import { allowancesOn, newPlace, nextStep, payOn, regroup, stepBreaks, type Tariff, withPay } from '../../src/core/payroll/tariff.ts'
import { agreement, fundRates, shippedTariffs, yearlyPercent } from '../../src/core/payroll/tariffData.ts'
import { splitLevies } from '../../src/core/payroll/tariffFund.ts'
import { missingMonths, yearlyBase, yearlyAmount } from '../../src/core/payroll/tariffYearly.ts'

const table = (id: string): Tariff => shippedTariffs.find((t) => t.id === id)!
const full39 = [7.8, 7.8, 7.8, 7.8, 7.8, 0, 0]
const record = (own: Partial<EmployeeRecord>): EmployeeRecord => zRecord.parse({ firstName: 'Kim', lastName: 'Muster', start: '2025-01-01', week: full39, ...own }) as EmployeeRecord
const place = (own: Partial<NonNullable<EmployeeRecord['tariff']>>) => ({ ...newPlace('tvoed-vka', 'E9b', 3, '2025-01-01'), ...own })
const pay = (r: EmployeeRecord, date: string, state = 'BW') => payOn(table(r.tariff!.table), r, date, state)?.salary

describe('published tables', () => {
  test('TVöD VKA and Bund, BMI table from 1 April 2025 and Lesefassung 2027', () => {
    expect(pay(record({ tariff: place({}) }), '2025-01-01')).toBe(3_969_97)
    const bund = record({ tariff: place({ table: 'tvoed-bund', group: 'E15', step: 6 }) })
    expect([pay(bund, '2025-03-31'), pay(bund, '2025-04-01'), pay(bund, '2026-04-30'), pay(bund, '2026-05-01')]).toEqual([7_748_20, 7_980_65, 7_980_65, 8_204_11])
    // Group 1, step 2 differs by ten euros between the two tables since May 2026.
    expect(table('tvoed-bund').versions.at(-1)!.amounts.E1![1]).toBe(2_543_55)
    expect(table('tvoed-vka').versions.at(-1)!.amounts.E1![1]).toBe(2_534_55)
  })
  test('VBL limits 2025 and 2026 are multiples of table values (Rechengrößen West)', () => {
    const e15 = (id: string, step: number, date: string) => pay(record({ tariff: place({ table: id, group: 'E15', step }) }), date)!
    expect(Math.round(e15('tvoed-bund', 5, '2025-04-01') * 1.181)).toBe(8_973_96)
    expect(Math.round(e15('tvoed-bund', 5, '2026-05-01') * 1.181)).toBe(9_225_23)
    expect(Math.round(e15('tvoed-vka', 6, '2026-05-01') * 1.133)).toBe(9_295_26)
  })
  test('every table rises with step, group and version', () => {
    for (const t of shippedTariffs) {
      for (const [n, v] of t.versions.entries()) {
        for (const g of t.groups) {
          const row = v.amounts[g]!.filter((a) => a !== null)
          expect(row.length).toBeGreaterThanOrEqual(t.training || t.up === 'first' ? 2 : 5)
          // Group 1 of the TV-L: in 2027 only step 2 was raised, above step 3.
          if (!(t.id === 'tvl' && g === 'E1' && v.from >= '2027')) expect([...row].sort((a, b) => a - b)).toEqual(row)
          const before = t.versions[n - 1]?.amounts[g]
          v.amounts[g]!.forEach((a, i) => before?.[i] && expect(a!).toBeGreaterThanOrEqual(before[i]!))
        }
      }
    }
  })
})

describe('pay by hours', () => {
  test('part-time by the weekly hours, rounded to the cent (§ 24 Abs. 2 and 4 TVöD)', () => {
    // 3,969.97 × 19.5 / 39 = 1,984.985
    expect(pay(record({ week: [3.9, 3.9, 3.9, 3.9, 3.9, 0, 0], tariff: place({}) }), '2025-01-01')).toBe(1_984_99)
  })
  test('hours of the TV-L depend on the state (Anhang zu § 6), typed hours win', () => {
    const half = record({ week: [4, 4, 4, 4, 4, 0, 0], tariff: place({ table: 'tvl', group: 'E9b', step: 3 }) })
    // From April 2026: 4,035.08 for a full-time job; 20 of 39.5 hours in BW, of 40 in Saxony, of 39.83 in NRW.
    const whole = table('tvl').versions.find((v) => v.from === '2026-04-01')!.amounts.E9b![2]!
    expect(pay(half, '2026-04-01', 'BW')).toBe(Math.round((whole * 20) / 39.5))
    expect(pay(half, '2026-04-01', 'SN')).toBe(Math.round(whole / 2))
    expect(pay({ ...half, tariff: { ...half.tariff!, hours: 38.5 } }, '2026-04-01', 'BW')).toBe(Math.round((whole * 20) / 38.5))
    // Hessen has an agreement of its own, Berlin is not published officially: the hours have to be typed.
    expect(pay(half, '2026-04-01', 'HE')).toBeUndefined()
  })
  test('allowances of the nursing table with their own dates, 35 € instead of 25 € in Baden-Württemberg (§ 52 Abs. 4, 5 BT-B)', () => {
    const nurse = record({ tariff: place({ table: 'tvoed-vka-p', group: 'P8', step: 3 }) })
    const on = (date: string, state: string) => allowancesOn(table('tvoed-vka-p'), nurse, date, state).map((a) => a.amount)
    expect(on('2025-03-01', 'NW')).toEqual([133_80, 25_00])
    expect(on('2025-04-01', 'NW')).toEqual([137_96, 25_00])
    expect(on('2026-05-01', 'BW')).toEqual([141_82, 35_00])
  })
})

describe('steps', () => {
  test('after 1, 2, 3, 4 and 5 years, paid from the first of the month (§ 16 Abs. 3, § 17 Abs. 1 TVöD)', () => {
    const next = (own: Partial<NonNullable<EmployeeRecord['tariff']>>) => nextStep(table(own.table ?? 'tvoed-vka'), place(own))
    expect(next({ step: 1, since: '2025-02-15' })).toMatchObject({ from: '2026-02-01', place: { step: 2, since: '2026-02-15' } })
    expect(next({ step: 3, since: '2025-02-15' })).toMatchObject({ from: '2028-02-01', place: { step: 4 } })
    expect(next({ step: 5, since: '2022-07-01' })).toMatchObject({ from: '2027-07-01', place: { step: 6 } })
    expect(next({ step: 6 })).toBeNull()
    // Group 1: four years in every step. P 7 and P 8: three years in step 2.
    expect(next({ group: 'E1', step: 2, since: '2025-01-01' })?.from).toBe('2029-01-01')
    expect(next({ table: 'tvoed-vka-p', group: 'P7', step: 2, since: '2025-01-01' })?.from).toBe('2028-01-01')
    expect(next({ table: 'tvoed-vka-p', group: 'P9', step: 2, since: '2025-01-01' })?.from).toBe('2027-01-01')
  })
  test('brought forward, put off or stopped (§ 17 Abs. 2 TVöD)', () => {
    expect(nextStep(table('tvoed-vka'), place({ next: '2026-06-10' }))?.from).toBe('2026-06-01')
    expect(nextStep(table('tvoed-vka'), place({ stopped: true }))).toBeNull()
  })
  test('a higher group: same step, at least 2, time starts again in the TVöD (§ 17 Abs. 4 VKA)', () => {
    const t = table('tvoed-vka')
    expect(regroup(t, place({ step: 3, since: '2024-03-01' }), 'E10', '2026-06-01')).toMatchObject({ group: 'E10', step: 3, since: '2026-06-01', guarantee: 0 })
    expect(regroup(t, place({ step: 1 }), 'E10', '2026-06-01').step).toBe(2)
    // Lower group: same step, the time goes on.
    expect(regroup(t, place({ step: 3, since: '2024-03-01' }), 'E8', '2026-06-01')).toMatchObject({ group: 'E8', step: 3, since: '2024-03-01' })
  })
  test('a higher group in the TV-L: the step with at least the old pay, topped up to the Garantiebetrag (§ 17 Abs. 4)', () => {
    const t = table('tvl')
    const amounts = t.versions.find((v) => v.from === '2026-04-01')!.amounts
    const from = { ...place({ table: 'tvl', group: 'E8', step: 4 }), since: '2024-01-01' }
    const up = regroup(t, from, 'E9a', '2026-06-01')
    const old = amounts.E8![3]!
    expect(amounts.E9a![up.step - 1]!).toBeGreaterThanOrEqual(old)
    expect(up.step === 2 || amounts.E9a![up.step - 2]! < old).toBe(true)
    expect(up.since).toBe('2026-06-01')
    const gain = amounts.E9a![up.step - 1]! - old
    expect(up.guarantee).toBe(gain >= 180_00 ? 0 : Math.min(180_00, amounts.E9a![3]! - old) - gain)
  })
})

describe('history', () => {
  test('new tables, steps and hours change the pay by themselves; a typed pay stays before and after', () => {
    const first = { validFrom: '2025-01-01', note: null, patch: record({ tariff: place({ step: 2, since: '2024-06-15' }) }) }
    const list = withPay([first, { validFrom: '2026-08-01', note: null, patch: { week: [3.9, 3.9, 3.9, 3.9, 3.9, 0, 0] } }, { validFrom: '2026-10-01', note: null, patch: { tariff: null, salary: 2_500_00 } }], shippedTariffs, 'BW')
    // Step 3 is reached on 15 June 2026.
    expect(list.map((c) => [c.validFrom, c.patch.salary, c.patch.tariff?.step ?? null, Boolean(c.derived)])).toEqual([
      ['2025-01-01', 3_814_56, 2, false], ['2025-04-01', 3_929_00, null, true], ['2026-05-01', 4_039_01, null, true], ['2026-06-01', 4_203_56, 3, true],
      ['2026-08-01', 2_101_78, null, false], ['2026-10-01', 2_500_00, null, false],
    ])
  })
})

describe('annual payment, examples of the BMI circular of 22 December 2017 (GMBl 2018 Nr. 32 S. 608)', () => {
  const month = (m: string, amount: number, paid: number, days = paid) => ({ month: m, pay: amount, paid, days })
  test('average of July to September; by calendar days when a month is not paid in full', () => {
    expect(yearlyBase([month('07', 2_000_00, 31), month('08', 2_000_00, 31), month('09', 2_000_00, 30)]).amount).toBe(2_000_00)
    // Start on 1 August: 4,000 / 61 = 65.57 × 30.67
    expect(yearlyBase([month('07', 0, 0, 31), month('08', 2_000_00, 31), month('09', 2_000_00, 30)]).amount).toBe(2_011_03)
    // Unpaid from 1 to 11 August
    expect(yearlyBase([month('07', 2_000_00, 31), month('08', 1_290_32, 20, 31), month('09', 2_000_00, 30)]).amount).toBe(2_003_06)
    // Part-time from September on
    expect(yearlyBase([month('07', 1_800_00, 31), month('08', 1_800_00, 31), month('09', 900_00, 30)]).amount).toBe(1_500_00)
  })
  test('percentages by group (§ 20 TVöD, § 52a BT-B, § 20 TV-L)', () => {
    const p = yearlyPercent
    expect([p('vka', 'E8', 2025, false), p('vka', 'E9a', 2025, false), p('vka', 'E13', 2025, false), p('vka', 'S8b', 2025, false), p('vka', 'S9', 2025, false), p('vka', 'S11b', 2025, false)]).toEqual([84.51, 70.28, 51.78, 84.51, 84.51, 70.28])
    expect([p('vka', 'E13', 2026, false), p('vka', 'E8', 2027, true), p('vka', 'S9', 2026, true), p('vka', 'P9', 2026, true)]).toEqual([85, 90, 90, 85])
    expect([p('bund', 'E8', 2026, false), p('bund', 'E9b', 2026, false), p('bund', 'E13', 2027, false), p('bund', 'E13', 2025, false)]).toEqual([95, 90, 75, 60])
    expect([p('tvl', 'E4', 2026, false), p('tvl', 'E5', 2026, false), p('tvl', 'KR7', 2026, false), p('tvl', 'S11b', 2026, false), p('tvl', 'E13', 2026, false), p('tvl', 'KR16', 2026, false), p('tvl', 'E15', 2026, false)]).toEqual([87.43, 88.14, 88.14, 74.35, 46.47, 46.47, 32.53])
  })
  test('a twelfth less for every month without pay', () => {
    const e = { start: '2010-01-01', end: null, week: full39, children: [] as { name: string; birthDate: string }[] }
    const missing = (absences: { kind: 'unpaid' | 'maternity' | 'parental'; start: string; end: string }[], year: number, own: Partial<typeof e> = {}) => missingMonths({ ...e, ...own }, year, absences.map((a, id) => ({ id, ...a }))).missing
    expect(missing([{ kind: 'unpaid', start: '2017-01-16', end: '2017-02-15' }], 2017)).toBe(0)
    expect(missing([{ kind: 'unpaid', start: '2017-01-16', end: '2017-03-05' }], 2017)).toBe(1)
    // Born on 6 March 2017, parental leave until 5 March 2019: whole payment in the year of birth, none in 2018, 2/12 less in 2019.
    const leave = [{ kind: 'maternity' as const, start: '2017-01-23', end: '2017-05-01' }, { kind: 'parental' as const, start: '2017-05-02', end: '2019-03-05' }]
    const child = { children: [{ name: '', birthDate: '2017-03-06' }] }
    expect([2017, 2018, 2019].map((y) => missing(leave, y, child))).toEqual([0, 12, 2])
    // Example 2: parental leave for the first child until 19 June, second child born on 1 August 2017: 7/12 are left.
    const second = [{ kind: 'parental' as const, start: '2015-11-25', end: '2017-06-19' }, { kind: 'maternity' as const, start: '2017-06-20', end: '2017-09-26' }, { kind: 'parental' as const, start: '2017-09-27', end: '2018-07-31' }]
    expect(missing(second, 2017, { children: [{ name: '', birthDate: '2015-09-29' }, { name: '', birthDate: '2017-08-01' }] })).toBe(5)
    // The job began in September: eight months without pay.
    expect(missing([], 2017, { start: '2017-09-10' })).toBe(8)
    expect(yearlyAmount(2_000_00, 90, 2)).toBe(1_500_00)
  })
})

describe('levy of the pension fund', () => {
  const west = fundRates('vbl-west', '2026-01')!
  test('worked example of the Regierungspräsidium Kassel, 01/2026: 7,900 € with the VBL West', () => {
    const r = splitLevies([{ base: 7_900_00, rates: west }], { freeRoom: 338_00, first: true })[0]!
    expect(r).toMatchObject({ levy: 433_71, own: 142_99, free: 338_00, flat: 92_03, taxed: 3_68 })
    // 330.03 above 100 €, 32.24 from the first 100 €, and what the employee pays tax on: 8,265.95 with the pay.
    expect(7_900_00 + r.social).toBe(8_265_95)
  })
  test('second job: fully taxed and contributable', () => {
    expect(splitLevies([{ base: 1_000_00, rates: west }], { freeRoom: 338_00, first: false })[0]).toMatchObject({ free: 0, flat: 0, taxed: 54_90, social: 54_90 })
  })
  test('below 100 €: 2.5 % of the pay less 13.30 € (§ 1 Abs. 1 Satz 3 SvEV)', () => {
    // 1,000 × 5.49 % = 54.90; 25.00 − 13.30
    expect(splitLevies([{ base: 1_000_00, rates: west }], { freeRoom: 338_00, first: true })[0]!.social).toBe(11_70)
  })
  test('rates of the VBL East change in 2027 (Rechengrößen Ost)', () => {
    expect([fundRates('vbl-ost', '2026-12')!.levy, fundRates('vbl-ost', '2027-01')!.levy]).toEqual([1.06, 2.59])
  })
})

describe('paste', () => {
  test('a grid from Excel, with and without a header', () => {
    expect(readGrid('Gruppe\tStufe 1\tStufe 2\nL1\t2.800,00\t2.950,50 €\nL2\t3000\t\n')).toEqual({ groups: ['L1', 'L2'], amounts: [[2_800_00, 2_950_50], [3_000_00, null]], problems: [] })
    expect(readGrid('Geselle;18,40;19,10\nMeister;24,00;25,50')).toMatchObject({ groups: ['Geselle', 'Meister'], amounts: [[18_40, 19_10], [24_00, 25_50]] })
    // Figures only: they go into the marked cells.
    expect(readGrid('2.800,00\t2.950,00\n-\t3.100,00')).toEqual({ groups: [], amounts: [[2_800_00, 2_950_00], [null, 3_100_00]], problems: [] })
    // Groups that are numbers, as in the general table.
    expect(readGrid('15\t5.504,00\t5.863,92\n14\t5.003,84\t5.329,75').groups).toEqual(['15', '14'])
    expect(readGrid('L1\tabc').problems).toEqual(['Zeile 1: „abc“ ist kein Betrag.'])
  })
})

test('the agreements name what belongs to them', () => {
  expect([agreement('vka').vwl, agreement('vka').lob, agreement('bund').lob, agreement('tvl').lob]).toEqual([6_65, 2, 1, 0])
})

describe('time that does not count for the next step (§ 17 Abs. 3 TVöD, TV-L)', () => {
  const leave = (kind: string, start: string, end: string) => ({ kind, start, end })
  test('parental leave puts the step off; maternity leave and a few unpaid days do not', () => {
    const at = (list: ReturnType<typeof leave>[]) => nextStep(table('tvoed-vka'), place({ step: 2, since: '2024-06-15' }), stepBreaks('vka', list))?.from
    expect(at([])).toBe('2026-06-01')
    expect(at([leave('maternity', '2025-01-10', '2025-04-18'), leave('unpaid', '2025-08-01', '2025-08-29')])).toBe('2026-06-01')
    // 365 days: 15 June 2027. In the year 2026 only the first 18 days are away, which count.
    expect(at([leave('parental', '2025-04-19', '2026-04-18')])).toBe('2027-06-01')
    expect(at([leave('parental', '2025-04-19', '2026-01-18')])).toBe('2027-02-01') // 257 days from 15 June 2026: 27 February 2027
  })
  test('sickness counts for 39 weeks', () => {
    // 1 January to 31 December 2025: 273 days count, 92 do not. 15 June 2026 and 92 days: 15 September.
    expect(nextStep(table('tvl'), place({ table: 'tvl', group: 'E9b', step: 2, since: '2024-06-15' }), stepBreaks('tvl', [leave('sick', '2025-01-01', '2025-12-31')]))?.from).toBe('2026-09-01')
    expect(stepBreaks('aerzte', [leave('parental', '2025-01-01', '2025-12-31')])).toEqual([])
  })
})
