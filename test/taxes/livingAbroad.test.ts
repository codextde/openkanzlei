import { beforeAll, describe, expect, test } from 'bun:test'
import { computeEst, type EstYear } from '../../src/core/tax/est.ts'
import { isThirdState, livingIn, quartersOf } from '../../src/core/tax/est/states.ts'
import type { Client } from '../../src/server/module.ts'
import { estOutcome, estSuggestions } from '../../src/server/modules/taxes/est.ts'
import { estFormFor } from '../../src/server/modules/taxes/forms/est.ts'
import { type Data, findGroup, Reader, type Values } from '../../src/server/modules/taxes/forms/types.ts'
import { hintsFor } from '../../src/server/modules/taxes/hints.ts'
import { optimise } from '../../src/server/modules/taxes/optimise.ts'
import { testClient, type World, world } from '../helpers.ts'

const e = (euro: number) => Math.round(euro * 100)

describe('Ländergruppen nach den Schreiben des Ministeriums', () => {
  test('BMF 18.12.2023: ab 2024', () => {
    // Group 1 full, 2 three quarters, 3 half, 4 one quarter
    expect(['CH', 'US', 'PL', 'ES', 'TR', 'RO', 'UA', 'MN'].map((s) => quartersOf(s, 2024))).toEqual([4, 4, 3, 3, 2, 2, 1, 1])
  })
  test('BMF 2.12.2025: alle 16 Änderungen ab 2025', () => {
    const changes: [string, number, number][] = [['AS', 3, 2], ['BS', 2, 1], ['BN', 2, 1], ['FJ', 4, 3], ['GY', 3, 2], ['IQ', 4, 3], ['CU', 3, 2], ['RO', 3, 2], ['SA', 2, 1], ['SC', 3, 2], ['ES', 2, 1], ['SX', 2, 1], ['SR', 4, 3], ['TO', 4, 3], ['TC', 2, 1], ['CY', 2, 1]]
    for (const [state, before, after] of changes) expect([state, 5 - quartersOf(state, 2024), 5 - quartersOf(state, 2025)]).toEqual([state, before, after])
  })
  test('BMF 23.11.2026: ab 2026 Mongolei und Palau, ab 2027 fünf weitere', () => {
    const changes: [string, number, number, number][] = [['MN', 4, 3, 3], ['PW', 3, 2, 2], ['BN', 1, 1, 2], ['IQ', 3, 3, 4], ['NC', 1, 1, 2], ['SA', 1, 1, 2], ['CY', 1, 1, 2]]
    for (const [state, ...groups] of changes) expect([state, ...[2025, 2026, 2027].map((y) => 5 - quartersOf(state, y))]).toEqual([state, ...groups])
  })
  test('Deutschland und alles ohne Angabe in voller Höhe; EWR ist kein Drittstaat', () => {
    expect([quartersOf('', 2027), quartersOf('DE', 2027)]).toEqual([4, 4])
    expect(['', 'DE', 'PL', 'NO', 'LI', 'IS'].some(isThirdState)).toBe(false)
    expect(['CH', 'GB', 'TR', 'US'].every(isThirdState)).toBe(true)
    expect(Object.keys(livingIn)).toHaveLength(223)
  })
})

let w: World
let household: Client
beforeAll(async () => {
  w = await world()
  household = testClient(w.db, { name: 'Muster, Eva und Max', legalForm: 'privat' })
})
const list = (...values: Values[]) => values.map((v, i) => ({ id: `x${i + 1}`, values: v }))
const parents: Data = { 'person:A': [{ id: '1', values: { firstName: 'Eva', birthDate: '1980-03-04' } }], 'person:B': [{ id: '1', values: { firstName: 'Max', birthDate: '1980-03-04' } }], couple: [{ id: '1', values: { assessment: 'joint' } }] }
const single: Data = { 'person:A': parents['person:A']! }
const readerOf = (data: Data, year: number) => new Reader(estFormFor(data), data, estSuggestions(w.db, household, year, data))
const est = (data: Data, year: EstYear = 2027) => estOutcome(readerOf(data, year), household, year).results[0]!
const step = (data: Data, law: string, year?: EstYear) => est(data, year).steps.filter((s) => s.law === law).map((s) => s.amount)
const hints = (data: Data, year = 2027) => hintsFor(w.db, { kind: 'est', year, form: null }, household, readerOf(data, year), null, null).map((h) => h.text).join('\n')
const profit = (euro: number): Data => ({ 'business:A': list({ name: 'Praxis', kind: 'free', profit: e(euro) }) })
const ida = { firstName: 'Ida', birthDate: '2016-05-01' }

