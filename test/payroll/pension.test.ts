/** Company pensions: § 19 Abs. 2 EStG with the examples of the BMF letter of 19.08.2013, §§ 226, 229, 248 SGB V with those of the GKV-Spitzenverband (Verfahrensbeschreibung ZMV, 11.05.2023). */
import { describe, expect, test } from 'bun:test'
import { pensionAllowance, pensionContributions, pensionsOf } from '../../src/core/payroll/pension.ts'
import { newPension, type PensionAnswer, type PensionPart } from '../../src/core/payroll/pensionKinds.ts'
import { type RecordInput, zRecord } from '../../src/core/payroll/record.ts'

const pensioner = (part: Partial<PensionPart>, record: Partial<RecordInput> = {}) => {
  const start = part.start ?? '2026-03-01'
  return zRecord.parse({ firstName: 'Ruth', lastName: 'Muster', birthDate: '1959-05-20', start, kind: 'companyPension', ...record, pension: { ...newPension(start), list: [{ ...newPension(start).list[0]!, ...part }] } })
}

describe('Versorgungsfreibetrag', () => {
  test('H 39b.6 LStH 2026: 900 a month from March 2026, ten twelfths', () => {
    expect(pensionAllowance([{ year: 2026, base: 12 * 900_00, months: 10 }])).toEqual({ free: 800_00, extra: 240_00 })
  })
  test('Rz. 179: own pension of 2009 and a survivor pension of 2008, limits of the first year', () => {
    const own = { year: 2009, base: 12 * 400_00, months: 12 }
    const other = { year: 2008, base: 12 * 250_00, months: 12 }
    expect(pensionAllowance([own])).toEqual({ free: 1_613_00, extra: 756_00 })
    expect(pensionAllowance([other])).toEqual({ free: 1_056_00, extra: 792_00 })
    expect(pensionAllowance([own, other])).toEqual({ free: 2_640_00, extra: 792_00 })
  })
  test('Rz. 183: survivor pension for eight months and a death benefit without twelfths', () => {
    const running = { year: 2007, base: 12 * 1_200_00, months: 8 }
    const death = { year: 2007, base: 3_000_00, months: null }
    expect(pensionAllowance([running])).toEqual({ free: 1_840_00, extra: 552_00 })
    expect(pensionAllowance([death])).toEqual({ free: 1_104_00, extra: 828_00 })
    expect(pensionAllowance([running, death])).toEqual({ free: 2_760_00, extra: 828_00 })
  })
  test('H 19.9: death benefit of 4,000 in 2026; Rz. 185 example 1: 10,000 in 2012', () => {
    expect(pensionAllowance([{ year: 2026, base: 4_000_00, months: null }])).toEqual({ free: 512_00, extra: 288_00 })
    expect(pensionAllowance([{ year: 2012, base: 10_000_00, months: null }])).toEqual({ free: 2_160_00, extra: 648_00 })
  })
  test('an age pension counts from the 63rd birthday, for severely disabled people from the 60th (§ 19 Abs. 2 Satz 2 Nr. 2)', () => {
    // Rz. 185 example 2: paid since August 2012, 63 on 1 September 2015: the year of the start is 2015.
    const early = pensioner({ start: '2012-08-01', amount: 400_00, firstMonth: 400_00 }, { birthDate: '1952-09-02' })
    expect(pensionsOf(early, '2015-08')[0]!.year).toBeNull()
    expect(pensionsOf(early, '2015-09')[0]!.year).toBe(2015)
    expect(pensionsOf({ ...early, disability: { degree: 50, equal: false, until: null } }, '2015-08')[0]!.year).toBe(2012)
    expect(pensionsOf(pensioner({ start: '2012-08-01', kind: 'disability', amount: 400_00 }, { birthDate: '1970-01-01' }), '2015-08')[0]!.year).toBe(2012)
  })
  test('survivors take over the year of the deceased (Satz 7); the base is twelve first months and the extra pay (H 19.8)', () => {
    const e = pensioner({ kind: 'survivor', amount: 320_00, firstMonth: 300_00, extras: 400_00, taxYear: 2012 })
    expect(pensionsOf(e, '2026-07')[0]).toMatchObject({ year: 2012, base: 4_000_00 })
  })
})

test('§ 19 Abs. 2 Satz 2 Nr. 1 EStG: a civil servant does not wait for the 63rd birthday', () => {
  const own = { start: '2026-03-01', amount: 2_000_00, firstMonth: 2_000_00 }
  const young = { birthDate: '1970-05-05' }
  expect(pensionsOf(pensioner(own, young), '2026-04')[0]!.year).toBeNull()
  expect(pensionsOf(pensioner({ ...own, origin: 'official' }, young), '2026-04')[0]!.year).toBe(2026)
})

