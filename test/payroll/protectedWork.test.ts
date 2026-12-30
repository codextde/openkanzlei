/** Workshops, facilities and Inklusionsbetriebe for people with disabilities, worked out by hand from the law. Bezugsgröße 2026: 3,955 a month, 80 percent 3,164, 20 percent 791. */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { openYears } from '../../src/server/modules/clients/index.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const settings = { since: '2026-01' }
const lines = (record: Partial<RecordInput>, once = 0) => {
  const { slip } = person(w.db, { record: { activityKey: '244122211', ...record }, settings }).lock('2026-05', once ? [{ nr: '2030', amount: once }] : [])
  return { slip, of: (branch: string) => slip.sv.lines.filter((l) => l.branch === branch).map((l) => [l.basis, l.arbeitnehmer, l.arbeitgeber]) }
}

describe('Inklusionsbetrieb after a workshop, person group 127 (§ 162 Nr. 2a, § 168 Abs. 1 Nr. 2a SGB VI)', () => {
  test('pension contributions from at least 80 percent of the Bezugsgröße, the firm bears the difference; the rest follows the pay', () => {
    const { slip, of } = lines({ personGroup: '127', salary: 2_130_00 })
    expect(of('rv')).toEqual([[2_130_00, 198_09, 198_09], [1_034_00, 0, 192_32]])
    expect(of('kv')).toEqual([[2_130_00, 155_49, 155_49]])
    expect(of('alv')).toEqual([[2_130_00, 27_69, 27_69]])
    expect([of('u1')[0]![0], of('u2')[0]![0], of('insolvenzgeld')[0]![0]]).toEqual([2_130_00, 2_130_00, 2_130_00])
    expect(slip.sv.employer).toBe(slip.sv.lines.filter((l) => !['u1', 'u2', 'insolvenzgeld'].includes(l.branch)).reduce((n, l) => n + l.arbeitgeber, 0))
  })
  test('one-time pay fills the least base first; above it nothing is added', () => {
    expect(lines({ personGroup: '127', salary: 2_130_00 }, 500_00).of('rv')).toEqual([[2_630_00, 244_59, 244_59], [534_00, 0, 99_32]])
    expect(lines({ personGroup: '127', salary: 3_200_00 }).of('rv')).toEqual([[3_200_00, 297_60, 297_60]])
  })
  test('in the Übergangsbereich the formulas leave the pension insurance alone; the notice has the least base and no mark', async () => {
    const p = person(w.db, { record: { personGroup: '127', salary: 1_990_00, start: '2026-01-01', end: '2026-01-31', activityKey: '244122211' }, settings })
    const { slip } = p.lock('2026-01')
    expect(slip.sv.lines.filter((l) => l.branch === 'rv').map((l) => [l.basis, l.arbeitnehmer])).toEqual([[1_990_00, 185_07], [1_174_00, 0]])
    // 2000 / (2000 - 603) x (1,990 - 603) = 1,985.68
    expect(slip.sv.lines.find((l) => l.branch === 'alv')).toMatchObject({ basisArbeitnehmer: 1_985_68, arbeitnehmer: 25_81 })
    // The levies follow the base of the pension insurance (§ 7 Abs. 2 AAG): the real pay.
    expect(slip.sv.lines.filter((l) => /^u[12]$/.test(l.branch)).map((l) => l.basis)).toEqual([1_990_00, 1_990_00])
    const notice = w.db.one<{ data: string }>("SELECT data FROM payNotices WHERE employeeId = ? AND reason IN ('30', '40')", [p.employeeId])
    expect(JSON.parse(notice!.data)).toMatchObject({ pay: 3_164, pensionPay: null, midijob: 0 })
  })
})