describe('§ 32 Abs. 6 Satz 4, § 31 EStG: Freibeträge und Kindergeld', () => {
  const child = (state: string | null, more: Values = {}, year: EstYear = 2025) => est({ ...parents, ...profit(150_000), child: list({ ...ida, state, ...more }) }, year)
  const freed = (r: ReturnType<typeof est>) => r.steps.filter((s) => s.law === '§ 31, § 32 Abs. 6 EStG').map((s) => s.amount)
  test('EU und EWR ungekürzt mit Kindergeld, genau wie in Deutschland', () => {
    // 2025: 2 x (3,336 + 1,464) = 9,600; 12 x 255 = 3,060
    const here = child(null)
    expect(freed(here)).toEqual([-e(9_600)])
    expect(here.childBenefitAdded).toBe(e(3_060))
    for (const state of ['PL', 'BG', 'NO', 'DE']) expect(child(state)).toEqual(here)
  })
  test('Drittstaat: Dreiviertel, Hälfte, Viertel, und kein Kindergeld gegenzurechnen (§ 63 Abs. 1 Satz 6 EStG)', () => {
    for (const [state, amount] of [['US', 9_600], ['UY', 7_200], ['TR', 4_800], ['UA', 2_400]] as const) {
      expect([state, ...freed(child(state))]).toEqual([state, -e(amount)])
      expect(child(state).childBenefitAdded).toBe(0)
    }
  })
  test('die Beträge folgen dem Jahr: Irak 2024 ein Viertel, 2026 die Hälfte, 2027 wieder ein Viertel', () => {
    // 2024: 2 x (3,306 + 1,464) = 9,540; 2026, 2027: 2 x (3,414 + 1,464) = 9,756
    expect(([2024, 2026, 2027] as const).map((y) => freed(child('IQ', {}, y))[0])).toEqual([-e(2_385), -e(4_878), -e(2_439)])
  })
  test('ohne Kindergeld lohnt der Freibetrag auch bei kleinem Einkommen; mit Leistung von dort wird verglichen', () => {
    const at = (state: string | null, more: Values = {}) => est({ ...parents, ...profit(60_000), child: list({ ...ida, state, ...more }) }, 2025)
    expect(at(null).childAllowanceFor).toEqual([])
    const without = at('TR')
    expect(without.childAllowanceFor).toEqual([0])
    // 4,800 less income save far more than 120 of family benefit, which is added to the tax
    const withBenefit = at('TR', { familyBenefit: e(120) })
    expect([withBenefit.childBenefitAdded, withBenefit.incomeTax - without.incomeTax]).toEqual([e(120), e(120)])
    // A high one makes the allowance useless
    expect(at('TR', { familyBenefit: e(2_900) }).childAllowanceFor).toEqual([])
  })
  test('§ 31 Satz 7 EStG: höchstens das deutsche Kindergeld, bei halbem Freibetrag die Hälfte', () => {
    expect(child('CH', { familyBenefit: e(5_000) }).childBenefitAdded).toBe(e(3_060))
    const half = est({ ...single, ...profit(150_000), child: list({ ...ida, state: 'CH', share: 'half', familyBenefit: e(2_000) }) }, 2025)
    expect([freed(half)[0], half.childBenefitAdded]).toEqual([-e(4_800), e(1_000)])
  })
  test('Schweiz: deutsches Kindergeld gibt es dort auch (BZSt, Kurzmerkblatt Kindergeld 2025, Nr. 1.4)', () => {
    const at = (more: Values) => est({ ...parents, ...profit(120_000), child: list({ ...ida, ...more }) }, 2025)
    expect([at({ state: 'CH' }).incomeTax, at({ state: 'CH' }).childBenefitAdded]).toEqual([e(28_200), e(3_060)])
    expect(at({ state: 'CH' })).toEqual(at({}))
    // Somebody without a claim says so
    expect(at({ state: 'CH', familyBenefit: 0 }).incomeTax).toBe(e(25_140))
    const text = hints({ ...parents, child: list({ ...ida, state: 'CH' }) }, 2025)
    expect(text).toContain('auch für Kinder in der Schweiz')
    expect(text).not.toContain('Deutsches Kindergeld ist nicht gegengerechnet')
  })
  test('Umzug im Jahr: ein Freibetrag aus beiden Teilen, Kindergeld nur für die Monate hier (§ 32 Abs. 6 Satz 5, § 31 EStG)', () => {
    // From Turkey on 1 July 2025: 9,600 x 6/12 x 1/2 = 2,400 and 9,600 x 6/12 = 4,800; 6 x 255 = 1,530
    const at = (euro: number, more: Values) => est({ ...parents, ...profit(euro), child: list({ ...ida, ...more }) }, 2025)
    const moved = at(120_000, { state: 'TR', monthsThere: 6 })
    expect([freed(moved)[0], moved.childBenefitAdded, moved.incomeTax]).toEqual([-e(7_200), e(1_530), e(27_570)])
    // One child, one comparison for the year: two entries of six months would give 7,910
    expect(at(60_000, { state: 'TR', monthsThere: 6 }).incomeTax).toBe(e(8_118))
    expect(at(120_000, { state: 'TR', monthsThere: 12 })).toEqual(at(120_000, { state: 'TR' }))
    // A family benefit counts for the months there: 100 and 6 x 255
    expect(at(120_000, { state: 'TR', monthsThere: 6, familyBenefit: e(100) }).childBenefitAdded).toBe(e(1_630))
    // Nine months in all, four of them there: 9,600 x (4 x 1/2 + 5) / 12 = 5,600
    expect(freed(at(120_000, { state: 'TR', months: 9, monthsThere: 4 }))[0]).toBe(-e(5_600))
    // Switzerland pays all twelve
    expect(at(120_000, { state: 'CH', monthsThere: 6 }).incomeTax).toBe(e(28_200))
  })
  test('Umzug im Jahr: auch die übrigen Beträge nach Monaten, der Pauschbetrag für Behinderung ganz', () => {
    const at = (law: string, more: Values) => step({ ...parents, ...profit(90_000), child: list({ ...ida, state: 'TR', monthsThere: 6, ...more }) }, law, 2025)[0]
    // 4,800 x (6 x 1/2 + 6) / 12
    expect(at('§ 10 Abs. 1 Nr. 5 EStG', { childcare: e(9_000) })).toBe(-e(3_600))
    // Of eight months of training six count by half: 1,200 x (6 x 1/2 + 2) / 12
    expect(at('§ 33a Abs. 2 EStG', { training: 8 })).toBe(-e(500))
    // Taxed here without limits for a part of the year (R 33b Abs. 3 EStR), and it is an amount for the year
    expect(at('§ 33b EStG', { degree: 80 })).toBe(-e(2_120))
  })
  test('im Jahr nach dem Umzug fragt der Hinweis, wo das Kind jetzt lebt', () => {
    const next = (values: Values) => hintsFor(w.db, { kind: 'est', year: 2026, form: null }, household, readerOf({ ...parents, child: list({ ...ida, ...values }) }, 2026), { 'child/x1/monthsThere': 6 }, null).map((h) => h.text).join('\n')
    expect(next({ state: 'TR' })).toContain('ist 2025 umgezogen')
    expect(next({ state: 'DE' })).not.toContain('umgezogen')
  })
  test('dasselbe Kind zweimal eingetragen: der Hinweis nennt den richtigen Weg', () => {
    const text = hints({ ...parents, child: list({ ...ida, state: 'TR', months: 6 }, { ...ida, months: 6 }) }, 2025)
    expect(text).toContain('zweimal')
    expect(text).toContain('Monate dort')
  })
  test('§ 51a Abs. 2 EStG: auch Soli und Kirchensteuer rechnen mit dem gekürzten Freibetrag', () => {
    const base = { year: 2025 as const, persons: [{ selfEmployed: [e(300_000)] }, {}] as [object, object] }
    const cut = computeEst({ ...base, children: [{ quarters: 2, familyBenefit: 0 }] })
    expect(cut.soli).toBeGreaterThan(computeEst({ ...base, children: [{ familyBenefit: 0 }] }).soli)
  })
})

