import { describe, expect, test } from 'bun:test'
import { keyProblem } from '../../src/core/payroll/keys.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { contributions } from '../../src/core/payroll/reports.ts'
import type { Slip } from '../../src/core/payroll/slip.ts'
import { getClient } from '../../src/server/access.ts'
import { receivingOffice } from '../../src/core/payroll/params.ts'
import { levyClaims } from '../../src/server/modules/payroll/levies.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { svItems } from '../../src/server/modules/payroll/svFiles.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

/** SVLFG in Kassel, TK for the levies. */
const LKK = '47069693'
const make = async (record: Partial<RecordInput>, settings = {}) => {
  const { db, call } = await world()
  return { db, call, p: person(db, { record: { insurer: LKK, parent: true, ...record }, settings: { levyInsurer: '15027365', companyNumber: '99000014', ...settings } }) }
}
const lines = (s: Slip) => Object.fromEntries(s.sv.lines.filter((l) => l.gesamt).map((l) => [l.gruppe, [l.arbeitnehmer, l.arbeitgeber]]))

describe('agricultural health insurance (KVLG 1989, § 1 AAG)', () => {
  test('a family member on the farm: the fund bills health and care insurance itself, no U1 and U2', async () => {
    const { db, p } = await make({ salary: 3_000_00, personGroup: '112', contributionGroup: '4111', family: true })
    const { slip } = p.lock('2026-01')
    // 18.6 % and 2.6 % in halves, 0.15 % insolvency levy.
    expect(lines(slip)).toEqual({ '0100': [279_00, 279_00], '0010': [39_00, 39_00], '0050': [0, 4_50] })
    expect([slip.sv.insurer, slip.subsidy.kv]).toEqual([LKK, 0])
    const items = svItems(db, getClient(db, p.client.id), '2026-01', '2026-01-28T08:00:00')
    expect(items.filter((x) => x.procedure === 'statement').map((x) => (x.record.values as Record<string, unknown>).beitrsa)).toEqual([1460])
  })
  test('another job of a member: no additional rate, and the levies go to the chosen insurer', async () => {
    const { p } = await make({ salary: 3_000_00, contributionGroup: '1111' })
    const { slip } = p.lock('2026-01')
    expect(lines(slip)).toMatchObject({ '1000': [219_00, 219_00], '0001': [54_00, 54_00] })
    expect(lines(slip).ZBP).toBeUndefined()
    const all = contributions([{ slip, before: null }])
    const tk = all.get('15027365')!
    // The levies of the TK in 2026.
    expect([Object.keys(tk).sort(), Object.keys(all.get(LKK)!)]).toEqual([['U1', 'U2'], expect.not.arrayContaining(['U1', 'U2'])])
  })
  test('the refund comes from the chosen insurer too, by its rate (§ 2 Abs. 1 AAG)', async () => {
    const { db, p } = await make({ salary: 3_000_00, contributionGroup: '1111' }, { u1Refund: { '15027365': 70 } })
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2026-03-02', end: '2026-03-06' })
    p.lock('2026-03')
    const client = getClient(db, p.client.id)
    // March has 22 working days: 3,000.00 × 5 / 22 = 681.82, 70 percent of it are 477.27.
    expect(levyClaims(db, client, 2026)).toMatchObject([{ insurerId: '15027365', percent: 70, refund: 477_27 }])
    expect(svItems(db, client, '2026-03', '2026-04-02T08:00:00').filter((i) => i.procedure === 'refund').map((i) => i.receiver)).toEqual([receivingOffice('15027365')])
  })
  test('a farmer with a job of at most 26 weeks: the firm alone pays half of the general rate', async () => {
    const { p } = await make({ salary: 3_000_00, personGroup: '114', contributionGroup: '5110' })
    expect(lines(p.lock('2026-01').slip)).toMatchObject({ '1000': [0, 219_00], '0100': [279_00, 279_00] })
  })
  test('a farmer with a lasting job: no health insurance from it and no subsidy', async () => {
    const { p } = await make({ salary: 3_000_00, personGroup: '113', contributionGroup: '0110' })
    const { slip } = p.lock('2026-01')
    expect([lines(slip)['1000'], lines(slip)['9000'], slip.subsidy]).toEqual([undefined, undefined, { kv: 0, pv: 0, fund: 0 }])
  })
  test('voluntary members: contribution class 20, the firm bears half', async () => {
    const { p } = await make({ salary: 7_000_00, contributionGroup: '9111' })
    // 2026: 941.64 and 209.25 with one child or proven parenthood.
    expect(lines(p.lock('2026-01').slip)).toMatchObject({ '9000': [470_82, 470_82], PVF: [104_62, 104_63] })
    const own = (await make({ salary: 7_000_00, contributionGroup: '0110', voluntary: { selfPays: true, health: 800_00 }, privateSickPay: false, parent: false })).p.lock('2026-01').slip
    expect([own.subsidy.kv, own.subsidy.pv]).toEqual([400_00, 104_63])
  })
  test('what is missing stops the run', async () => {
    const without = await make({ salary: 7_000_00, contributionGroup: '9111', privateSickPay: false })
    expect(() => without.p.lock('2026-01')).toThrow('Der Monatsbeitrag zur freiwilligen landwirtschaftlichen Krankenversicherung fehlt')
    const levies = await make({ salary: 3_000_00, contributionGroup: '1111' }, { levyInsurer: '' })
    expect(() => levies.p.lock('2026-01')).toThrow('nimmt keine Umlagen an')
    expect(payrollSettings(getClient(levies.db, levies.p.client.id)).levyInsurer).toBe('')
  })
  test('keys that belong together', () => {
    const say = (personGroup: string, contributionGroup: string, insurer: string | null = LKK) => keyProblem({ personGroup, contributionGroup, insurer })?.text ?? null
    expect([say('112', '4111'), say('102', '4111'), say('114', '5110'), say('113', '0110'), say('113', '1111', '67450665')]).toEqual([null, null, null, null, null])
    expect(say('112', '1111')).toContain('die 4')
    expect(say('101', '4111')).toContain('112')
    expect(say('112', '4110')).toContain('Pflegeversicherung')
    expect(say('114', '1111')).toContain('die 5')
    expect(say('112', '4111', '67450665')).toContain('landwirtschaftliche Krankenkasse')
  })
})
