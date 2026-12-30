import { beforeAll, describe, expect, test } from 'bun:test'
import { addDays, addMonths, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let client: Client
let clerk: Actor
beforeAll(async () => {
  w = await world()
  setSetting(w.db, 'firm', { name: 'Testkanzlei', owner: 'Test Admin', street: 'Hauptstr. 1', zip: '74523', city: 'Schwäbisch Hall', taxNumber: '84/123/45678', state: 'BW' })
  client = testClient(w.db, { street: 'Weg 2', zip: '74523', city: 'Schwäbisch Hall', taxOffice: '2884', taxNumber: '84/081/50815' })
  clerk = await person(w, { email: 'clerk@test.example', kind: 'staff', role: 'staff', allClients: true, perms: { stammdaten: 'read', kanzlei: 'write' } })
})
const deadline = (id: number) => w.call('practice.deadline', { id })

describe('deadline book', () => {
  test('a strict deadline needs a second person, and the log tells who', async () => {
    const { id } = await w.call('practice.saveDeadline', { clientId: client.id, kind: 'court', title: 'Klagefrist', due: addDays(today(), 10), strict: true, userId: null })
    expect(await w.call('practice.completeDeadlines', { ids: [id] })).toEqual({ waiting: 1 })
    await expect(w.call('practice.checkDeadline', { id })).rejects.toThrow('andere Person')
    await clerk.call('practice.checkDeadline', { id })
    const { row, log } = await deadline(id)
    expect(row).toMatchObject({ status: 'done', doneBy: 1, checkedBy: clerk.id })
    expect(log.map((l: { action: string }) => l.action)).toEqual(['created', 'done', 'checked'])
  })
  test('moving and striking off want a reason; nothing disappears', async () => {
    const input = { clientId: client.id, kind: 'other', title: 'Anhörung', due: addDays(today(), 20), strict: false, userId: null }
    const { id } = await w.call('practice.saveDeadline', input)
    await expect(w.call('practice.saveDeadline', { ...input, id, due: addDays(today(), 25) })).rejects.toThrow()
    await w.call('practice.saveDeadline', { ...input, id, due: addDays(today(), 25), reason: 'Telefonisch vereinbart' })
    await expect(w.call('practice.strikeDeadlines', { ids: [id], reason: '' })).rejects.toThrow('Grund')
    await w.call('practice.strikeDeadlines', { ids: [id], reason: 'Hat sich erledigt' })
    expect((await deadline(id)).log.map((l: { reason: string | null }) => l.reason)).toEqual([null, 'Telefonisch vereinbart', 'Hat sich erledigt'])
    expect(() => w.db.run('DELETE FROM deadlines WHERE id = ?', [id])).toThrow('festgeschrieben')
    expect(() => w.db.run('DELETE FROM deadlineLog WHERE deadlineId = ?', [id])).toThrow('festgeschrieben')
  })
  test('the year is planned once, days gone by are left out', async () => {
    const year = Number(today().slice(0, 4)) + 1
    const { created } = await w.call('practice.planYear', { year, clientIds: [client.id] })
    // 12 advance VAT returns, 4 prepayments of corporation tax, returns for KSt and USt, accounts, publication.
    expect(created).toBe(20)
    expect(await w.call('practice.planYear', { year, clientIds: [client.id] })).toEqual({ created: 0 })
    await w.call('practice.planYear', { year: year - 1, clientIds: [client.id] })
    expect(w.db.value('SELECT COUNT(*) FROM deadlines WHERE source = ? AND due < ?', ['plan', today()])).toBe(0)
  })
  test('§ 109 AO: an extension becomes a letter to the tax office and moves the deadline when granted', async () => {
    const due = addDays(today(), 30)
    const { id } = await w.call('practice.saveDeadline', { clientId: client.id, kind: 'return', title: 'Erklärung', due, strict: false, userId: null })
    const until = addMonths(due, 2)
    const { postId } = await w.call('practice.requestExtension', { id, until, reason: 'Unterlagen fehlen noch.' })
    const letter = await w.call('practice.postItem', { id: postId })
    expect(letter.address.name).toStartWith('Finanzamt')
    expect(letter.body).toContain('Unterlagen fehlen noch.')
    expect((await deadline(id)).row.due).toBe(due)
    await w.call('practice.answerExtension', { id, granted: true })
    expect((await deadline(id)).row).toMatchObject({ due: until, extensionState: 'granted' })
  })
})

describe('mail', () => {
  const assessment = { noticeDate: '2026-03-02', taxKind: 'est', taxYear: 2024, amount: 120_000, delivery: 'post' }
  const letter = { date: '2026-03-04', kind: 'assessment', channel: 'post', partner: 'Finanzamt', subject: 'Bescheid Einkommensteuer 2024', userId: null }

  test('§ 122 Abs. 2, § 355 Abs. 1, § 108 Abs. 3 AO: four days, one month, and Easter Monday moves the end', async () => {
    const { id, deadlineId, due } = await w.call('practice.savePost', { ...letter, clientId: client.id, assessment })
    expect(due).toBe('2026-04-07')
    expect((await deadline(deadlineId)).row).toMatchObject({ kind: 'objection', strict: 1, received: '2026-03-06', postId: id })
    // § 356 Abs. 2 AO: without instruction on remedies a year, here moved off a Saturday; the same deadline moves.
    expect(await w.call('practice.savePost', { ...letter, id, clientId: client.id, assessment: { ...assessment, missingInstruction: true } })).toMatchObject({ deadlineId, due: '2027-03-08' })
    expect((await w.call('practice.postItem', { id })).missingInstruction).toBe(1)
    await expect(w.call('practice.requestExtension', { id: deadlineId, until: '2027-06-01', reason: 'Bitte verlängern' })).rejects.toThrow('nicht verlängern')
  })
  test('an objection letter that goes out finishes the deadline up to the second look', async () => {
    const { id, deadlineId } = await w.call('practice.savePost', { ...letter, clientId: client.id, assessment: { ...assessment, taxKind: 'ust' } })
    const draft = await w.call('practice.createLetter', { clientId: client.id, templateKey: 'einspruch', postId: id, deadlineId })
    await expect(w.call('practice.issueLetters', { ids: [draft.id], channel: 'post' })).rejects.toThrow('Begründung')
    const { address, email, subject, body } = await w.call('practice.postItem', { id: draft.id })
    await w.call('practice.saveLetter', { id: draft.id, address, email, subject, body: body.replace(/\[[^\]]+\]/g, 'Die Vorsteuer aus der Rechnung 12 fehlt.') })
    await w.call('practice.issueLetters', { ids: [draft.id], channel: 'post' })
    expect((await deadline(deadlineId)).row.status).toBe('check')
    const file = await w.fetch(`practice/post/${draft.id}/file`)
    expect(new TextDecoder().decode((await file.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
    await expect(w.call('practice.removeLetter', { ids: [draft.id] })).rejects.toThrow('Postbuch')
  })
  test('missing documents: the list knows what is still open', async () => {
    const { id } = await w.call('practice.saveRequest', { clientId: client.id, title: 'Abschluss 2025', due: addDays(today(), 7), userId: null, items: ['Inventur', 'Saldenbestätigung'] })
    const open = async () => (await w.call('practice.requests', { clientId: client.id })).rows[0]
    const first = (await open()).items[0]
    expect(await w.call('practice.receiveItem', { id: first.id, received: true })).toEqual({ complete: false })
    const { postId } = await w.call('practice.letterRequest', { id })
    const { body } = await w.call('practice.postItem', { id: postId })
    expect(body).toContain('- Saldenbestätigung')
    expect(body).not.toContain('- Inventur')
    expect(await w.call('practice.receiveItem', { id: (await open()).items[1].id, received: true })).toEqual({ complete: true })
  })
})

describe('tasks and engagements', () => {
  test('a procedure leaves a proof and starts the next month by itself', async () => {
    const start = { key: 'buchfuehrung', clientIds: [client.id], period: '2026-11', due: '2026-12-10', userId: clerk.id, repeat: 'month' }
    const { id } = await w.call('practice.startProcedures', start)
    expect(await w.call('practice.startProcedures', start)).toMatchObject({ created: 0, skipped: 1 })
    const { steps } = await w.call('practice.task', { id: id })
    await expect(w.call('practice.moveTask', { id: id, status: 'done' })).rejects.toThrow()
    for (const s of steps) await clerk.call('practice.setStep', { id: s.id, state: 'done' })
    await expect(w.call('practice.removeTask', { id: id })).rejects.toThrow('Nachweis')
    const { nextId } = await w.call('practice.moveTask', { id: id, status: 'done' })
    const next = await w.call('practice.task', { id: nextId })
    expect(next.task).toMatchObject({ period: '2026-12', due: '2027-01-10', userId: clerk.id, status: 'open' })
    expect((await w.call('practice.task', { id: id })).steps.every((s: { doneBy: number }) => s.doneBy === clerk.id)).toBe(true)
  })
  test('a new year takes the engagements over once, with raised fees in whole euros', async () => {
    const { id } = await w.call('practice.saveEngagement', { clientId: client.id, year: 2026, kind: 'bookkeeping', title: 'Buchführung 2026', userId: null, budgetMinutes: 600, billing: 'monthly', fee: 24_500 })
    expect(await w.call('practice.renew', { ids: [id], to: 2027, raise: 4 })).toEqual({ created: 1 })
    expect(await w.call('practice.renew', { ids: [id], to: 2027, raise: 4 })).toEqual({ created: 0 })
    const [next] = await w.call('practice.engagements', { year: 2027 })
    expect(next).toMatchObject({ title: 'Buchführung 2027', fee: 25_500, start: '2027-01-01', due: '2027-12-31' })
  })
  test('capacity: monthly work counts with its share, other work with what is left', async () => {
    const year = Number(today().slice(0, 4)) + 1
    const plan = { clientId: client.id, year, userId: clerk.id, billing: 'none', fee: null }
    await w.call('practice.saveEngagement', { ...plan, kind: 'payroll', title: 'Lohn', budgetMinutes: 1_200 })
    await w.call('practice.saveEngagement', { ...plan, kind: 'advice', title: 'Beratung', budgetMinutes: 600, start: `${year}-02-01`, due: `${year}-03-31` })
    const { months } = (await w.call('practice.capacity', { from: `${year}-01`, months: 4 })).people.find((p: { id: number }) => p.id === clerk.id)
    expect(months.map((m: { planned: number }) => m.planned)).toEqual([100, 400, 400, 100])
  })
})

describe('client file', () => {
  const check = { date: today(), person: 'Jonas Brandt', idKind: 'idcard', idNumber: 'L01X00T47', method: 'person', pep: false, risk: 'normal', reason: 'Regionaler Betrieb' }
  test('§§ 8, 11, 15 GwG: owners, number and risk are asked for, the renewal gets a deadline', async () => {
    await expect(w.call('practice.saveAml', { clientId: client.id, ...check })).rejects.toThrow('§ 11')
    const owners = 'Jonas Brandt 100 %'
    await expect(w.call('practice.saveAml', { clientId: client.id, ...check, owners, idNumber: '' })).rejects.toThrow('§ 8')
    await expect(w.call('practice.saveAml', { clientId: client.id, ...check, owners, pep: true })).rejects.toThrow('§ 15')
    await expect(w.call('practice.saveAml', { clientId: client.id, ...check, owners, idExpires: addDays(today(), -1) })).rejects.toThrow('abgelaufen')
    const { renewAt } = await w.call('practice.saveAml', { clientId: client.id, ...check, owners })
    expect(renewAt).toBe(addMonths(today(), 36))
    expect((await w.call('practice.saveAml', { clientId: client.id, ...check, owners, pep: true, risk: 'high' })).renewAt).toBe(addMonths(today(), 12))
    expect(w.db.all('SELECT status, due FROM deadlines WHERE title LIKE ? ORDER BY id', ['Geldwäsche%'])).toEqual([{ status: 'done', due: addMonths(today(), 36) }, { status: 'open', due: addMonths(today(), 12) }])
    expect((await w.call('practice.clientFile', { clientId: client.id })).aml).toHaveLength(2)
  })
  test('shares cannot exceed the whole', async () => {
    await w.call('practice.saveContact', { clientId: client.id, role: 'shareholder', name: 'Anna', share: 60 })
    await expect(w.call('practice.saveContact', { clientId: client.id, role: 'shareholder', name: 'Bernd', share: 45 })).rejects.toThrow('105 %')
  })
})
