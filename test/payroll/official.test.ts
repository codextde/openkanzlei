/** Pay of civil servants by the laws: tables, steps, family and other supplements, limited capacity, special payments. */
import { describe, expect, test } from 'bun:test'
import { checkRecord } from '../../src/core/payroll/checks.ts'
import { familySupplement, lawVersion, type Official, officialParts, officialPlace, type YearlyBonus, yearlyBonus } from '../../src/core/payroll/official.ts'
import { officialLaw, officialLaws, officialTariffs } from '../../src/core/payroll/officialData.ts'
import { type EmployeeRecord, zOfficial, zRecord } from '../../src/core/payroll/record.ts'
import { newPlace, nextStep, payOn, placeProblem, regroup, withPay } from '../../src/core/payroll/tariff.ts'

const table = (state: string) => officialTariffs.find((t) => t.id === `beamte-${state}`)!
const law = (state: string) => officialLaw(`beamte-${state}`)!
const o = (own: Partial<Official> = {}): Official => zOfficial.parse({ career: 'g', ...own })
const week = (hours: number) => [hours / 5, hours / 5, hours / 5, hours / 5, hours / 5, 0, 0]
const record = (state: string, group: string, step: number, own: object = {}): EmployeeRecord =>
  zRecord.parse({ firstName: 'Kim', lastName: 'Muster', kind: 'official', personGroup: '', contributionGroup: '0000', start: '2020-01-01', week: week(law(state).hours), tariff: newPlace(`beamte-${state}`, group, step, '2024-01-01'), ...own }) as EmployeeRecord
const pay = (state: string, group: string, step: number, date: string) => payOn(table(state), record(state, group, step), date, 'NW')?.salary
const parts = (state: string, group: string, step: number, date: string, own: Partial<Official>, share = 1) => Object.fromEntries(officialParts(law(state), o(own), { group, step }, date, share).map((p) => [p.nr, p.amount]))

describe('published tables', () => {
  test('values of the gazettes, state by state', () => {
    // GV. NRW. 2026 S. 474; GVBl. Hessen 2024 Nr. 28 and 2026 Nr. 57; BMI 03.09.2025; NLBV 2026; GVBl. Brandenburg 27/2026; BayGVBl. 2024 S. 170 and 2026 Nr. 21.
    expect([pay('nw', 'A 10', 6, '2026-03-31'), pay('nw', 'A 10', 6, '2026-04-01'), pay('nw', 'B 4', 1, '2026-04-01')]).toEqual([4_045_70, 4_181_64, 10_204_98])
    expect([pay('he', 'A 10', 8, '2025-02-01'), pay('he', 'A 7', 2, '2026-01-01')]).toEqual([4_431_57, 2_967_11])
    expect([pay('bund', 'A 12', 8, '2025-01-15'), pay('bund', 'A 12', 8, '2026-05-01')]).toEqual([5_814_97, 6_157_12])
    expect([pay('ni', 'A 8', 11, '2026-04-01'), pay('bb', 'A 9', 11, '2026-01-01'), pay('sn', 'A 11', 12, '2026-04-01'), pay('bw', 'A 10', 9, '2026-04-01'), pay('by', 'A 9', 10, '2026-10-01')]).toEqual([3_940_76, 4_763_73, 5_543_65, 4_838_21, 4_223_97])
    expect(pay('nw', 'Anwärter A 9 bis A 11', 1, '2026-04-01')).toBe(1_615_68)
  })
  test('all tables rise with step, group and version; every post keeps its number', () => {
    for (const l of officialLaws) {
      for (const [n, v] of l.versions.entries()) {
        const before = l.versions[n - 1]
        for (const [group, row] of Object.entries(v.amounts)) {
          const values = row.filter((a) => a !== null)
          expect([l.id, group, [...values].sort((a, b) => a - b)]).toEqual([l.id, group, values])
          row.forEach((a, i) => a !== null && before?.amounts[group]?.[i] && expect(a).toBeGreaterThanOrEqual(before.amounts[group][i]!))
        }
        for (const p of v.posts) {
          const old = before?.posts.find((x) => x.id === p.id)
          if (old) expect([l.id, p.id, p.amount >= old.amount, p.amount < old.amount * 1.2]).toEqual([l.id, p.id, true, true])
        }
        expect(l.sources.every((s) => s.url.startsWith('https://'))).toBe(true)
      }
    }
  })
  test('January 2025 is missing for the states, so nothing is guessed', () => {
    expect([pay('nw', 'A 10', 6, '2025-01-31'), pay('bund', 'A 10', 6, '2025-01-31'), pay('bb', 'A 10', 6, '2025-01-31')].map((x) => x === undefined)).toEqual([true, false, false])
  })
})