describe('workshop, person group 107 (§ 162 Nr. 2, § 168 Abs. 1 Nr. 2 SGB VI, § 235 Abs. 3, § 251 Abs. 2 SGB V)', () => {
  const at = (salary: number, more: Partial<RecordInput> = {}, once = 0) => lines({ personGroup: '107', contributionGroup: '1101', salary, ...more }, once)
  test('up to 20 percent of the Bezugsgröße the institution bears everything, with the average additional rate; the surcharge for the childless is the member\'s', () => {
    const { of } = at(480_00)
    expect(of('kv')).toEqual([[791_00, 0, 115_48]])
    expect(of('kvZusatz')).toEqual([[791_00, 0, 22_94]])
    expect(of('pv')).toEqual([[791_00, 4_75, 28_48]])
    expect(of('rv')).toEqual([[3_164_00, 0, 588_50]])
    expect([of('alv'), of('u1'), of('u2')]).toEqual([[], [], []])
    // The Insolvenzgeldumlage follows the real pay: 0.15 percent of 480.
    expect(of('insolvenzgeld')).toEqual([[480_00, 0, 72]])
    expect(at(480_00, { workshop: { surcharge: true } }).of('pv')).toEqual([[791_00, 0, 33_23]])
  })
  test('above it both share the contributions on the pay, and the institution adds the rest of the pension base', () => {
    const { of } = at(1_100_00)
    expect(of('kv')).toEqual([[1_100_00, 80_30, 80_30]])
    // AOK Baden-Württemberg 2.99 percent
    expect(of('kvZusatz')).toEqual([[1_100_00, 16_45, 16_45]])
    expect(of('rv')).toEqual([[1_100_00, 102_30, 102_30], [2_064_00, 0, 383_90]])
  })
  test('one-time pay above the 20 percent is shared, the average additional rate stays (§ 168 Abs. 2 SGB VI)', () => {
    const { of } = at(480_00, {}, 500_00)
    // 480 + 500 = 980, of it 189 above 791.
    expect(of('kv')).toEqual([[980_00, 13_80, 115_48 + 13_80]])
    expect(of('kvZusatz')).toEqual([[980_00, 2_74, 22_94 + 2_74]])
    expect(of('rv')).toEqual([[189_00, 17_58, 17_58], [2_975_00, 0, 553_36]])
  })
  test('a pension insurer that pays for the measure gets no contributions, but the report', () => {
    const { slip, of } = at(480_00, { workshop: { pensionCarrier: true } })
    expect(of('rv')).toEqual([[3_164_00, 0, 0]])
    expect(slip.how.rv!.join()).toContain('§ 176 Abs. 3 SGB VI')
  })
})

describe('one-time pay in January that belongs to December (§ 23a Abs. 4 SGB IV)', () => {
  /** On sick pay since New Year's Day: January has no SV day and no room. December had 480 or 1,990. */
  const january = (record: Partial<RecordInput>) => {
    const p = person(w.db, { record: { activityKey: '244122211', parent: true, ...record }, settings: { since: '2025-12' }, year: 2025 })
    openYears(w.db, '2026-01-02')
    setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2025-11-20', end: '2026-02-28' })
    p.lock('2025-12')
    const { slip } = p.lock('2026-01', [{ nr: '2030', amount: 300_00 }])
    return { slip, of: (branch: string) => slip.sv.lines.filter((l) => l.branch === branch && l.gesamt).map((l) => [l.year, l.basis, l.arbeitnehmer, l.arbeitgeber]) }
  }
  test('workshop: what lies above 20 percent of the Bezugsgröße is shared, with the average additional rate; the least base of the pension insurance covers the rest', () => {
    const { slip, of } = january({ personGroup: '107', contributionGroup: '1101', salary: 480_00 })
    // 480 + 300 - 749 = 31.00: 7.3, 1.25 and 1.8 percent each.
    expect([slip.sv.marchRule, of('kv'), of('kvZusatz'), of('pv')]).toEqual([true, [[2025, 31_00, 2_26, 2_26]], [[2025, 31_00, 39, 39]], [[2025, 31_00, 56, 56]]])
    // 0.15 percent of the 300 themselves.
    expect([of('rv'), of('insolvenzgeld')]).toEqual([[], [[2025, 300_00, 0, 45]]])
  })
  test('facility: nothing on top of its 20 percent', () => {
    const { of } = january({ personGroup: '111', contributionGroup: '1101', salary: 0 })
    expect([of('kv'), of('rv')]).toEqual([[], []])
  })
  test('Inklusionsbetrieb: like everybody, but 80 percent of the Bezugsgröße are paid already in the pension insurance', () => {
    const { of } = january({ personGroup: '127', contributionGroup: '1111', salary: 2_900_00 })
    // 2,996 less 2,900 leaves 204.00 of the 300.
    expect([of('kv').map((l) => l[1]), of('rv').map((l) => l[1]), of('alv').map((l) => l[1])]).toEqual([[300_00], [204_00], [300_00]])
  })
})

describe('facility that prepares for work, person group 111 (§ 162 Nr. 3 SGB VI, § 235 Abs. 1 SGB V, § 345 Nr. 1 SGB III)', () => {
  test('20 percent of the Bezugsgröße in every branch without any pay, all borne by the institution', () => {
    const { slip, of } = lines({ personGroup: '111', contributionGroup: '1111', salary: 0, parent: true })
    expect([of('kv'), of('kvZusatz'), of('pv'), of('rv'), of('alv')]).toEqual([[[791_00, 0, 115_48]], [[791_00, 0, 22_94]], [[791_00, 0, 28_48]], [[791_00, 0, 147_12]], [[791_00, 0, 20_56]]])
    expect([of('u1'), of('u2'), of('insolvenzgeld')]).toEqual([[], [], []])
    expect([slip.payout, slip.sv.employee]).toEqual([0, 0])
  })
  test('a training there: unemployment insurance from 1 percent', () => {
    expect(lines({ personGroup: '111', contributionGroup: '1111', salary: 0, parent: true, workshop: { training: true } }).of('alv')).toEqual([[39_55, 0, 1_02]])
  })
})
