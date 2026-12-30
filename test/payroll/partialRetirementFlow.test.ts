/** Altersteilzeit on the pages: credit account, provision, early end, and nobody else's data. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { newPartialRetirement } from '../../src/core/payroll/partialRetirementKinds.ts'
import { addMovement, employee } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))

describe('partial retirement from the agreement to the early end', () => {
  test('one field in the record is enough; the end pays out what was worked in advance', async () => {
    const p = person(w.db, { record: { birthDate: '1964-03-10', parent: true } })
    const clientId = p.client.id
    const agreement = { ...newPartialRetirement('2026-02-01', '2027-08-01', '2029-01-31', 40), security: 'Bankbürgschaft' }
    await w.call('payroll.changePerson', { clientId, id: p.employeeId, validFrom: '2026-01-01', patch: { partialRetirement: agreement } })
    const [january, february, march] = ['2026-01', '2026-02', '2026-03'].map((m) => p.lock(m).slip)
    expect([january, february, march].map((s) => [s!.person.personGroup, s!.taxable.regular])).toEqual([['101', 4_000_00], ['103', 2_000_00], ['103', 2_000_00]])
    // Change to partial retirement: reasons 33 and 13 (Anlage 1 to the joint principles of DEÜV).
    expect(w.db.all<{ reason: string }>("SELECT reason FROM payNotices WHERE employeeId = ? AND start >= '2026-01-01' ORDER BY reason", [p.employeeId]).map((n) => n.reason)).toEqual(['13', '33'])

    const [row] = await w.call('payroll.retirements', { clientId, month: '2026-03' })
    expect(row).toMatchObject({ phase: 'Arbeitsphase', months: 2, credit: 4_000_00, unsecured: false, proofDue: '2026-02-01' })
    // 2,000 pay, 400 top-up and the employer's contributions for each month worked.
    expect(row.monthly).toBe(2_400_00 + march!.sv.employer)
    expect(row.provision).toMatchObject({ months: 18, earned: 2 * row.monthly })

    expect(await w.call('payroll.retirementEnd', { clientId, employeeId: p.employeeId, end: '2026-04-30' })).toMatchObject({ month: '2026-04', credit: 6_000_00 })
    await expect(w.call('payroll.retirementEnd', { clientId, employeeId: p.employeeId, end: '2026-03-31' })).rejects.toThrow('schon festgeschrieben')
    await w.call('payroll.endRetirement', { clientId, employeeId: p.employeeId, end: '2026-04-30', reason: 'agreement' })
    expect(employee(w.db, clientId, p.employeeId, '2026-04-30')).toMatchObject({ end: '2026-04-30', endReason: 'agreement', personGroup: '103' })
    expect(p.lock('2026-04').line('6052')!.amount).toBe(6_000_00)
    expect((await w.call('payroll.retirements', { clientId, month: '2026-04' }))[0]).toMatchObject({ credit: 0, provision: { earned: 0 } })
    for (const path of [`retirement/${p.employeeId}?month=2026-04`, 'retirement-provision?month=2026-03', 'retirement-provision?month=2026-03&format=xlsx']) expect([path, (await w.fetch(`payroll/${clientId}/${path}`)).status]).toEqual([path, 200])

  })
  test('an allowance paid now and then is no regular pay: no top-up and no extra pension contributions on it (§ 6 Abs. 1 Satz 2 AltTZG)', async () => {
    const p = person(w.db, { record: { birthDate: '1964-03-10', parent: true, partialRetirement: newPartialRetirement('2026-01-01', '2027-08-01', '2029-01-31', 40) } })
    const extra = (month: string) => p.lock(month, [{ nr: '1320', quantity: null, amount: 100_00, rate: null }])
    const of = ({ slip, line }: ReturnType<typeof extra>) => [slip.sv.regular, line('6050')!.amount, slip.partialRetirement!.extraBase]
    // 20 and 80 percent of 2,000; the 100 bear the ordinary contributions.
    for (const m of ['2026-01', '2026-02', '2026-03']) expect(of(extra(m))).toEqual([2_100_00, 400_00, 1_600_00])
    // Paid in each of the three months before, it has become regular (circular of 2 November 2010, 2.2).
    expect(of(extra('2026-04'))).toEqual([2_100_00, 420_00, 1_680_00])
    expect(of(p.lock('2026-05'))).toEqual([2_000_00, 400_00, 1_600_00])
  })
  test('death in the leave phase: half a month by calendar days, the rest of the credit with the contributions of the room left', async () => {
    const carried = { credit: 36_000_00, health: 50_000_00, unemployment: 90_000_00, pension: 7_000_00 }
    const p = person(w.db, { record: { birthDate: '1962-03-10', parent: true, partialRetirement: { ...newPartialRetirement('2024-07-01', '2026-01-01', '2027-06-30', 40), carried } } })
    const clientId = p.client.id
    p.lock('2026-01')
    await w.call('payroll.endRetirement', { clientId, employeeId: p.employeeId, end: '2026-02-15', reason: 'death' })
    const { slip, line } = p.lock('2026-02')
    // 2,000 × 15 of 28 days; 36,000 less 2,000 and 1,071.43.
    expect([line('1095')!.amount, line('6052')!.amount]).toEqual([1_071_43, 32_928_57])
    // Pension: 7,000 and 20 % of the pay of both months (circular 3.8.2.1).
    const base = (branch: string) => slip.sv.lines.find((l) => l.credit && l.branch === branch)!.basis
    expect([base('kv'), base('rv')]).toEqual([32_928_57, 7_000_00 + 400_00 + 214_29])
    expect(slip.sv.lines.filter((l) => l.credit && l.branch === 'kv').map((l) => l.gruppe)).toEqual(['3000'])
  })
  test('the end moves to another month as long as it is not paid', async () => {
    const p = person(w.db, { record: { birthDate: '1964-03-10', parent: true, partialRetirement: newPartialRetirement('2026-02-01', '2027-08-01', '2029-01-31', 40) } })
    const of = { clientId: p.client.id, employeeId: p.employeeId }
    for (const m of ['2026-01', '2026-02']) p.lock(m)
    const paid = () => w.db.all<{ month: string }>("SELECT month FROM payMovements WHERE employeeId = ? AND nr = '6052' ORDER BY month", [p.employeeId]).map((m) => m.month)
    for (const end of ['2026-03-31', '2026-04-30']) await w.call('payroll.endRetirement', { ...of, end, reason: 'agreement' })
    expect(paid()).toEqual(['2026-04'])
    // Written before the month was part of the key, and paid since.
    w.db.run("UPDATE payMovements SET ref = 'retirement:' || employeeId WHERE employeeId = ?", [p.employeeId])
    p.lock('2026-03')
    p.lock('2026-04')
    expect(() => addMovement(w.db, p.client.id, { employeeId: p.employeeId, month: '2026-05', nr: '6052', amount: 1_00, ref: `retirement:${p.employeeId}` })).toThrow('April 2026 schon abgerechnet')
    expect(paid()).toEqual(['2026-04'])
  })
  test('extra pension contributions beside Krankengeld, where the agreement promises them: on their own line and in a report of their own (§ 163 Abs. 5 Satz 2 SGB VI)', async () => {
    const months = async (sickPension: boolean) => {
      const p = person(w.db, { record: { birthDate: '1964-03-10', parent: true, partialRetirement: { ...newPartialRetirement('2026-01-01', '2027-08-01', '2029-01-31', 40), sickPension } }, settings: { since: '2026-01' } })
      // Six weeks until 11 August, then Krankengeld for 20 days in August, all of September and 5 days in October.
      await w.call('hr.addAbsence', { clientId: p.client.id, employeeId: p.employeeId, kind: 'sick', start: '2026-07-01', end: '2026-10-05' })
      const slips = ['2026-07', '2026-08', '2026-09', '2026-10'].map((m) => p.lock(m).slip)
      const notices = w.db.all<{ reason: string; data: string }>("SELECT reason, data FROM payNotices WHERE employeeId = ? AND reason IN ('51', '56') ORDER BY reason", [p.employeeId]).map((n) => { const d = JSON.parse(n.data); return [n.reason, d.start, d.end, d.pay] })
      return { own: slips.map((s) => s.sv.lines.filter((l) => l.credit).map((l) => [l.branch, l.basis, l.arbeitnehmer, l.arbeitgeber])), notices }
    }
    // 80 percent of 2,000 for 30 days, twice 9.3 percent of it by the employer alone.
    const { own, notices } = await months(true)
    expect(own).toEqual([[], [['rv', 1_066_67, 0, 198_40]], [['rv', 1_600_00, 0, 297_60]], [['rv', 266_67, 0, 49_60]]])
    const without = await months(false)
    expect(without.own).toEqual([[], [], [], []])
    expect(notices.filter(([r]) => r === '51')).toEqual(without.notices)
    // 2,933.34 for the whole time.
    expect(notices.filter(([r]) => r === '56')).toEqual([['56', '2026-08-12', '2026-10-05', 2_933]])
  })
  test('nobody else sees or ends it', async () => {
    const p = person(w.db, { record: { birthDate: '1964-03-10', partialRetirement: newPartialRetirement('2026-02-01', '2027-08-01', '2029-01-31', 40) } })
    const other = person(w.db).client.id
    expect((await w.fetch(`payroll/${other}/retirement/${p.employeeId}?month=2026-04`)).status).toBe(404)
    await expect(w.call('payroll.endRetirement', { clientId: other, employeeId: p.employeeId, end: '2026-05-31', reason: 'agreement' })).rejects.toThrow('gibt es nicht')
  })
})
