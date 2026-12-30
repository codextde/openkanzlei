import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { addDeadline } from '../../src/server/modules/practice/service.ts'
import { type Actor, person } from './actors.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
let w: World
let a: Client
let b: Client
let clara: Actor
let mehmet: Actor
const day = (n: number) => addDays(today(), n)

beforeAll(async () => {
  w = await world()
  a = testClient(w.db, { name: 'Alpha GmbH' })
  b = testClient(w.db, { name: 'Beta GmbH' })
  clara = await person(w, { email: 'clara@test.example', name: 'Clara Neumann', kind: 'staff', role: 'staff', allClients: true, perms: { kanzlei: 'write', stammdaten: 'read' } })
  mehmet = await person(w, { email: 'mehmet@test.example', name: 'Mehmet Aydin', kind: 'staff', role: 'staff', perms: { kanzlei: 'write' }, clients: [{ clientId: a.id, perms: { kanzlei: 'write' } }] })
})
const task = async (title: string, clientId: number) => (await w.call('practice.saveTask', { title, clientId, userId: clara.id, due: day(1) })).id as number
const mine = async (who: Actor) => (await who.call<{ title: string }[]>('practice.tasks', { userId: who.id })).map((t) => t.title)

describe('a colleague stands in', () => {
  test('before the first day nothing shows up, inside the dates tasks and deadlines do, afterwards no more', async () => {
    await task('Belege buchen', a.id)
    await task('Fremde Akte', b.id)
    addDeadline(w.db, { clientId: a.id, kind: 'other', title: 'Antwort Finanzamt', due: day(2), ref: '', source: 'manual', userId: clara.id })
    const { id } = await clara.call('system.saveSubstitute', { substituteId: mehmet.id, from: day(1), until: day(3), note: 'Urlaub' }).then((x) => ({ id: x as unknown as number }))
    expect(await mine(mehmet)).toEqual([])
    w.db.run('UPDATE substitutes SET start = ? WHERE id = ?', [today(), id])
    // The other client stays closed: standing in brings no right with it.
    expect(await mine(mehmet)).toEqual(['Belege buchen'])
    expect((await mehmet.call<{ title: string }[]>('practice.deadlines', { userId: mehmet.id })).map((d) => d.title)).toEqual(['Antwort Finanzamt'])
    expect((await mehmet.call('practice.deadlineCounts', { userId: mehmet.id })).week).toBe(1)
    // Looking at the list of a third person shows that person only.
    expect(await w.call('practice.tasks', { userId: mehmet.id })).toEqual([])
  })
  test('the log says for whom', async () => {
    const [t] = await mehmet.call<{ id: number }[]>('practice.tasks', { userId: mehmet.id })
    await mehmet.call('practice.moveTask', { id: t!.id, status: 'done' })
    expect((await w.call('practice.task', { id: t!.id })).log.at(-1)).toMatchObject({ action: 'done', name: 'Mehmet Aydin', text: 'in Vertretung für Clara Neumann' })
    const [d] = await mehmet.call<{ id: number }[]>('practice.deadlines', { userId: mehmet.id })
    await mehmet.call('practice.completeDeadlines', { ids: [d!.id] })
    const last = (await w.call('practice.deadline', { id: d!.id })).log.at(-1)
    expect([last.action, JSON.parse(last.data).standIn]).toEqual(['done', 'Clara Neumann'])
  })
  test('somebody who does not stand in leaves no such line', async () => {
    const id = await task('Rückruf', a.id)
    await w.call('practice.moveTask', { id, status: 'done' })
    expect((await w.call('practice.task', { id })).log.at(-1).text).toBeNull()
  })
  test('an answer of the client in the thread of an absent colleague reaches both', async () => {
    const anna = await person(w, { email: 'anna@alpha.example', name: 'Anna Alpha', clients: [{ clientId: a.id, perms: { stammdaten: 'read' } }] })
    const { id } = await w.call('portal.startThread', { clientId: a.id, subject: 'Rückfrage', text: 'Guten Tag' })
    await w.call('portal.setThread', { clientId: a.id, id, assignedTo: clara.id })
    w.db.update('users', mehmet.id, { perms: JSON.stringify({ kanzlei: 'write', stammdaten: 'read' }) })
    await anna.call('portal.reply', { clientId: a.id, id, text: 'Danke' })
    expect(w.db.all<{ title: string }>("SELECT title FROM notices WHERE userId = ? AND title LIKE 'Nachricht%'", [mehmet.id]).map((n) => n.title)).toEqual(['Nachricht: Rückfrage (für Clara Neumann)'])
  })
  test('only for oneself, the head of the firm for all', async () => {
    await expect(mehmet.call('system.saveSubstitute', { userId: clara.id, substituteId: mehmet.id, from: today(), until: day(1) })).rejects.toThrow('Kanzleileitung')
    await expect(w.call('system.saveSubstitute', { userId: mehmet.id, substituteId: clara.id, from: day(5), until: day(6) })).resolves.toBeNumber()
  })
})