describe('die übrigen Beträge', () => {
  test('§ 10 Abs. 1 Nr. 5 Satz 3 EStG: der Höchstbetrag für Betreuung sinkt nach Gruppen, auch in der EU', () => {
    // 80 % of 9,000 is above every limit: 4,800, 3,600, 2,400, 1,200
    const care = (state: string | null, year: EstYear = 2025) => step({ ...parents, ...profit(90_000), child: list({ ...ida, state, childcare: e(9_000) }) }, '§ 10 Abs. 1 Nr. 5 EStG', year)[0]
    expect([null, 'AT', 'PL', 'BG', 'UA'].map((s) => care(s))).toEqual([-e(4_800), -e(4_800), -e(3_600), -e(2_400), -e(1_200)])
    expect([care('CY', 2026), care('CY', 2027)]).toEqual([-e(4_800), -e(3_600)])
  })
  test('§ 33a Abs. 2 Satz 2 EStG: Ausbildungsfreibetrag im Drittstaat gekürzt, in der EU nicht', () => {
    const training = (state: string | null) => step({ ...parents, ...profit(90_000), child: list({ firstName: 'Ida', birthDate: '2005-05-01', state, training: 12 }) }, '§ 33a Abs. 2 EStG', 2025)[0]
    expect([null, 'PL', 'BG', 'TR', 'UA'].map(training)).toEqual([-e(1_200), -e(1_200), -e(1_200), -e(600), -e(300)])
  })
  test('§ 33a Abs. 1 Satz 6 EStG: Unterhalt nach Gruppen, auch in der EU', () => {
    // 12,096 and 624 for 2025: Poland 9,072 - (2,000 - 468) = 7,540
    const support = (values: Values) => step({ ...single, ...profit(90_000), support: list({ name: 'Oma', paid: e(20_000), ...values }) }, '§ 33a Abs. 1 EStG', 2025)[0]
    expect(support({})).toBe(-e(12_096))
    expect(support({ state: 'PL', ownIncome: e(2_000) })).toBe(-e(7_540))
    expect(support({ state: 'TR' })).toBe(-e(6_048))
    // The entry of earlier returns goes on counting until a state is chosen
    expect(support({ country: '1' })).toBe(-e(3_024))
    expect(support({ country: '1', state: 'CH' })).toBe(-e(12_096))
  })
  test('R 33b Abs. 3 EStR: der Pauschbetrag eines Kindes im Drittstaat lässt sich nicht übertragen', () => {
    const lump = (state: string | null) => step({ ...parents, ...profit(90_000), child: list({ ...ida, state, degree: 80 }) }, '§ 33b EStG', 2025)[0]
    expect(lump(null)).toBe(-e(2_120))
    expect(lump('TR')).toBeUndefined()
    expect(hints({ ...parents, child: list({ ...ida, state: 'TR', degree: 80 }) }, 2025)).toContain('R 33b Abs. 3 EStR')
  })
})

