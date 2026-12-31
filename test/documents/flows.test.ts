import { beforeAll, describe, expect, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { remind } from '../../src/server/modules/documents/approvals.ts'
import { remindRuns } from '../../src/server/modules/documents/flows.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { send } from './paper.ts'
import { person } from './person.ts'

let w: World
let c: Client
let anna: ReturnType<typeof person>
let bernd: ReturnType<typeof person>
let carla: ReturnType<typeof person>
const day = (n: number) => addDays(today(), n)
const add = (name: string, extra: object = {}) => saveDocument(w.db, { clientId: c.id, name, title: name, mime: 'text/plain', bytes: new TextEncoder().encode(name), kind: 'contract', status: 'filed', ...extra })
const notices = (id: number) => w.db.all<{ title: string }>('SELECT title FROM notices WHERE userId = ? ORDER BY id', [id]).map((n) => n.title)
const on = (p: ReturnType<typeof person>, name: string, input: object = {}) => p.call(`documents.${name}`, { clientId: c.id, ...input })
const state = async (id: number) => (await w.call('documents.get', { clientId: c.id, id })).runs[0]

beforeAll(async () => {
  w = await world()
  c = testClient(w.db)
  const staff = () => person(w, 'staff', [[c.id, { belege: 'write' }]])
  ;[anna, bernd, carla] = [staff(), staff(), staff()]
  for (const [p, name] of [[anna, 'Anna'], [bernd, 'Bernd'], [carla, 'Carla']] as const) w.db.update('users', p.id, { name, perms: JSON.stringify({ belege: 'read' }) })
})

describe('substitutes for invoice approval', () => {
  const invoice = (name: string) => add(name, { kind: 'invoice_in', status: 'new', amount: 50_000 })
  beforeAll(() => w.call('documents.saveApprovalSettings', { clientId: c.id, active: true, required: true, auto: false, steps: [{ name: 'Einkauf', from: 0, needed: 1, people: [anna.id] }, { name: 'Leitung', from: 40_000, needed: 2, people: [anna.id, bernd.id] }] }))
  const start = async (name: string) => {
    const id = invoice(name)
    await w.call('documents.startApproval', { clientId: c.id, ids: [id] })
    return id
  }
  test('outside the dates nobody stands in', async () => {
    await anna.call('system.saveSubstitute', { substituteId: carla.id, from: day(5), until: day(9) })
    const id = await start('R1')
    await expect(on(carla, 'vote', { id, yes: true })).rejects.toThrow('andere Personen zuständig')
  })
  test('inside the dates the substitute is told, decides, and it is written down for whom', async () => {
    await anna.call('system.saveSubstitute', { substituteId: carla.id, from: today(), until: day(3) })
    expect(notices(carla.id)[0]).toContain('Sie vertreten Anna')
    const id = await start('R2')
    expect(notices(carla.id).at(-1)).toContain('(für Anna)')
    expect((await on(carla, 'get', { id })).steps[0].mine).toEqual({ for: 'Anna' })
    await on(carla, 'vote', { id, yes: true })
    const { steps } = await on(carla, 'get', { id })
    expect(steps[0].votes[0]).toMatchObject({ name: 'Carla', forName: 'Anna' })
    expect((await on(carla, 'approvals')).find((r: any) => r.id === id).mine).toBe(true)
  })
  test('four eyes stay two people: nobody decides twice, no seat counts twice', async () => {
    await bernd.call('system.saveSubstitute', { substituteId: carla.id, from: today(), until: day(3) })
    const id = await start('R3')
    await on(anna, 'vote', { id, yes: true })
    // Second stage: Carla stands in for both, but is one person.
    await on(carla, 'vote', { id, yes: true })
    await expect(on(carla, 'vote', { id, yes: true })).rejects.toThrow('schon entschieden')
    // The seat Carla took is Anna's; Anna cannot fill it again.
    await expect(on(anna, 'vote', { id, yes: true })).rejects.toThrow('andere Personen zuständig')
    await on(bernd, 'vote', { id, yes: true })
    expect((await on(bernd, 'get', { id })).status).toBe('approved')
  })
  test('a substitute without the right to the client gets nothing', async () => {
    const stranger = person(w, 'staff', [])
    await bernd.call('system.saveSubstitute', { substituteId: stranger.id, from: today(), until: day(1) })
    await start('R4')
    expect(notices(stranger.id).filter((t) => t.includes('R4'))).toEqual([])
    w.db.run('UPDATE approvalSteps SET openedAt = ? WHERE status = ?', ['2020-01-01', 'open'])
    remind(w.db)
    expect(notices(stranger.id).filter((t) => t.includes('Erinnerung'))).toEqual([])
    expect(notices(carla.id).at(-1)).toMatch(/Erinnerung.*\(für Anna\)/)
  })
  test('only for oneself, unless one leads the firm; no nonsense', async () => {
    await expect(anna.call('system.saveSubstitute', { userId: bernd.id, substituteId: carla.id, from: today(), until: day(1) })).rejects.toThrow('Kanzleileitung')
    await expect(anna.call('system.saveSubstitute', { substituteId: anna.id, from: today(), until: day(1) })).rejects.toThrow('andere Person')
    await expect(anna.call('system.saveSubstitute', { substituteId: carla.id, from: day(2), until: day(1) })).rejects.toThrow('Ende liegt vor dem Anfang')
    await w.call('system.saveSubstitute', { userId: bernd.id, substituteId: anna.id, from: day(1), until: day(2) })
    const own = (await bernd.call('system.substitutes', {})).rows
    expect(own.map((r: any) => r.substituteName)).toContain('Anna')
    await expect(carla.call('system.removeSubstitute', { id: own[0].id })).rejects.toThrow('gibt es nicht')
    // People of a client only stand in for each other.
    const boss = person(w, 'client', [[c.id, { belege: 'write' }]])
    const deputy = person(w, 'client', [[c.id, { belege: 'write' }]])
    expect((await boss.call('system.substitutes', {})).choices.map((p: any) => p.id)).toEqual([deputy.id])
    await expect(boss.call('system.saveSubstitute', { substituteId: anna.id, from: today(), until: day(1) })).rejects.toThrow('kann hier nicht vertreten')
  })
})

describe('round trips for other papers', () => {
  let flow = 0
  let group = 0
  beforeAll(async () => {
    w.db.run('DELETE FROM substitutes')
    w.db.run('DELETE FROM notices')
    group = await w.call('documents.saveDocumentGroup', { name: 'Vertragsprüfung', people: [anna.id, bernd.id] })
    flow = await w.call('documents.saveDocumentFlow', { name: 'Vertrag prüfen', clientId: null, kinds: ['contract'], typeIds: [], auto: false, stages: [{ name: 'Inhalt prüfen', mode: 'work', people: [], groups: [group], needed: 1, days: 5 }, { name: 'Unterschrift', mode: 'sign', people: [bernd.id, carla.id], groups: [], needed: 0, days: null }] })
  })
  test('stage by stage, with the group, the deadline, the signature and the history', async () => {
    const id = add('Mietvertrag')
    expect((await w.call('documents.flowsFor', { clientId: c.id, id })).map((f: any) => f.name)).toEqual(['Vertrag prüfen'])
    await w.call('documents.startRun', { clientId: c.id, ids: [id], flowId: flow, note: 'Bitte die Kündigungsfrist ansehen' })
    let run = await state(id)
    expect(run.steps[0]).toMatchObject({ status: 'open', due: day(5), people: [{ name: 'Anna' }, { name: 'Bernd' }] })
    expect(notices(anna.id)).toEqual(['Inhalt prüfen: Mietvertrag'])
    expect((await on(anna, 'documentRuns')).find((r: any) => r.documentId === id)).toMatchObject({ mine: true, stepName: 'Inhalt prüfen', people: ['Anna', 'Bernd'] })
    await expect(on(carla, 'decideRun', { id, stepId: run.steps[0].id, yes: true })).rejects.toThrow('andere Personen')
    await on(anna, 'decideRun', { id, stepId: run.steps[0].id, yes: true, comment: 'Frist ist drei Monate' })
    run = await state(id)
    expect(run.steps.map((s: any) => s.status)).toEqual(['done', 'open'])
    await expect(on(anna, 'decideRun', { id, stepId: run.steps[0].id, yes: true })).rejects.toThrow('wartet auf niemanden mehr')
    // Everybody has to sign.
    await on(bernd, 'decideRun', { id, stepId: run.steps[1].id, yes: true })
    expect((await state(id)).status).toBe('open')
    await on(carla, 'decideRun', { id, stepId: run.steps[1].id, yes: true })
    run = await state(id)
    expect(run.status).toBe('done')
    expect(run.steps[1].votes.map((v: any) => [v.name, v.outdated])).toEqual([['Bernd', false], ['Carla', false]])
    expect((await w.call('documents.history', { clientId: c.id, id })).map((h: any) => h.action).reverse()).toEqual(['runStart', 'runWork', 'runSign', 'runSign', 'runDone'])
    // A new file afterwards is not the one that was signed.
    const form = new FormData()
    form.append('file', new File(['neuer Text'], 'Mietvertrag 2.txt'))
    await w.fetch(`documents/${c.id}/${id}/version`, { method: 'POST', body: form })
    expect((await state(id)).steps[1].votes[0].outdated).toBe(true)
  })
  test('sent back with a reason, and started again', async () => {
    const id = add('Leasingvertrag')
    await on(carla, 'startRun', { ids: [id], flowId: flow })
    await expect(on(carla, 'startRun', { ids: [id], flowId: flow })).rejects.toThrow('schon in einem Umlauf')
    const { steps } = await state(id)
    await expect(on(anna, 'decideRun', { id, stepId: steps[0].id, yes: false })).rejects.toThrow('warum')
    await on(anna, 'decideRun', { id, stepId: steps[0].id, yes: false, comment: 'Seite 3 fehlt' })
    expect((await state(id)).status).toBe('rejected')
    expect(notices(carla.id)).toContain('Zurückgegeben: Leasingvertrag')
    await on(carla, 'startRun', { ids: [id], flowId: flow })
    await on(carla, 'cancelRun', { id })
    expect((await state(id)).status).toBe('cancelled')
  })
  test('starts by itself for its kind, once, also for another client only when it is meant for all', async () => {
    const letters = await w.call('documents.saveDocumentFlow', { name: 'Post lesen', clientId: c.id, kinds: ['letter'], typeIds: [], auto: true, stages: [{ name: 'Lesen', mode: 'work', people: [anna.id], groups: [], needed: 1, days: 2 }] })
    const upload = async (client: Client) => (await send(w, client.id, [{ name: 'brief.csv', bytes: new TextEncoder().encode(`Brief ${client.id}`) }], { target: 'archive', kind: 'letter' })).body.taken[0]!.id
    const id = await upload(c)
    expect(await state(id)).toMatchObject({ name: 'Post lesen', status: 'open', by: null })
    const other = testClient(w.db)
    expect(w.db.value('SELECT COUNT(*) FROM documentRuns WHERE documentId = ?', [await upload(other)])).toBe(0)
    await w.call('documents.removeDocumentFlow', { id: letters })
    expect((await w.call('documents.documentFlows', {})).map((f: any) => f.name)).toEqual(['Vertrag prüfen'])
  })
  test('late stages are reminded, and a substitute may act', async () => {
    const id = add('Wartungsvertrag')
    await w.call('documents.startRun', { clientId: c.id, ids: [id], flowId: flow })
    w.db.run("UPDATE documentRunSteps SET openedAt = '2020-01-01T00:00:00Z', due = '2020-01-05' WHERE status = 'open'")
    await bernd.call('system.saveSubstitute', { substituteId: carla.id, from: today(), until: day(1) })
    remindRuns(w.db)
    expect(notices(carla.id).at(-1)).toBe('Erinnerung, Inhalt prüfen: Wartungsvertrag (für Bernd)')
    const before = notices(carla.id).length
    remindRuns(w.db)
    expect(notices(carla.id)).toHaveLength(before)
    const { steps } = await state(id)
    await on(carla, 'decideRun', { id, stepId: steps[0].id, yes: true })
    expect((await state(id)).steps[0].votes[0]).toMatchObject({ name: 'Carla', forName: 'Bernd' })
  })
  test('whoever may not see a document is not asked, and nothing starts without people', async () => {
    const id = add('Geheimvertrag')
    await w.call('documents.setLimit', { clientId: c.id, ids: [id], people: [carla.id, 1], groups: [] })
    await expect(w.call('documents.startRun', { clientId: c.id, ids: [id], flowId: flow })).rejects.toThrow('zu wenige Personen')
    expect(w.db.value('SELECT COUNT(*) FROM documentRuns WHERE documentId = ?', [id])).toBe(0)
  })
  test('a round trip for one client is open only to people who may read the documents of this client', async () => {
    const shut = person(w, 'staff', [[c.id, { belege: 'none' }]])
    w.db.update('users', shut.id, { perms: JSON.stringify({ belege: 'read', kanzlei: 'write' }) })
    const id = await w.call('documents.saveDocumentFlow', { name: 'Kündigungen', clientId: c.id, kinds: ['letter'], typeIds: [], auto: false, stages: [{ name: 'Lesen', mode: 'work', people: [anna.id], groups: [], needed: 1, days: 2 }] })
    const names = async (p: { call: World['call'] }) => (await p.call('documents.documentFlows', {})).map((f: { name: string }) => f.name)
    expect(await names(anna)).toContain('Kündigungen')
    expect(await names(shut)).toEqual(['Vertrag prüfen'])
    await expect(shut.call('documents.removeDocumentFlow', { id })).rejects.toThrow('gibt es nicht mehr')
    await w.call('documents.removeDocumentFlow', { id })
  })
  test('a group stays while a round trip waits for it, also after the way itself is gone: the next group would get its number and its vote', async () => {
    const readers = await w.call('documents.saveDocumentGroup', { name: 'Lesekreis', people: [anna.id] })
    const way = await w.call('documents.saveDocumentFlow', { name: 'Rundlauf', clientId: null, kinds: ['contract'], typeIds: [], auto: false, stages: [{ name: 'Vorab', mode: 'work', people: [bernd.id], groups: [], needed: 1, days: null }, { name: 'Lesen', mode: 'work', people: [], groups: [readers], needed: 1, days: null }] })
    const id = add('Mietvertrag')
    await w.call('documents.startRun', { clientId: c.id, ids: [id], flowId: way })
    await w.call('documents.removeDocumentFlow', { id: way })
    await expect(w.call('documents.removeDocumentGroup', { id: readers })).rejects.toThrow('braucht diese Gruppe noch')
    // Once it is their turn, the people themselves stand there.
    await on(bernd, 'decideRun', { id, stepId: (await state(id)).steps[0].id, yes: true })
    await w.call('documents.removeDocumentGroup', { id: readers })
  })
  test('invoices keep their own approval, and a deleted paper leaves its round trip', async () => {
    await expect(w.call('documents.saveDocumentFlow', { name: 'X1', clientId: null, kinds: ['invoice_in'], typeIds: [], auto: false, stages: [{ name: 'A1', mode: 'work', people: [anna.id], groups: [], needed: 1, days: null }] })).rejects.toThrow('Rechnungsfreigabe')
    const id = add('Irrtum')
    await w.call('documents.startRun', { clientId: c.id, ids: [id], flowId: flow })
    await w.call('documents.remove', { clientId: c.id, ids: [id], reason: 'doppelt' })
    expect(w.db.value<string>('SELECT status FROM documentRuns WHERE documentId = ?', [id])).toBe('cancelled')
  })
})
