/** After an update closed months stay as they are. The program shows what it would calculate today, and corrects only what the user picks. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { newPensionAnswer, newPensionPart } from '../../src/core/payroll/pensionKinds.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import type { Slip } from '../../src/core/payroll/slip.ts'
import { standardWageType } from '../../src/core/payroll/wagetypes.ts'
import { sameFigures } from '../../src/server/modules/payroll/compute.ts'
import { approveRun, lockRun } from '../../src/server/modules/payroll/run.ts'
import { payrollSchema } from '../../src/server/modules/payroll/schema.ts'
import { addMovement, changeEmployee, createEmployee } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))

const pension = { cover: 'compulsory' as const, list: [{ ...newPensionPart('2026-01-01', 'BR-1'), amount: 1_000_00, firstMonth: 1_000_00, answer: { ...newPensionAnswer(), allowance: 'no' as const } }] }
/** The state left by a version that took "no allowance" for a single pension literally: 14.6 % and 2.99 % of 1,000.00 instead of 802.25. */
function closedBefore() {
  const p = person(w.db, { record: { kind: 'companyPension', personGroup: '', contributionGroup: '0000', birthDate: '1958-04-02', parent: true, salary: 0, start: '2026-01-01', taxClass: 3, pension } })
  for (const month of ['2026-05', '2026-06']) {
    const run = approveRun(w.db, p.client, month)
    const row = w.db.one<{ id: number; data: string }>('SELECT id, data FROM payslips WHERE employeeId = ? AND month = ?', [p.employeeId, month])!
    const slip = JSON.parse(row.data) as Slip
    const more = { kv: 146_00 - 117_13, kvZusatz: 29_90 - 23_99 } as Record<string, number>
    for (const l of slip.sv.lines) if (more[l.branch]) for (const k of ['arbeitnehmer', 'gesamt'] as const) l[k] += more[l.branch]!
    for (const k of ['net', 'payout'] as const) slip[k] -= 34_78
    slip.sv.employee += 34_78
    w.db.update('payslips', row.id, { data: JSON.stringify(slip), net: slip.net, payout: slip.payout, social: slip.sv.employee })
    lockRun(w.db, p.client, run.id, null, true)
  }
  w.db.run("UPDATE clients SET settings = json_remove(settings, '$.payrollProgram') WHERE id = ?", [p.client.id])
  return { ...p, clientId: p.client.id }
}

describe('closed months after an update', () => {
  test('nothing changes by itself: the next month has no correction', async () => {
    const { clientId } = closedBefore()
    const next = await w.call('payroll.month', { clientId, month: '2026-07' })
    expect([next.updated, next.waiting, next.rows[0].corrections]).toEqual([true, false, []])
    await w.call('payroll.finishRecheck', { clientId, from: '2026-01', employeeIds: [] })
    expect(await w.call('payroll.month', { clientId, month: '2026-07' })).toMatchObject({ updated: false, waiting: false })
  })
  test('the comparison shows the difference, the next run pays it after approval', async () => {
    const { clientId, employeeId, lock } = closedBefore()
    const { people } = await w.call('payroll.recheck', { clientId, from: '2026-01' })
    expect(people).toMatchObject([{ employeeId, months: [{ month: '2026-05', social: -34_78, payout: 34_78, tax: 0 }, { month: '2026-06', social: -34_78, payout: 34_78 }] }])
    expect((await w.call('payroll.recheck', { clientId, from: '2026-06' })).people[0].months).toHaveLength(1)
    await w.call('payroll.finishRecheck', { clientId, from: '2026-01', employeeIds: [employeeId] })
    const next = await w.call('payroll.month', { clientId, month: '2026-07' })
    expect(next.updated).toBe(false)
    expect(next.rows[0].corrections.map((c: any) => [c.month, c.payout])).toEqual([['2026-05', 34_78], ['2026-06', 34_78]])
    // What is waiting anyway is not offered again.
    expect((await w.call('payroll.recheck', { clientId, from: '2026-01' })).people).toEqual([])
    lock('2026-07')
    expect(await w.call('payroll.month', { clientId, month: '2026-08' })).toMatchObject({ waiting: false, updated: false })
    expect((await w.call('payroll.recheck', { clientId, from: '2026-01' })).people).toEqual([])
  })
  test('a client that starts with this version is not asked', async () => {
    const p = person(w.db)
    p.lock('2026-01')
    expect((await w.call('payroll.month', { clientId: p.client.id, month: '2026-02' })).updated).toBe(false)
    await expect(w.call('payroll.finishRecheck', { clientId: p.client.id, from: '2026-01', employeeIds: [p.employeeId] })).rejects.toThrow('noch einmal prüfen')
  })
})

