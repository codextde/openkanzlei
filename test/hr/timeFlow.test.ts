import { beforeAll, describe, expect, test } from 'bun:test'
import { addDays, addMonths, endOfMonth, startOfMonth, today, weekday } from '../../src/core/dates.ts'
import { getClient } from '../../src/server/access.ts'
import type { Client } from '../../src/server/module.ts'
import { person } from '../../src/server/modules/hr/people.ts'
import { clock, runningShift } from '../../src/server/modules/hr/times.ts'
import { movements } from '../../src/server/modules/payroll/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { person as payrollPerson } from '../payroll/locked.ts'
import { signIn, staffMember } from './helpers.ts'

let w: World
let client: Client
let lea: number
let me: ReturnType<typeof signIn>
const month = addMonths(startOfMonth(today()), -1).slice(0, 7)
/** A Tuesday to Thursday in the middle of last month. */
let day = `${month}-10`
while (weekday(day) !== 3) day = addDays(day, 1)

beforeAll(async () => {
  w = await world()
  client = testClient(w.db, { state: 'HE' })
  lea = staffMember(w, client, { payKind: 'hourly', salary: 1500, week: [0, 0, 8, 0, 0, 0, 0] })
  me = signIn(w, 'employee', { client, employeeId: lea })
  await w.call('hr.saveTimeProfile', { clientId: client.id, employeeId: lea, tracksTime: true, balanceFrom: `${month}-01`, balanceStart: 0 })
  await w.call('hr.saveHrSettings', { clientId: client.id, settings: { overtime: 'pay', supplements: true } })
})

describe('clock', () => {
  test('in, break, out with one tap each', () => {
    const p = person(w.db, client, lea)
    clock(w.db, p, 'in', me.userId, `${today()}T08:00`)
    expect(() => clock(w.db, p, 'in', me.userId, `${today()}T08:01`)).toThrow('schon eingestempelt')
    clock(w.db, p, 'pause', me.userId, `${today()}T12:00`)
    clock(w.db, p, 'resume', me.userId, `${today()}T12:45`)
    expect(clock(w.db, p, 'out', me.userId, `${today()}T16:45`)).toMatchObject({ minutes: 480, pause: 45, status: 'valid' })
    expect(runningShift(w.db, lea)).toBeNull()
  })
})

