import { afterEach, beforeAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import { sickEnds } from '../../src/core/payroll/gaps.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { addAbsence, cancelAbsence, changeAbsence } from '../../src/server/modules/hr/absences.ts'
import { levyClaims } from '../../src/server/modules/payroll/levies.ts'
import type { PayrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

let w: Awaited<ReturnType<typeof world>>
beforeAll(async () => void (w = await world()))
// Suggestions look back six months.
beforeEach(() => void setSystemTime(new Date('2026-05-04T10:00:00')))
afterEach(() => void setSystemTime())
const make = (record: Partial<RecordInput> = {}, settings: Partial<PayrollSettings> = {}) => {
  const p = person(w.db, { record: { salary: 3_000_00, ...record }, settings: { partial: 'calendar', ...settings } })
  return {
    ...p,
    sick: (start: string, end: string, illness?: string) => addAbsence(w.db, p.client, { employeeId: p.employeeId, kind: 'sick', start, end, illness }, { userId: 1, by: 'employer' }),
    page: () => w.call('payroll.requests', { clientId: p.client.id }),
    card: (id: number) => w.call('hr.absence', { clientId: p.client.id, id }),
  }
}

describe('the same illness has six weeks together (§ 3 Abs. 1 EFZG)', () => {
  test('ill from 5 January to 15 February and from 2 March: no pay in March, no levy claim, the certificate at once', async () => {
    const p = make({}, { u1Refund: { '67450665': 80 } })
    p.sick('2026-01-05', '2026-02-15', 'Rücken') // 42 days
    const again = p.sick('2026-03-02', '2026-04-30', 'rücken ')
    p.lock('2026-01')
    p.lock('2026-02')
    // 1 March is the only day with pay: 3,000 / 31.
    expect(p.lock('2026-03').slip.gross).toBe(96_77)
    expect(levyClaims(w.db, p.client, 2026).filter((c) => c.month === '2026-03')).toEqual([])
    expect((await p.page()).suggestions).toEqual([{ employeeId: p.employeeId, name: 'Kim Muster', kind: 'sick', start: '2026-03-02', end: '2026-04-30', reason: 'Krank seit 02.03.2026, Entgelt bis 01.03.2026' }])
    expect((await p.card(again)).sick).toMatchObject({ paidDays: 0, usedBefore: 42, insurerFrom: '2026-03-02' })
  })
  test('another illness, or six months without it, gives new six weeks; a change of the word reaches the pay', () => {
    const p = make()
    const first = p.sick('2026-01-05', '2026-02-15', 'Rücken')
    const second = p.sick('2026-03-02', '2026-04-30', 'Grippe')
    const ends = () => [...sickEnds({ start: '2024-01-01', week: [8, 8, 8, 8, 8, 0, 0] }, w.db.all("SELECT * FROM payAbsences WHERE clientId = ? ORDER BY start", [p.client.id])).values()]
    expect(ends()).toEqual(['2026-02-16', '2026-04-13'])
    changeAbsence(w.db, p.client, second, { illness: 'Rücken' }, 1)
    expect(ends()).toEqual(['2026-02-16', '2026-03-02'])
    // The first note is taken back: the second stands alone.
    cancelAbsence(w.db, p.client, first, { userId: 1, by: 'employer' })
    expect(ends()).toEqual(['2026-04-13'])
  })
  test('the employer says how long the pay goes on: not at all, or longer than the law; the fund refunds only what the law gives', () => {
    const none = make({ start: '2026-01-01' })
    addAbsence(w.db, none.client, { employeeId: none.employeeId, kind: 'sick', start: '2026-02-10', end: '2026-02-28', data: { pay: 'none' } }, { userId: 1, by: 'employer' })
    // 9 of 28 days: 3,000 x 9 / 28; Krankengeld from the first day, so 9 days of insurance.
    const february = none.lock('2026-02').slip
    expect([february.gross, february.days.sv]).toEqual([964_29, 9])

    // Two weeks of pay by contract in the first four weeks of the job: no refund, § 3 Abs. 3 EFZG gives nothing there.
    const early = make({ start: '2026-02-01' }, { u1Refund: { '67450665': 80 } })
    addAbsence(w.db, early.client, { employeeId: early.employeeId, kind: 'sick', start: '2026-02-02', end: '2026-02-20', data: { pay: 'until', paidUntil: '2026-02-15' } }, { userId: 1, by: 'employer' })
    const paid = early.lock('2026-02').slip
    expect([paid.gross, paid.days.sv]).toEqual([2_464_29, 23]) // 23 of 28 days, five go to the insurer
    expect(levyClaims(w.db, early.client, 2026).filter((c) => c.month === '2026-02')).toEqual([])

    // 1 January to 31 March, paid until 15 March; the law ends on 11 February.
    const long = make({}, { u1Refund: { '67450665': 80 } })
    addAbsence(w.db, long.client, { employeeId: long.employeeId, kind: 'sick', start: '2026-01-01', end: '2026-03-31', data: { pay: 'until', paidUntil: '2026-03-15' } }, { userId: 1, by: 'employer' })
    for (const m of ['2026-01', '2026-02', '2026-03']) long.lock(m)
    expect(levyClaims(w.db, long.client, 2026).map((c) => c.month).sort()).toEqual(['2026-01', '2026-02'])
  })
  test('a month an earlier version closed with full pay stays closed: the comparison shows it, the next run corrects it only when somebody says so', async () => {
    const p = make()
    p.sick('2026-01-05', '2026-02-15', 'Rücken')
    p.sick('2026-03-02', '2026-03-20', 'Rücken')
    const link = w.db.value<string>('SELECT sameRef FROM payAbsences WHERE clientId = ? LIMIT 1', [p.client.id])
    expect(link).toStartWith('leave:')
    // What such a version knew: two illnesses, each with six weeks of its own.
    w.db.run('UPDATE payAbsences SET sameRef = NULL WHERE clientId = ?', [p.client.id])
    p.lock('2026-01')
    p.lock('2026-02')
    expect(p.lock('2026-03').slip.gross).toBe(3_000_00)
    w.db.run('UPDATE payAbsences SET sameRef = ? WHERE clientId = ?', [link, p.client.id])
    w.db.run("UPDATE clients SET settings = json_remove(settings, '$.payrollProgram') WHERE id = ?", [p.client.id])
    const april = () => w.call('payroll.month', { clientId: p.client.id, month: '2026-04' })
    expect(await april()).toMatchObject({ updated: true, waiting: false, rows: [{ corrections: [] }] })
    const { people } = await w.call('payroll.recheck', { clientId: p.client.id, from: '2026-01' })
    expect(people).toMatchObject([{ employeeId: p.employeeId, months: [{ month: '2026-03' }] }])
    await w.call('payroll.finishRecheck', { clientId: p.client.id, from: '2026-01', employeeIds: [p.employeeId] })
    // 1 March and 21 to 31 March: 3,000 x 12 / 31.
    expect((await april()).rows[0].corrections).toMatchObject([{ month: '2026-03', gross: 1_161_29 - 3_000_00 }])
  })
  test('payroll never learns the name of the illness', () => {
    const p = make()
    p.sick('2026-01-05', '2026-01-09', 'Depression')
    p.sick('2026-03-02', '2026-03-06', 'Depression')
    expect(JSON.stringify(w.db.all('SELECT * FROM payAbsences WHERE clientId = ?', [p.client.id]))).not.toContain('epression')
  })
  test('a weekend between two notes does not give new six weeks (BAG 5 AZR 505/18), on the card and in the pay', async () => {
    const p = make()
    p.sick('2026-01-05', '2026-02-13', 'Grippe') // Friday
    const next = p.sick('2026-02-16', '2026-03-31', 'Rücken')
    p.lock('2026-01')
    expect(p.lock('2026-02').slip.gross).toBe(1_607_14) // 15 of 28 days
    expect((await p.card(next)).sick).toMatchObject({ paidDays: 0, insurerFrom: '2026-02-16' })
  })
})
