import { beforeAll, describe, expect, test } from 'bun:test'
import { addDays, addMonths, endOfMonth, today, weekday, year } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { absences as payAbsences } from '../../src/server/modules/payroll/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { signIn, staffMember } from './helpers.ts'

/** The first Monday at least `days` from today, away from the public holidays at the turn of the year. */
const monday = (days: number) => {
  let d = addDays(today(), days)
  while (weekday(d) !== 1 || ['12-2', '12-3', '01-0'].includes(d.slice(5, 9))) d = addDays(d, 1)
  return d
}

let w: World
let client: Client
let lea: number
let me: ReturnType<typeof signIn>
beforeAll(async () => {
  w = await world()
  client = testClient(w.db)
  lea = staffMember(w, client)
  me = signIn(w, 'employee', { client, employeeId: lea })
})

describe('vacation', () => {
  test('request, approval, payroll, taking back', async () => {
    const start = monday(20)
    const { id } = await me.call('hr.myRequest', { kind: 'vacation', start, end: addDays(start, 4), halfEnd: true })
    expect((await me.call('hr.myLeave')).entries[0]).toMatchObject({ status: 'requested', days: 4.5 })
    expect(payAbsences(w.db, client.id)).toHaveLength(0)
    const { requests } = await w.call('hr.today', { clientId: client.id })
    expect(requests.leave).toMatchObject([{ id, label: 'Urlaub' }])

    await w.call('hr.decideAbsence', { clientId: client.id, id, approve: true })
    expect(payAbsences(w.db, client.id)).toMatchObject([{ kind: 'vacation', days: 4.5, start }])
    await expect(w.call('hr.decideAbsence', { clientId: client.id, id, approve: true })).rejects.toThrow('schon entschieden')

    // Approved: the employee can only ask for it.
    expect((await me.call('hr.myCancel', { id })).result).toBe('asked')
    await w.call('hr.decideAbsence', { clientId: client.id, id, approve: true })
    expect(payAbsences(w.db, client.id)).toHaveLength(0)
  })
  test('a refusal needs a reason, more than the entitlement is refused', async () => {
    const start = monday(30)
    const { id } = await me.call('hr.myRequest', { kind: 'vacation', start, end: start })
    await expect(w.call('hr.decideAbsence', { clientId: client.id, id, approve: false })).rejects.toThrow('Grund')
    await w.call('hr.decideAbsence', { clientId: client.id, id, approve: false, reason: 'Inventur' })
    const next = `${year(today()) + 1}-02-01`
    await expect(me.call('hr.myRequest', { kind: 'vacation', start: next, end: addDays(next, 90) })).rejects.toThrow('reicht Ihr Urlaub')
  })
  test('overlapping entries are refused', async () => {
    const start = monday(40)
    await w.call('hr.addAbsence', { clientId: client.id, employeeId: lea, kind: 'special', start, end: start })
    await expect(me.call('hr.myRequest', { kind: 'vacation', start, end: addDays(start, 1) })).rejects.toThrow()
  })
  test('what only the employer enters is refused', async () => {
    await expect(me.call('hr.myRequest', { kind: 'maternity', start: today(), end: today() })).rejects.toThrow()
  })
  test('days follow the setting for 24 and 31 December', async () => {
    let eve = `${year(today()) + 1}-12-24`
    while (weekday(eve) > 5) eve = `${year(eve) + 1}-12-24`
    const { id } = await w.call('hr.addAbsence', { clientId: client.id, employeeId: lea, kind: 'vacation', start: eve, end: eve })
    const days = async () => (await w.call('hr.absence', { clientId: client.id, id })).days
    expect(await days()).toBe(1)
    const settings = await w.call('hr.hrSettings', { clientId: client.id })
    await w.call('hr.saveHrSettings', { clientId: client.id, settings: { ...settings, eve: 0.5 } })
    expect(await days()).toBe(0.5)
    expect((await me.call('hr.myLeave')).entries.find((a: { id: number }) => a.id === id)?.days).toBe(0.5)
    await w.call('hr.saveHrSettings', { clientId: client.id, settings })
    await w.call('hr.cancelAbsence', { clientId: client.id, id, reason: 'Test' })
  })
  test('notice about unused leave is recorded and printed', async () => {
    const y = year(today())
    await w.call('hr.informLeave', { clientId: client.id, year: y, employeeIds: [lea], date: today() })
    const [line] = await w.call('hr.leaveAccounts', { clientId: client.id, year: y })
    expect(line.informedAt).toBe(today())
    const file = await w.fetch(`hr/leave-notice/${client.id}/${lea}/${y}`)
    expect(new TextDecoder().decode((await file.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
  })
})

describe('sickness', () => {
  test('counts at once, gives vacation back, asks for the certificate', async () => {
    const start = monday(50)
    await w.call('hr.addAbsence', { clientId: client.id, employeeId: lea, kind: 'vacation', start, end: addDays(start, 4) })
    const id = (await w.call('hr.addAbsence', { clientId: client.id, employeeId: lea, kind: 'sick', start: addDays(start, 2), end: addDays(start, 4), certificate: 'received' })).id
    const { entries } = await w.call('hr.absences', { clientId: client.id, from: start, to: addDays(start, 6) })
    expect(entries.find((e: { kind: string }) => e.kind === 'vacation').days).toBe(2)
    expect((await w.call('hr.absence', { clientId: client.id, id })).sick.paidDays).toBeGreaterThan(0)
  })
  test('the employee reports it and extends it', async () => {
    const { id } = await me.call('hr.myRequest', { kind: 'sick', start: today(), end: today() })
    await me.call('hr.mySickUpdate', { id, end: addDays(today(), 3), certificate: true })
    const a = await w.call('hr.absence', { clientId: client.id, id })
    expect(a).toMatchObject({ status: 'approved', end: addDays(today(), 3), certificate: 'asked' })
  })
  test('the employee says when, what and whether there is a certificate; who pays and what is asked of the insurer is for the employer', async () => {
    const uwe = staffMember(w, client, { firstName: 'Uwe' })
    const own = signIn(w, 'employee', { client, employeeId: uwe })
    const start = monday(90)
    const stored = (id: number) => JSON.parse(w.db.value<string>('SELECT data FROM hrAbsences WHERE id = ?', [id])!)
    const { id } = await own.call('hr.myRequest', { kind: 'sick', start, end: addDays(start, 4), certificate: 'received', data: { cause: 'donation', reported: false, certifiedUntil: '2020-01-01', pay: 'until', paidUntil: '2030-01-01', partTime: true } as never })
    expect(stored(id)).toEqual({})
    expect(payAbsences(w.db, client.id, { employeeId: uwe })).toMatchObject([{ kind: 'sick', cause: null, paidUntil: null }])
    const child = await own.call('hr.myRequest', { kind: 'childSick', start: addDays(start, 7), end: addDays(start, 8), data: { child: 'Mia', alone: true, cause: 'accident' } as never })
    expect(stored(child.id)).toEqual({ child: 'Mia', alone: true })
    // The day of the request decides whether it was in time: it is today, whatever the person says.
    const leave = await own.call('hr.myRequest', { kind: 'parental', start: addDays(start, 70), end: addDays(start, 130), data: { childBorn: addDays(start, 10), asked: '2020-01-01', cut: true, partTime: true } as never })
    expect(stored(leave.id)).toEqual({ childBorn: addDays(start, 10), asked: today() })
  })
})

describe('rights', () => {
  test('nobody reads or changes the data of somebody else', async () => {
    const other = testClient(w.db)
    const secondId = staffMember(w, client, { firstName: 'Tom' })
    const second = signIn(w, 'employee', { client, employeeId: secondId })
    const start = monday(60)
    const { id } = await me.call('hr.myRequest', { kind: 'vacation', start, end: start })

    expect((await second.call('hr.myLeave')).entries).toHaveLength(0)
    await expect(second.call('hr.myLeave', { job: lea })).rejects.toThrow('gibt es nicht')
    await expect(second.call('hr.myCancel', { id })).rejects.toThrow('gibt es nicht')
    await expect(second.call('hr.today', { clientId: client.id })).rejects.toThrow('Recht')
    await expect(second.call('hr.decideAbsence', { clientId: client.id, id, approve: true })).rejects.toThrow('Recht')

    const boss = signIn(w, 'client', { client, perms: { lohn: 'write' } })
    await boss.call('hr.decideAbsence', { clientId: client.id, id, approve: true })
    await expect(boss.call('hr.today', { clientId: other.id })).rejects.toThrow('Recht')
    await expect(w.call('hr.absence', { clientId: other.id, id })).rejects.toThrow('gibt es nicht')
    await expect(w.call('hr.addAbsence', { clientId: other.id, employeeId: lea, kind: 'sick', start, end: start })).rejects.toThrow('gibt es nicht')

    const reader = signIn(w, 'client', { client, perms: { lohn: 'read' } })
    await reader.call('hr.today', { clientId: client.id })
    await expect(reader.call('hr.cancelAbsence', { clientId: client.id, id })).rejects.toThrow('Recht')
    const accountant = signIn(w, 'client', { client, perms: { rewe: 'write', belege: 'write' } })
    await expect(accountant.call('hr.today', { clientId: client.id })).rejects.toThrow('Recht')
    expect((await accountant.fetch(`hr/leave-notice/${client.id}/${lea}/${year(today())}`)).status).toBe(403)
  })
  test('colleagues see that somebody is away, not why', async () => {
    const third = staffMember(w, client, { firstName: 'Ida' })
    const { team } = await signIn(w, 'employee', { client, employeeId: third }).call('hr.myLeave')
    expect(team.length).toBeGreaterThan(0)
    expect(Object.keys(team[0]).sort()).toEqual(['end', 'id', 'name', 'start'])
  })
})

describe('changed data', () => {
  test('comes as a request and is stored from the day on', async () => {
    const from = endOfMonth(addMonths(today(), 1))
    await expect(me.call('hr.myChange', { patch: { iban: 'DE00 1234' }, validFrom: from })).rejects.toThrow('IBAN')
    const { id } = await me.call('hr.myChange', { patch: { street: 'Neue Gasse 3', iban: 'DE89 3704 0044 0532 0130 00' }, validFrom: today() })
    expect((await me.call('hr.myData')).street).toBeNull()
    await w.call('hr.decideChange', { clientId: client.id, id, accept: true })
    expect(await me.call('hr.myData')).toMatchObject({ street: 'Neue Gasse 3', iban: 'DE89370400440532013000' })
  })
  test('fields that belong to the employer cannot be sent', async () => {
    await expect(me.call('hr.myChange', { patch: { salary: 900000 }, validFrom: today() })).rejects.toThrow('nichts geändert')
  })
})