// Until 0.3.1 one-time pay charged to December had no health and care contributions when the person had become voluntary on 1 January (§ 23a Abs. 4 SGB IV).
test('health and care contributions of December that were missing are offered, and taken only when somebody wants them', async () => {
  const p = person(w.db, { record: { parent: true, salary: 7_000_00 } })
  changeEmployee(w.db, p.client.id, p.employeeId, { contributionGroup: '9111' }, { validFrom: '2026-01-01' })
  w.db.insert('payCarry', { employeeId: p.employeeId, clientId: p.client.id, year: 2025, data: JSON.stringify({ svDays: 360, counted: { kv: 64_800_00, pv: 64_800_00, rvAlv: 64_800_00 }, taxRegular: 64_800_00, taxOnce: 0, pensionTaxFree: 0, pensionSvFree: 0, lines: {} }) })
  addMovement(w.db, p.client.id, { employeeId: p.employeeId, month: '2026-01', nr: '2000', amount: 10_000_00 })
  const run = approveRun(w.db, p.client, '2026-01')
  const row = w.db.one<{ id: number; data: string }>('SELECT id, data FROM payslips WHERE runId = ?', [run.id])!
  const slip = JSON.parse(row.data) as Slip
  // 1,350 at 7.3, 1.3 and 1.8 percent for each side.
  const half = 98_55 + 17_55 + 24_30
  for (const l of slip.sv.lines) if (l.year === 2025 && ['kv', 'kvZusatz', 'pv'].includes(l.branch)) Object.assign(l, { basis: 0, basisArbeitnehmer: 0, arbeitnehmer: 0, arbeitgeber: 0, gesamt: 0 })
  Object.assign(slip.sv.once, { kv: 0, pv: 0 })
  slip.sv.employee -= half
  slip.sv.employer -= half
  slip.net += half
  slip.payout += half
  slip.cost -= half
  w.db.update('payslips', row.id, { data: JSON.stringify(slip), net: slip.net, payout: slip.payout, social: slip.sv.employee })
  lockRun(w.db, p.client, run.id, null, true)
  const clientId = p.client.id
  // Nothing by itself.
  expect((await w.call('payroll.month', { clientId, month: '2026-02' })).rows[0].corrections).toEqual([])
  expect((await w.call('payroll.recheck', { clientId, from: '2026-01' })).people).toMatchObject([{ employeeId: p.employeeId, months: [{ month: '2026-01', social: half, payout: -half, tax: 0 }] }])
  await w.call('payroll.finishRecheck', { clientId, from: '2026-01', employeeIds: [p.employeeId] })
  expect((await w.call('payroll.month', { clientId, month: '2026-02' })).rows[0].corrections.map((c: any) => [c.month, c.payout])).toEqual([['2026-01', -half]])
})