describe('Ehepaar mit zwei Erklärungen (§ 26a EStG)', () => {
  const apart = (values: Values, couple: Values = {}, year: EstYear = 2025) => {
    const data = { ...parents, couple: [{ id: '1', values: { assessment: 'single', ...couple } }], ...profit(120_000), child: list({ ...ida, ...values }) }
    return { results: estOutcome(readerOf(data, year), household, year).results, text: hints(data, year) }
  }
  const sums = (values: Values, law: string, couple?: Values, year?: EstYear) => apart(values, couple, year).results.map((r) => Math.abs(r.steps.find((s) => s.law === law)?.amount ?? 0))
  test('der Höchstbetrag für Betreuung gilt je Kind, jeder bekommt die Hälfte (BMF 14.3.2012, Rn. 27)', () => {
    expect(sums({ childcare: e(12_000) }, '§ 10 Abs. 1 Nr. 5 EStG')).toEqual([e(2_400), e(2_400)])
    // 2024: two thirds, at most 4,000
    expect(sums({ childcare: e(12_000) }, '§ 10 Abs. 1 Nr. 5 EStG', {}, 2024)).toEqual([e(2_000), e(2_000)])
    expect(sums({ childcare: e(12_000), state: 'PL' }, '§ 10 Abs. 1 Nr. 5 EStG')).toEqual([e(1_800), e(1_800)])
  })
  test('auch der für Schulgeld, je Elternpaar nur einmal (§ 10 Abs. 1 Nr. 9 Satz 5 EStG)', () => {
    expect(sums({ schoolFees: e(40_000) }, '§ 10 Abs. 1 Nr. 9 EStG')).toEqual([e(2_500), e(2_500)])
  })
  test('der Hinweis sagt, was früher falsch war, und nur dort', () => {
    expect(apart({ childcare: e(12_000) }).text).toContain('Früher hat das Programm ihn zweimal angesetzt')
    for (const values of [{ childcare: e(6_000) }, { schoolFees: e(16_666) }] as Values[]) expect(apart(values).text).not.toContain('zweimal')
    expect(apart({ childcare: e(12_000) }, {}, 2027).text).not.toContain('Früher')
  })
  test('unter dem Höchstbetrag bleibt es bei der Hälfte der Kosten', () => {
    expect(sums({ childcare: e(5_000), schoolFees: e(10_000) }, '§ 10 Abs. 1 Nr. 5 EStG')).toEqual([e(2_000), e(2_000)])
    expect(sums({ childcare: e(5_000), schoolFees: e(10_000) }, '§ 10 Abs. 1 Nr. 9 EStG')).toEqual([e(1_500), e(1_500)])
  })
  test('Ehepartner im Ausland: ganzer Freibetrag und ganze Ausgaben bei dem, der hier wohnt (§ 32 Abs. 6 Satz 3 Nr. 1 EStG)', () => {
    const child = { state: 'TR', share: 'full', childcare: e(12_000), schoolFees: e(40_000) }
    const law = '§ 31, § 32 Abs. 6 EStG'
    expect(sums(child, law)[0]).toBe(e(2_400))
    expect(apart(child).text).toContain('Ehepartner nicht unbeschränkt steuerpflichtig')
    expect(sums(child, law, { spouseAbroad: true })).toEqual([e(4_800), 0])
    expect(sums(child, '§ 10 Abs. 1 Nr. 5 EStG', { spouseAbroad: true })).toEqual([e(2_400), 0])
    expect(sums(child, '§ 10 Abs. 1 Nr. 9 EStG', { spouseAbroad: true })).toEqual([e(5_000), 0])
    expect(apart(child, { spouseAbroad: true }).text).not.toContain('Ehepartner nicht unbeschränkt steuerpflichtig')
    // Without the splitting tariff for a spouse abroad the comparison would mislead
    const data = { ...parents, couple: [{ id: '1', values: { assessment: 'single', spouseAbroad: true } }], ...profit(120_000), child: list({ ...ida, ...child }) }
    const r = readerOf(data, 2025)
    expect(optimise(r, household, 2025, estOutcome(r, household, 2025), '2026-05-01').map((x) => x.id)).not.toContain('assessment')
    // Filing together the switch is not asked for and counts nothing
    const joint = { ...data, couple: [{ id: '1', values: { assessment: 'joint', spouseAbroad: true } }] }
    expect(est(joint, 2025)).toEqual(est({ ...joint, couple: [{ id: '1', values: { assessment: 'joint' } }] }, 2025))
  })
})