describe('contributions of the pensioner', () => {
  const answer = (a: Partial<PensionAnswer>): PensionAnswer => ({ duty: 'both', max: null, multiple: 'no', allowance: 'yes', allowanceAmount: 0, changes: true, ref: null, ...a })
  const given = { insurer: '67450665', cover: 'compulsory' as const, childless: false, children: 0, days: 30 }
  const bases = (amount: number, a: PensionAnswer | null, limits?: { limit: number; ceiling: number }) => {
    const r = pensionContributions({ ...given, month: '2026-07', parts: [{ ref: '1', amount, answer: a }], limits })
    return { kv: r.counted.kv, pv: r.counted.pv }
  }
  const y2023 = { limit: 169_75, ceiling: 4_987_50 }

  test('limit and allowance: a twentieth of the Bezugsgröße, 197.75 in 2026 (§ 226 Abs. 2 SGB V, § 57 Abs. 1 SGB XI)', () => {
    expect(bases(197_75, null)).toEqual({ kv: 0, pv: 0 })
    expect(bases(197_76, null)).toEqual({ kv: 1, pv: 197_76 })
    expect(bases(1_000_00, null)).toEqual({ kv: 802_25, pv: 1_000_00 })
  })
  test('example 1: several pensions, the insurer gives the allowance to one of them', () => {
    expect(bases(300_00, answer({ multiple: 'above', allowance: 'no' }), y2023)).toEqual({ kv: 300_00, pv: 300_00 })
  })
  test('example 2: a part of the allowance; own pension below the limit, all together above it', () => {
    expect(bases(60_00, answer({ multiple: 'above', allowance: 'part', allowanceAmount: 19_75 }), y2023)).toEqual({ kv: 40_25, pv: 60_00 })
    expect(bases(60_00, answer({ multiple: 'below' }), y2023)).toEqual({ kv: 0, pv: 0 })
  })
  test('example 5: the pension is smaller than the allowance', () => {
    expect(bases(100_00, answer({ multiple: 'above' }), y2023)).toEqual({ kv: 0, pv: 100_00 })
  })
  test('examples 6 and 7: the allowance comes off the whole pension before the maximum of the insurer', () => {
    expect(bases(5_450_00, answer({ multiple: 'above', max: 3_987_50 }), y2023)).toEqual({ kv: 3_987_50, pv: 3_987_50 })
    expect(bases(1_787_50, answer({ multiple: 'above', max: 1_687_50 }), y2023)).toEqual({ kv: 1_617_75, pv: 1_687_50 })
  })
  test('the pensioner bears the full rates; a new additional rate counts two months later (§ 248 Satz 3, § 250 SGB V)', () => {
    const lines = (month: string, own = {}) => Object.fromEntries(pensionContributions({ ...given, ...own, month, parts: [{ ref: '1', amount: 1_000_00, answer: null }] }).lines.map((l) => [l.gruppe, l.arbeitnehmer]))
    // AOK Baden-Württemberg: 2.6 % in 2025, 2.99 % from January 2026. Base 802.25.
    expect(lines('2026-02')).toEqual({ '1000': 117_13, ZBP: 20_86, '0001': 36_00 })
    expect(lines('2026-03')).toEqual({ '1000': 117_13, ZBP: 23_99, '0001': 36_00 })
    expect(lines('2026-03', { childless: true })['0001']).toBe(42_00)
    expect(lines('2026-03', { children: 3 })['0001']).toBe(31_00)
  })
  test('civil servants with Beihilfe pay half the care rate, some only health insurance (KENNZABF 3 and 4)', () => {
    const care = (duty: PensionAnswer['duty'], childless = false) => pensionContributions({ ...given, childless, month: '2026-07', parts: [{ ref: '1', amount: 1_000_00, answer: answer({ duty }) }] }).lines.find((l) => l.branch === 'pv')?.arbeitnehmer ?? 0
    expect(care('health')).toBe(0)
    expect(care('aid')).toBe(18_00)
    expect(care('aid', true)).toBe(24_00)
  })
  test('voluntary members pay themselves, private insurance has no contributions', () => {
    for (const cover of ['voluntary', 'private'] as const) expect(pensionContributions({ ...given, cover, month: '2026-07', parts: [{ ref: '1', amount: 1_000_00, answer: null }] }).lines).toEqual([])
  })
  test('a single pension keeps its allowance when the insurer says nothing about it or notes "no" beside "no other pension" (§ 226 Abs. 2 Satz 2 SGB V)', () => {
    // 300.00 less 197.75; 14.6 % and 2.99 % of 102.25.
    for (const allowance of ['yes', 'no'] as const) expect(bases(300_00, answer({ multiple: 'no', allowance }))).toEqual({ kv: 102_25, pv: 300_00 })
    expect(bases(300_00, answer({ multiple: 'above', allowance: 'no' }))).toEqual({ kv: 300_00, pv: 300_00 })
  })
  test('§ 226 Abs. 2 Satz 2 SGB V: a pension by law has the limit but no allowance', () => {
    const base = (amount: number) => pensionContributions({ ...given, month: '2026-07', parts: [{ ref: '1', amount, answer: answer({}), byLaw: true }] }).counted
    expect([base(190_00), base(300_00)]).toEqual([{ kv: 0, pv: 0 }, { kv: 300_00, pv: 300_00 }])
  })
  const two = (a: number, b: number, answers: (PensionAnswer | null)[] = [null, null]) => pensionContributions({ ...given, month: '2026-07', parts: [{ ref: 'A', amount: a, answer: answers[0]! }, { ref: 'B', amount: b, answer: answers[1]! }] }).counted
  test('several pensions get an allowance only after the insurer has shared it out (§ 202 Abs. 1 SGB V); together they still have one limit and one ceiling', () => {
    expect(two(300_00, 300_00)).toEqual({ kv: 600_00, pv: 600_00 })
    expect(two(90_00, 100_00)).toEqual({ kv: 0, pv: 0 })
    expect(two(120_00, 6_000_00)).toEqual({ kv: 5_812_50, pv: 5_812_50 })
    expect(two(300_00, 300_00, [answer({ multiple: 'above' }), answer({ multiple: 'above', allowance: 'no' })])).toEqual({ kv: 402_25, pv: 600_00 })
  })
  test('one allowance a month, also when the insurer calls both pensions the only one', () => {
    expect(two(300_00, 300_00, [answer({}), answer({})])).toEqual({ kv: 402_25, pv: 600_00 })
  })
})
