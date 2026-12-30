import { beforeAll, describe, expect, test } from 'bun:test'
import { addDays, addMonths, today, year } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { employeeDocuments, movements } from '../../src/server/modules/payroll/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { person as payrollPerson } from '../payroll/locked.ts'
import { signIn, staffMember } from './helpers.ts'

let w: World
let client: Client
let other: Client
let lea: number
let ben: number
const y = year(today())
beforeAll(async () => {
  w = await world()
  client = testClient(w.db)
  other = testClient(w.db)
  lea = staffMember(w, client, { jobTitle: 'Tischlerin', department: 'Werkstatt', start: `${y - 2}-01-01` })
  ben = staffMember(w, client, { jobTitle: 'Tischler', department: 'Werkstatt', week: [4, 4, 4, 4, 4, 0, 0], salary: 150000, start: `${y - 2}-01-01` })
})
const call = <T = any>(name: string, input: object = {}) => w.call<T>(`hr.${name}`, { clientId: client.id, ...input })

describe('training', () => {
  test('yearly instruction (§ 4 DGUV Vorschrift 1): who is missing, valid, expired', async () => {
    const day = addMonths(today(), -13)
    const { courseId } = await call('addTraining', { course: 'Unterweisung Arbeitsschutz', employeeIds: [lea], day })
    let s = (await call('trainings')).standings
    expect(s.find((x: { employeeId: number }) => x.employeeId === lea)).toMatchObject({ state: 'expired', validUntil: addDays(addMonths(day, 12), -1) })
    expect(s.find((x: { employeeId: number }) => x.employeeId === ben)).toMatchObject({ state: 'missing' })
    expect((await call('reminders')).some((r: { kind: string; employeeId: number }) => r.kind === 'training' && r.employeeId === lea)).toBe(true)
    await call('addTraining', { course: 'unterweisung arbeitsschutz', employeeIds: [lea, ben], day: today() })
    s = (await call('trainings')).standings
    expect(s.map((x: { state: string }) => x.state)).toEqual(['valid', 'valid'])
    const pdf = await w.fetch(`hr/training/${client.id}/${courseId}/${today()}`)
    expect(new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
    await expect(call('removeCourse', { id: courseId })).rejects.toThrow('Nachweis')
    await expect(w.call('hr.addTraining', { clientId: other.id, course: 'Ersthelfer', employeeIds: [lea], day: today() })).rejects.toThrow('gibt es nicht')
  })
  test('a planned one counts after it took place', async () => {
    await call('addTraining', { course: 'CNC-Grundkurs', employeeIds: [ben], day: addDays(today(), 10) })
    const t = (await call('trainings')).list.find((x: { course: string }) => x.course === 'CNC-Grundkurs')
    expect(t.status).toBe('planned')
    await expect(call('finishTraining', { ids: [t.id] })).rejects.toThrow('erst am')
  })
})

describe('talks and targets', () => {
  const goals = [{ title: 'Reklamationen halbieren', measure: 'höchstens 6 im Jahr', due: null, weight: 60, achieved: null }, { title: 'Meisterkurs beginnen', measure: null, due: `${y}-10-01`, weight: 40, achieved: null }]
  test('minutes go into the file and to the employee', async () => {
    const { id } = await call('saveTalk', { id: null, employeeId: lea, kind: 'year', day: today(), review: 'Gutes Jahr', wishes: null, agreed: 'Meisterkurs', done: true })
    await call('talkPdf', { id, file: true, visible: true })
    expect(employeeDocuments(w.db, client.id, lea).map((d) => d.folder)).toEqual(['Gespräche und Ziele'])
    const me = signIn(w, 'employee', { client, employeeId: lea })
    expect((await me.call('hr.myPay')).files.map((f: { title: string }) => f.title)[0]).toStartWith('Jahresgespräch')
    await expect(call('removeTalk', { id })).rejects.toThrow('Personalakte')
    expect((await call('talks', { year: y })).find((e: { id: number }) => e.id === lea).due).toBe(addMonths(today(), 12))
    await expect(me.call('hr.talks', { clientId: client.id, year: y })).rejects.toThrow()
  })
  test('targets, result and bonus in payroll', async () => {
    await expect(call('saveGoals', { employeeId: lea, year: y, bonus: 200000, goals: [goals[0]] })).rejects.toThrow('statt 100 %')
    await call('saveGoals', { employeeId: lea, year: y, bonus: 200000, goals })
    const month = today().slice(0, 7)
    await expect(call('payGoals', { employeeId: lea, year: y, month })).rejects.toThrow('alle Ziele bewerten')
    await call('saveGoals', { employeeId: lea, year: y, bonus: 200000, goals: [{ ...goals[0]!, achieved: 100 }, { ...goals[1]!, achieved: 50 }] })
    expect((await call('payGoals', { employeeId: lea, year: y, month })).amount).toBe(160000)
    expect(movements(w.db, client.id, month, lea)).toMatchObject([{ nr: '2030', amount: 160000, source: 'hr' }])
    await expect(call('saveGoals', { employeeId: lea, year: y, bonus: 0, goals: [] })).rejects.toThrow('schon beim Lohn')
    await call('payGoals', { employeeId: lea, year: y, month: null })
    expect(movements(w.db, client.id, month, lea)).toHaveLength(0)
    expect((await call('goalsPdf', { employeeId: lea, year: y, file: false })).pdf.length).toBeGreaterThan(1000)
  })
  test('a bonus that is paid stays in its month', async () => {
    const p = payrollPerson(w.db)
    const of = { clientId: p.client.id, employeeId: p.employeeId, year: 2026 }
    await w.call('hr.saveGoals', { ...of, bonus: 100000, goals: [{ title: 'Meisterkurs', measure: null, due: null, weight: 100, achieved: 100 }] })
    await w.call('hr.payGoals', { ...of, month: '2026-01' })
    p.lock('2026-01')
    await expect(w.call('hr.payGoals', { ...of, month: '2026-02' })).rejects.toThrow('schon abgerechnet')
    expect(movements(w.db, p.client.id, '2026-01')).toMatchObject([{ nr: '2030', amount: 100000 }])
  })
  test('the day of the agreement stays when results come in, and goes when the targets change', async () => {
    const goals = [{ title: 'Reklamationen halbieren', measure: null, due: null, weight: 100, achieved: null as number | null }]
    const agreed = async () => (await call('talkFile', { employeeId: ben, year: y })).bonus.agreedAt
    await call('saveGoals', { employeeId: ben, year: y, bonus: 50000, goals })
    expect(await agreed()).toBeNull()
    await call('goalsPdf', { employeeId: ben, year: y, file: true })
    expect(await agreed()).toBe(today())
    await call('saveGoals', { employeeId: ben, year: y, bonus: 50000, goals: [{ ...goals[0]!, achieved: 80 }] })
    expect(await agreed()).toBe(today())
    await call('saveGoals', { employeeId: ben, year: y, bonus: 60000, goals: [{ ...goals[0]!, achieved: 80 }] })
    expect(await agreed()).toBeNull()
  })
})

describe('staff plan', () => {
  test('starts from the people, plan and people agree', async () => {
    await call('startStaffPlan')
    const plan = await call('staffPlan', { year: y })
    expect(plan.positions.map((p: { title: string; fte: number; now: number }) => [p.title, p.fte, p.now])).toEqual([['Tischler', 0.5, 0.5], ['Tischlerin', 1, 1]])
    expect(plan.others).toHaveLength(0)
    // 3,000 a month, nothing locked yet: the usual 21 % on top.
    expect(plan.positions[1]).toMatchObject({ planned: 43_560_00, forecast: 43_560_00, actual: 0 })
  })
  test('the employer share comes from each person\'s own payroll, not from an average', async () => {
    const c = testClient(w.db)
    const chief = staffMember(w, c, { jobTitle: 'Geschäftsführer', salary: 600000, start: `${y}-01-01` })
    const joiner = staffMember(w, c, { jobTitle: 'Tischler', salary: 300000, start: `${y}-01-01` })
    const runId = w.db.insert('payRuns', { clientId: c.id, month: `${y}-01`, status: 'locked', payDate: `${y}-01-31`, approvedAt: `${y}-01-25` })
    for (const [employeeId, gross, cost] of [[chief, 600000, 600000], [joiner, 300000, 369000]] as const) w.db.insert('payslips', { runId, clientId: c.id, employeeId, month: `${y}-01`, payMonth: `${y}-01`, gross, tax: 0, social: 0, net: gross, payout: gross, cost, data: '{}' })
    await w.call('hr.startStaffPlan', { clientId: c.id })
    const plan = await w.call('hr.staffPlan', { clientId: c.id, year: y })
    // 12 x 6,000 without a share; 12 x 3,000 plus 23 %.
    expect(plan.positions.map((p: { extra: number; planned: number; forecast: number; actual: number }) => [p.extra, p.planned, p.forecast, p.actual])).toEqual([[0, 72_000_00, 72_000_00, 6_000_00], [23, 44_280_00, 44_280_00, 3_690_00]])
  })
  test('an open position shows in the chart; no circles', async () => {
    await call('savePosition', { id: null, title: 'Monteur', department: 'Montage', managerId: lea, fte: 2, salary: 320000, extra: 21 })
    await call('saveManager', { employeeIds: [ben], managerId: lea })
    await expect(call('saveManager', { employeeIds: [lea], managerId: ben })).rejects.toThrow('Kreis')
    const chart = await call('orgChart')
    expect(chart.open).toMatchObject([{ title: 'Monteur', fte: 2, managerId: lea }])
    expect(chart.people.find((p: { id: number }) => p.id === ben).managerId).toBe(lea)
    const foreign = chart.open[0].id
    await expect(w.call('hr.removePosition', { clientId: other.id, id: foreign })).rejects.toThrow('gibt es nicht')
    await expect(w.call('hr.saveManager', { clientId: other.id, employeeIds: [ben], managerId: null })).rejects.toThrow('gibt es nicht')
  })
})
