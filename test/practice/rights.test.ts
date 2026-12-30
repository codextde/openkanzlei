import { beforeAll, expect, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let mine: Client
let other: Client
let clerk: Actor
let reader: Actor
let outsider: Actor
const ids: Record<string, number> = {}

beforeAll(async () => {
  w = await world()
  mine = testClient(w.db, { name: 'Meine GmbH' })
  other = testClient(w.db, { name: 'Fremde GmbH' })
  const staff = { kind: 'staff', role: 'staff', clients: [{ clientId: mine.id, perms: {} }] }
  clerk = await person(w, { ...staff, email: 'clerk@test.example', perms: { kanzlei: 'write' } })
  reader = await person(w, { ...staff, email: 'reader@test.example', perms: { kanzlei: 'read' } })
  outsider = await person(w, { email: 'kunde@test.example', clients: [{ clientId: other.id, perms: { kanzlei: 'write', rewe: 'write' } }] })
  const clientId = other.id
  ids.deadline = (await w.call('practice.saveDeadline', { clientId, kind: 'other', title: 'Fremde Frist', due: addDays(today(), 5), strict: false, userId: null })).id
  ids.task = (await w.call('practice.saveTask', { clientId, title: 'Fremde Aufgabe', userId: null, due: null })).id
  ids.engagement = (await w.call('practice.saveEngagement', { clientId, year: 2026, kind: 'advice', title: 'Beratung', userId: null, budgetMinutes: 0, billing: 'flat', fee: 10_000 })).id
  ids.invoice = (await w.call('practice.createInvoice', { clientId, engagementIds: [ids.engagement] })).id
  ids.letter = (await w.call('practice.createLetter', { clientId, templateKey: 'begleitschreiben' })).id
  ids.request = (await w.call('practice.saveRequest', { clientId, title: 'Unterlagen', due: addDays(today(), 5), userId: null, items: ['Vertrag'] })).id
  ids.contact = (await w.call('practice.saveContact', { clientId, role: 'contact', name: 'Fremde Person' })).id
  ids.paper = (await w.call('practice.savePaper', { clientId, kind: 'poa', title: 'Vollmacht', status: 'draft' })).id
})

test('lists show only the own clients', async () => {
  const names = async (name: string, input = {}) => JSON.stringify(await clerk.call(`practice.${name}`, input))
  for (const [name, input] of [['deadlines', {}], ['tasks', {}], ['engagements', {}], ['invoices', {}], ['post', { direction: 'out' }], ['requests', {}], ['clientList', {}], ['unbilled', {}], ['workInProgress', {}], ['monthMatrix', { year: 2026, kind: 'bookkeeping' }], ['planPreview', { year: 2027 }], ['anniversaries', { days: 366 }]] as const) {
    expect(await names(name, input)).not.toContain('Fremde')
    expect(JSON.stringify(await w.call(`practice.${name}`, input)).length).toBeGreaterThan(1)
  }
  expect(await names('clientList')).toContain('Meine GmbH')
})

test('an id of another client is refused everywhere', async () => {
  const clientId = other.id
  const calls: [string, unknown][] = [
    ['deadline', { id: ids.deadline }], ['completeDeadlines', { ids: [ids.deadline] }], ['strikeDeadlines', { ids: [ids.deadline], reason: 'weg damit' }], ['saveDeadline', { clientId, kind: 'other', title: 'Neu', due: today(), strict: false, userId: null }],
    ['task', { id: ids.task }], ['moveTask', { id: ids.task, status: 'done' }], ['comment', { id: ids.task, text: 'Hallo' }], ['startProcedures', { key: 'buchfuehrung', clientIds: [clientId], period: '2026-01', due: null, userId: null }],
    ['engagement', { id: ids.engagement }], ['moveEngagements', { ids: [ids.engagement], status: 'done' }], ['renew', { ids: [ids.engagement], to: 2027 }],
    ['saveTime', { date: today(), minutes: 60, clientId, activity: 'BER', billable: true }], ['startTimer', { clientId, activity: 'BER' }],
    ['invoice', { id: ids.invoice }], ['issueInvoices', { ids: [ids.invoice] }], ['removeInvoices', { ids: [ids.invoice] }], ['createInvoice', { clientId, empty: true }], ['runInvoices', { clientIds: [clientId], until: '2026-01', date: today() }],
    ['postItem', { id: ids.letter }], ['issueLetters', { ids: [ids.letter], channel: 'post' }], ['createLetter', { clientId, templateKey: null, subject: 'Hallo', body: 'Text' }], ['mailLetter', { id: ids.letter, to: 'a@b.example', text: '' }],
    ['closeRequest', { id: ids.request }], ['clientFile', { clientId }], ['saveCrm', { clientId, tags: [], salutation: null, leadId: null }], ['tagClients', { clientIds: [clientId], tag: 'X', on: true }], ['removeContact', { id: ids.contact }],
    ['savePaper', { id: ids.paper, clientId: mine.id, kind: 'poa', title: 'Vollmacht', status: 'draft' }], ['planYear', { year: 2027, clientIds: [clientId] }], ['clientFees', { clientId }],
  ]
  for (const [name, input] of calls) {
    const error = await clerk.call(`practice.${name}`, input).then(() => `${name} went through`, (e: Error) => e.message)
    expect(error).toMatch(/gibt es nicht|fehlt das Recht/)
  }
  // The admin may open them all, so the refusals above are about the right and not about a wrong call.
  for (const [name, input] of calls.filter(([name]) => ['deadline', 'task', 'engagement', 'invoice', 'postItem', 'clientFile', 'clientFees'].includes(name))) await w.call(`practice.${name}`, input)
})

test('files of another client are refused', async () => {
  for (const path of [`practice/invoices/${ids.invoice}/file`, `practice/post/${ids.letter}/file`, `practice/letters.zip?ids=${ids.letter}`, `practice/tasks/${ids.task}/proof`]) {
    expect((await w.fetch(path)).status).toBe(200)
    expect([403, 404]).toContain((await clerk.fetch(path)).status)
    expect([401, 403, 404]).toContain((await outsider.fetch(path)).status)
  }
})

test('reading is not writing, and the figures of the firm are for those who lead it', async () => {
  await expect(reader.call('practice.saveTask', { clientId: mine.id, title: 'Neu', userId: null, due: null })).rejects.toThrow('Recht')
  await expect(clerk.call('practice.firmStats', { year: 2026 })).rejects.toThrow('Recht')
  await expect(clerk.call('practice.collect', { ids: [ids.invoice], date: addDays(today(), 10) })).rejects.toThrow('Recht')
  await expect(clerk.call('practice.saveFeeSettings', await w.call('practice.feeSettings'))).rejects.toThrow('Kanzleileitung')
  await expect(clerk.call('practice.saveProfile', { userId: clerk.id, week: [480, 480, 480, 480, 480, 0, 0], hourlyRate: 1, costRate: 1, target: 1, vacationDays: 30 })).rejects.toThrow()
})

test('people outside the firm see nothing of it, whatever rights are written down for them', async () => {
  for (const name of ['deadlines', 'tasks', 'invoices', 'clientList', 'times']) await expect(outsider.call(`practice.${name}`, name === 'times' ? { from: today(), to: today() } : {})).rejects.toThrow()
})

test('hours of a colleague stay theirs', async () => {
  await clerk.call('practice.saveTime', { date: today(), minutes: 60, clientId: mine.id, activity: 'BER', billable: true })
  const [time] = await clerk.call('practice.times', { from: today(), to: today() })
  await expect(reader.call('practice.removeTime', { id: time.id })).rejects.toThrow()
  const second = await person(w, { email: 'zwei@test.example', kind: 'staff', role: 'staff', perms: { kanzlei: 'write' }, clients: [{ clientId: mine.id, perms: {} }] })
  await expect(second.call('practice.removeTime', { id: time.id })).rejects.toThrow()
  await expect(second.call('practice.saveTime', { userId: clerk.id, date: today(), minutes: 60, clientId: mine.id, activity: 'BER', billable: true })).rejects.toThrow()
})