describe('steps', () => {
  test('time in the steps: 24, 36 and 48 months (§ 29 LBesG NRW), three times 36 first in Baden-Württemberg', () => {
    const from = (state: string, step: number) => nextStep(table(state), newPlace(`beamte-${state}`, 'A 10', step, '2024-05-10'))?.from
    expect([from('nw', 4), from('nw', 8), from('nw', 9), from('nw', 11)]).toEqual(['2026-05-01', '2027-05-01', '2028-05-01', undefined])
    expect([from('bw', 1), from('by', 4), from('he', 1), from('bund', 1), from('bund', 7)]).toEqual(['2027-05-01', '2027-05-01', '2026-05-01', '2026-05-01', '2028-05-01'])
  })
  test('a promotion keeps step and time; groups B have one amount', () => {
    const place = newPlace('beamte-nw', 'A 10', 6, '2025-03-01')
    expect(regroup(table('nw'), place, 'A 11', '2026-06-01')).toMatchObject({ group: 'A 11', step: 6, since: '2025-03-01', guarantee: 0 })
    expect(regroup(table('nw'), place, 'B 2', '2026-06-01').step).toBe(1)
    expect(regroup(table('nw'), newPlace('beamte-nw', 'Anwärter A 9 bis A 11', 1, '2024-09-01'), 'A 9', '2026-09-01').step).toBe(3)
    expect([officialPlace('A 11', 6), officialPlace('B 2', 1), officialPlace('Anwärter A 12', 1)]).toEqual(['Besoldungsgruppe A 11, Stufe 6', 'Besoldungsgruppe B 2', 'Anwärter A 12'])
  })
  test('Hesse drops step 1 on 1 January 2026: step 2, and its time begins anew (Art. 5 GVBl. 2026 Nr. 57)', () => {
    const e = record('he', 'A 7', 1, { tariff: newPlace('beamte-he', 'A 7', 1, '2025-03-01'), start: '2025-03-01' })
    expect(placeProblem(table('he'), e.tariff!)).toBeNull()
    expect(placeProblem(table('nw'), newPlace('beamte-nw', 'A 10', 2, '2025-03-01'))).toContain('keine Stufe 2')
    const list = withPay([{ validFrom: '2025-03-01', patch: e as Partial<EmployeeRecord>, note: null }], officialTariffs, 'HE')
    const steps = list.filter((c) => c.patch.tariff).map((c) => [c.validFrom, c.patch.tariff!.step, c.patch.tariff!.since, c.patch.salary])
    expect(steps.slice(0, 3)).toEqual([['2025-03-01', 1, '2025-03-01', expect.any(Number)], ['2026-01-01', 2, '2026-01-01', 2_967_11], ['2029-01-01', 3, '2029-01-01', expect.any(Number)]])
  })
})