describe('what only looks different is no difference', () => {
  /** A month closed by the version before, whose slips were a little different. */
  function closed(record: Partial<RecordInput>, month: string, old: (slip: Slip) => void, entered: { nr: string; quantity?: number }[] = []) {
    const p = person(w.db, { record })
    for (const m of entered) addMovement(w.db, p.client.id, { employeeId: p.employeeId, month, ...m })
    const run = approveRun(w.db, p.client, month)
    const row = w.db.one<{ id: number; data: string }>('SELECT id, data FROM payslips WHERE runId = ?', [run.id])!
    const slip = JSON.parse(row.data) as Slip
    old(slip)
    w.db.update('payslips', row.id, { data: JSON.stringify(slip) })
    return { ...p, slip, lock: () => lockRun(w.db, p.client, run.id, null, true), people: async () => (await w.call('payroll.recheck', { clientId: p.client.id, from: '2026-01' })).people }
  }
  test('the mark on contributions the firm bears alone', async () => {
    const now = {} as { slip: Slip }
    const p = closed({}, '2026-07', (s) => {
      now.slip = structuredClone(s)
      for (const l of s.sv.lines) delete l.alone
    }, [{ nr: '6000', quantity: 40 }])
    expect(now.slip.sv.lines.some((l) => l.alone)).toBe(true)
    expect(sameFigures(p.slip, now.slip)).toBe(true)
    p.lock()
    expect(await p.people()).toEqual([])
  })
  test('a cent that moves between two contributions of one insurer', async () => {
    const p = closed({ salary: 7_000_00, contributionGroup: '9111' }, '2026-07', (s) => {
      for (const [branch, cent] of [['kv', 1], ['kvZusatz', -1]] as const) for (const k of ['arbeitnehmer', 'gesamt'] as const) s.sv.lines.find((l) => l.branch === branch)![k] += cent
    })
    p.lock()
    expect(await p.people()).toEqual([])
  })
  test('a voluntary payer after the last month: a slip of nothing but zeros is none', async () => {
    const p = person(w.db, { record: { salary: 7_000_00, contributionGroup: '9111', end: '2026-06-30', endReason: 'employee' } })
    p.lock('2026-06')
    createEmployee(w.db, p.client.id, { firstName: 'Ada', lastName: 'Zweite', birthDate: '1990-01-01', start: '2026-07-01', salary: 3_000_00, taxClass: 1, insurer: '67450665', sex: 'w', parent: true })
    p.lock('2026-07')
    expect((await w.call('payroll.recheck', { clientId: p.client.id, from: '2026-01' })).people).toEqual([])
  })
})

describe('benefits taxed at 30 percent (§ 37b EStG): one wage type became two', () => {
  const recurring = (p: { client: { id: number }; employeeId: number }, nr: string, months: string | null = null) => w.db.insert('payRecurring', { employeeId: p.employeeId, clientId: p.client.id, nr, amount: 50_00, start: '2026-01-01', months })
  const nrOf = (p: { employeeId: number }) => w.db.value<string>('SELECT nr FROM payRecurring WHERE employeeId = ?', [p.employeeId])
  const move = payrollSchema.find((s) => s.includes("'3071'"))!
  test('what comes every month moves to the new one, and closed months stay equal', async () => {
    const p = person(w.db, { settings: { u1: true } })
    recurring(p, '3071')
    const run = approveRun(w.db, p.client, '2026-07')
    const row = w.db.one<{ id: number; data: string }>('SELECT id, data FROM payslips WHERE runId = ?', [run.id])!
    w.db.update('payslips', row.id, { data: row.data.replace('"nr":"3071"', '"nr":"3070"') })
    lockRun(w.db, p.client, run.id, null, true)
    w.db.run("UPDATE payRecurring SET nr = '3070' WHERE employeeId = ?", [p.employeeId])
    w.db.raw.run(move)
    expect(nrOf(p)).toBe('3071')
    expect((await w.call('payroll.recheck', { clientId: p.client.id, from: '2026-01' })).people).toEqual([])
  })
  test('a gift once a year is one-time pay (§ 23a Abs. 1 SGB IV), and a wage type the client has changed keeps its rules', () => {
    const [once, own] = [person(w.db), person(w.db)]
    recurring(once, '3070', '12')
    recurring(own, '3070')
    w.db.insert('wageTypes', { clientId: own.client.id, nr: '3070', data: JSON.stringify({ ...standardWageType('3070'), name: 'Theaterkarten', sv: 'laufend' }) })
    w.db.raw.run(move)
    for (const p of [once, own]) expect(nrOf(p)).toBe('3070')
    expect(own.lock('2026-07').slip.sv.once.total).toBe(0)
  })
})