describe('month', () => {
  test('entry for the past waits for approval, then signature, approval, hours in payroll', async () => {
    const shift = { start: `${day}T08:00`, end: `${day}T17:00`, breakMinutes: 30 }
    expect((await me.call('hr.mySaveShift', shift)).proposed).toBe(true)
    await expect(me.call('hr.mySign', { month, signed: true })).rejects.toThrow('nicht entschieden')
    const [proposal] = await w.call('hr.timeProposals', { clientId: client.id })
    await w.call('hr.decideShift', { clientId: client.id, id: proposal.id, approve: true })
    expect((await me.call('hr.myTimes', { month })).worked).toBe(510)

    await me.call('hr.mySign', { month, signed: true })
    await expect(me.call('hr.mySaveShift', { ...shift, start: `${day}T18:00`, end: `${day}T19:00`, breakMinutes: 0 })).rejects.toThrow('unterschrieben')
    await w.call('hr.approveSheet', { clientId: client.id, employeeId: lea, month })
    // By the hour: the hours of the month replace the plan.
    expect(movements(w.db, client.id, month)).toMatchObject([{ employeeId: lea, quantity: 8.5, source: 'hr' }])
    expect((await me.fetch(`hr/me/sheet/${lea}/${month}`)).headers.get('content-type')).toBe('application/pdf')

    await w.call('hr.reopenSheet', { clientId: client.id, employeeId: lea, month, reason: 'Schicht fehlt' })
    expect(movements(w.db, client.id, month)).toHaveLength(0)
  })
  test('a month that is paid keeps its hours until it is approved again', async () => {
    const p = payrollPerson(w.db, { record: { payKind: 'hourly', salary: 2000, start: '2026-01-01', week: [0, 0, 8, 0, 0, 0, 0], contributionGroup: '1111' } })
    const of = { clientId: p.client.id, employeeId: p.employeeId }
    await w.call('hr.saveTimeProfile', { ...of, tracksTime: true, balanceFrom: '2026-01-01', balanceStart: 0 })
    await w.call('hr.saveHrSettings', { clientId: p.client.id, settings: { overtime: 'pay', supplements: true } })
    for (const d of ['07', '14', '21', '28']) await w.call('hr.saveShift', { ...of, start: `2026-01-${d}T08:00`, end: `2026-01-${d}T16:30`, breakMinutes: 30 })
    await w.call('hr.approveSheet', { ...of, month: '2026-01' })
    p.lock('2026-01')
    const paid = () => movements(w.db, p.client.id, '2026-01').map((m) => m.quantity)
    expect(paid()).toEqual([32])
    await w.call('hr.reopenSheet', { ...of, month: '2026-01', reason: 'Pause falsch' })
    expect(paid()).toEqual([32])
    await w.call('hr.saveShift', { ...of, start: '2026-01-28T17:00', end: '2026-01-28T18:00', breakMinutes: 0, reason: 'Nachgetragen' })
    await w.call('hr.approveSheet', { ...of, month: '2026-01' })
    expect(paid()).toEqual([33])
  })
  test('the employer corrects, the old entry stays in the history', async () => {
    const m = await w.call('hr.timeMonth', { clientId: client.id, employeeId: lea, month })
    const old = m.days.find((d: { date: string }) => d.date === day).shifts[0]
    await expect(w.call('hr.saveShift', { clientId: client.id, employeeId: lea, replaces: old.id, start: `${day}T07:00`, end: `${day}T17:00`, breakMinutes: 45 })).rejects.toThrow('warum')
    await w.call('hr.saveShift', { clientId: client.id, employeeId: lea, replaces: old.id, start: `${day}T07:00`, end: `${day}T17:00`, breakMinutes: 45, reason: 'Beginn vergessen' })
    const history = await w.call('hr.timeHistory', { clientId: client.id, employeeId: lea, day })
    expect(history.map((h: { status: string }) => h.status).sort()).toEqual(['replaced', 'valid'])
  })
  test('records after the minimum wage act as Excel and PDF', async () => {
    const query = `from=${month}-01&to=${endOfMonth(`${month}-01`)}`
    const sheet = await w.fetch(`hr/records/${client.id}?${query}&all=1`)
    expect(new Uint8Array(await sheet.arrayBuffer()).slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b]))
    expect((await w.fetch(`hr/records/${client.id}?${query}&all=1&format=pdf`)).status).toBe(200)
  })
  test('sundays and long days are pointed out', async () => {
    let sunday = `${month}-05`
    while (weekday(sunday) !== 7) sunday = addDays(sunday, 1)
    await w.call('hr.saveShift', { clientId: client.id, employeeId: lea, start: `${sunday}T07:00`, end: `${sunday}T19:00`, breakMinutes: 30 })
    const m = await w.call('hr.timeMonth', { clientId: client.id, employeeId: lea, month })
    const rules = m.days.find((d: { date: string }) => d.date === sunday).findings.map((f: { rule: string }) => f.rule)
    expect(rules).toContain('sunday')
    expect(rules).toContain('max')
    expect(m.supplements.sunday50).toBe(690)
  })
  test('nobody else sees or changes the times', async () => {
    const second = signIn(w, 'employee', { client, employeeId: staffMember(w, client) })
    const m = await w.call('hr.timeMonth', { clientId: client.id, employeeId: lea, month })
    const { id } = m.days.flatMap((d: { shifts: { id: number }[] }) => d.shifts)[0]
    await expect(second.call('hr.myRemoveShift', { id, reason: 'Test' })).rejects.toThrow('gibt es nicht')
    await expect(second.call('hr.mySaveShift', { replaces: id, start: `${day}T08:00`, end: `${day}T09:00`, reason: 'x' })).rejects.toThrow('gibt es nicht')
    expect((await second.fetch(`hr/me/sheet/${lea}/${month}`)).status).toBe(403)
    expect((await second.fetch(`hr/sheet/${client.id}/${lea}/${month}`)).status).toBe(403)
    const other = testClient(w.db)
    await expect(w.call('hr.saveShift', { clientId: other.id, employeeId: lea, start: `${day}T20:00`, end: `${day}T21:00` })).rejects.toThrow('gibt es nicht')
  })
})

test('settings of the client are kept', async () => {
  const s = await w.call('hr.hrSettings', { clientId: client.id })
  await w.call('hr.saveHrSettings', { clientId: client.id, settings: { ...s, eve: 0.5 } })
  expect((await w.call('hr.hrSettings', { clientId: client.id })).eve).toBe(0.5)
  expect(getClient(w.db, client.id).settings).toContain('"hr"')
})