describe('supplements', () => {
  test('North Rhine-Westphalia: by Mietenstufe until 2026, from 2027 only for children', () => {
    // Table 04/2026, A 9 to A 16, Mietenstufe III: married 173.50, with two children 1,024.87. 03/2027: two children 1,053.66.
    expect(parts('nw', 'A 10', 6, '2026-04-01', { partner: 'full', children: 2, region: 3 })).toEqual({ 1470: 173_50, 1471: 1_024_87 - 173_50, 1472: 117_25 })
    expect(parts('nw', 'A 10', 6, '2027-03-01', { partner: 'full', children: 2, region: 3 })).toEqual({ 1471: 1_053_66, 1472: 119_60 })
    // Third child alone, the first two are paid to the other parent.
    expect(parts('nw', 'A 10', 6, '2027-03-01', { children: 1, before: 2 })['1471']).toBe(1_709_66 - 1_053_66)
  })
  test('Bavaria: single people in class VII, the amount for the first child contains that for the spouse', () => {
    const by = (own: Partial<Official>) => familySupplement(law('by'), lawVersion(law('by'), '2026-10-01')!, o(own), { group: 'A 11', step: 5 })
    expect([by({ region: 7 }), by({ region: 6 }), by({ region: 6, partner: 'full' }), by({ region: 1, partner: 'full', children: 1 })]).toEqual([{ partner: 170_26, children: 0 }, { partner: 0, children: 0 }, { partner: 137_50, children: 0 }, { partner: 0, children: 346_98 }])
    expect(by({ region: 7, children: 3 }).children).toBe(784_86 + 574_59)
  })
  test('Baden-Württemberg and Saxony: second child by step, increases in low groups, § 41 LBesGBW', () => {
    expect(parts('bw', 'A 10', 3, '2026-04-01', { partner: 'full', children: 2 })).toEqual({ 1470: 180_46, 1471: 157_78 + 56_82 + 157_78 + 352_29, 1472: 118_60 })
    expect(parts('sn', 'A 11', 3, '2026-04-01', { partner: 'full', children: 3 })).toEqual({ 1470: 279_58, 1471: 279_58 * 2 + 795_41 })
  })
  test('part-time cuts everything, except the family supplement of parents who work a full job together (§ 43 LBesG NRW)', () => {
    expect(parts('nw', 'A 10', 6, '2026-04-01', { partner: 'half', children: 1, region: 3 }, 0.5)).toEqual({ 1470: 43_38, 1471: 100_16, 1472: 58_63 })
    expect(parts('nw', 'A 10', 6, '2026-04-01', { partner: 'half', children: 1, region: 3, uncut: true }, 0.5)).toEqual({ 1470: 86_75, 1471: 200_31, 1472: 58_63 })
  })
  test('the post supplement goes with its footnote, structural pay with the career', () => {
    expect(parts('nw', 'A 9', 6, '2026-04-01', { career: 'm', post: 'A9-1' })).toEqual({ 1472: 105_50, 1473: 374_97 })
    expect(parts('nw', 'A 10', 6, '2026-04-01', { career: 'm', post: 'A9-1' })).toEqual({ 1472: 105_50 })
    expect(parts('he', 'A 9', 6, '2026-07-01', { post: 'A9-1' })['1473']).toBe(383_53)
    expect(parts('nw', 'Anwärter A 9 bis A 11', 1, '2026-04-01', {})).toEqual({})
  })
  test('limited capacity: example of the Hessian Ministry of the Interior, July 2025 (§ 55 HBesG)', () => {
    const own = parts('he', 'A 10', 8, '2025-02-01', { partner: 'full', children: 1, capacity: { years: 24 } }, 0.7)
    const base = payOn(table('he'), record('he', 'A 10', 8, { week: week(28.7) }), '2025-02-01', 'HE')!.salary
    expect(base + own['1470']! + own['1471']! + own['1472']!).toBe(3_468_19)
    expect(own['1476']).toBe(520_23 + 297_27)
    // Half of the difference elsewhere (§ 71 LBesG NRW); nothing where the rule could not be read.
    expect(parts('nw', 'A 10', 6, '2026-04-01', { structural: false, capacity: { years: 24 } }, 0.5)).toEqual({ 1476: 1_045_41 })
    expect(parts('bw', 'A 10', 6, '2026-04-01', { structural: false, capacity: { years: 24 } }, 0.5)).toEqual({})
  })
})

test('checks: a table of officials needs an official, and an official no insurance', () => {
  const texts = (e: EmployeeRecord) => checkRecord({ ...e, birthDate: '1985-01-01', salary: 4_000_00 }, '2026-07', 40).filter((f) => ['kind', 'personGroup', 'official', 'privateHealth', 'insurer', 'svNumber'].includes(f.field)).map((f) => [f.level, f.field])
  expect(texts(record('nw', 'A 10', 6, { official: { health: 'private' }, privateHealth: 300_00 }))).toEqual([])
  expect(texts(record('nw', 'A 10', 6))).toEqual([['hint', 'official'], ['hint', 'privateHealth']])
  expect(texts(record('nw', 'A 10', 6, { official: { health: 'voluntary' } }))).toEqual([['hint', 'insurer']])
  expect(texts(record('nw', 'A 10', 6, { kind: 'owner' }))).toEqual([['stop', 'kind']])
})

test('yearly special payment of Bavaria (Art. 83 to 85 BayBesG) from the pay of the months', () => {
  const rule = law('by').bonus as YearlyBonus
  const month = { group: 'A 8', pay: 3_000_00, family: 300_00, children: 1, whole: true, share: 0.5 }
  // 70 % of 36,000 / 12 = 2,100.00; 84.29 % of 3,600 / 12 = 252.87; 12 × half of 8.33; 12 × 2.13 uncut.
  expect(yearlyBonus(rule, o(), Array(12).fill(month), month).amount).toBe(2_100_00 + 252_87 + 12 * 4_17 + 12 * 2_13)
  expect(yearlyBonus(rule, o(), [{ ...month, group: 'A 12', children: 0, family: 0 }], month).amount).toBe(162_50)
})