describe('§ 1 Abs. 3 EStG: der Wohnsitzstaat kürzt den Grundfreibetrag', () => {
  const away = (values: Values): Data => ({ ...single, rental: list({ owner: 'A', rent: e(20_000) }), residence: [{ id: '1', values: { status: 'request', foreign: e(10_000), ...values } }] })
  test('ohne gewählten Staat rechnet das Programm ungekürzt und sagt es', () => {
    expect(est(away({ country: 'Türkei' }), 2025).incomeTax).toBe(e(2_860))
    expect(hints(away({ country: 'Türkei' }), 2025)).toContain('Wohnsitzstaat')
    // Half of 12,096 is less than 10,000
    expect(est(away({ state: 'TR' }), 2025).incomeTax).toBe(e(4_906))
    expect(hints(away({ state: 'TR' }), 2025)).not.toContain('Bitte den Wohnsitzstaat wählen')
  })
  test('das Textfeld gibt es auf Antrag nur noch, wo es aus früheren Jahren gefüllt ist', () => {
    const shown = (values: Values) => findGroup(estFormFor(away({})), 'residence')!.fields.filter((f) => ['country', 'state'].includes(f.id) && f.when!(values, { from: [], to: null })).map((f) => f.id)
    expect(shown({ status: 'request' })).toEqual(['state'])
    expect(shown({ status: 'request', country: 'Türkei' })).toEqual(['country', 'state'])
    expect(shown({ status: 'request', country: 'Türkei', state: 'TR' })).toEqual(['state'])
    expect(shown({ status: 'limited' })).toEqual(['country'])
  })
})

test('§ 24b EStG: Entlastung für Alleinerziehende verlangt das Kind im eigenen Haushalt', () => {
  const text = (values: Values) => hints({ ...single, ...profit(80_000), child: list({ ...ida, ...values }) }, 2026)
  expect(text({ state: 'TR', alone: 12 })).toContain('§ 24b')
  expect(text({ state: 'PL', alone: 12 })).toContain('§ 24b')
  expect(text({ state: 'TR' })).not.toContain('§ 24b')
  expect(text({ alone: 12 })).not.toContain('§ 24b')
  // The months in Germany can count
  expect(text({ state: 'TR', monthsThere: 6, alone: 6 })).not.toContain('§ 24b')
})

test('die Hinweise nennen Anteil und Schreiben und fragen nach der Familienleistung, einmal', () => {
  const at = (values: Values, year = 2027) => hints({ ...parents, child: list({ ...ida, ...values }) }, year)
  expect(at({ state: 'TR' })).toContain('zur Hälfte (Türkei, BMF 23.11.2026)')
  expect(at({ state: 'TR' })).toContain('§ 63 Abs. 1 Satz 6 EStG')
  expect(at({ state: 'TR', familyBenefit: 0 })).not.toContain('§ 63 Abs. 1 Satz 6 EStG')
  expect(at({ state: 'IQ' }, 2024)).toContain('zu einem Viertel (Irak, BMF 18.12.2023)')
  expect(at({ state: 'IQ' }, 2024)).toContain('Früher hat das Programm sie nicht gekürzt')
  expect(at({ state: 'PL' })).not.toContain('Polen')
  expect(at({ state: 'PL', childcare: e(5_000) })).toContain('zu drei Vierteln (Polen')
  expect(hints({ ...parents, support: list({ name: 'Oma', country: '3' }) })).toContain('Bitte den Staat wählen')
  expect(hints({ ...parents, support: list({ name: 'Oma', country: '3', state: 'PL' }) })).toContain('zu drei Vierteln (Polen')
})

test('ohne Angabe des Staats bleibt jede Erklärung, wie sie war', () => {
  for (const year of [2024, 2025, 2026, 2027] as const) {
    const child = { ...ida, childcare: e(9_000), degree: 50 }
    const plain = est({ ...parents, ...profit(90_000), child: list(child) }, year)
    expect(est({ ...parents, ...profit(90_000), child: list({ ...child, state: 'DE', familyBenefit: e(500) }) }, year)).toEqual(plain)
  }
})
