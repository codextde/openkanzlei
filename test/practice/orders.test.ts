import { beforeAll, describe, expect, test } from 'bun:test'
import { addDays, today, year as yearOf } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { renewDue } from '../../src/server/modules/practice/renewal.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let client: Client
let other: Client
let clerk: Actor
const order = (o: Record<string, unknown> = {}) => ({ clientId: client.id, year: 2026, kind: 'advice', title: 'Nachfolge 2026', status: 'working', userId: null, budgetMinutes: 600, billing: 'hours', fee: null, ...o })
beforeAll(async () => {
  w = await world()
  client = testClient(w.db, { name: 'Bäckerei Test GmbH' })
  other = testClient(w.db, { name: 'Fremde GmbH' })
  clerk = await person(w, { kind: 'staff', role: 'staff', email: 'clerk@test.example', perms: { kanzlei: 'write' }, clients: [{ clientId: client.id, perms: {} }] })
})

describe('expenses before they are billed', () => {
  test('seen, changed, moved and deleted, until an invoice carries them', async () => {
    const input = { clientId: client.id, date: today(), text: 'Registerauszug', amount: 1_000 }
    const { id } = await clerk.call('practice.saveExpense', input)
    const second = await w.call('practice.saveExpense', { ...input, clientId: other.id, text: 'Fremde Auslage' })
    expect((await clerk.call('practice.expenses')).map((x: { text: string }) => x.text)).toEqual(['Registerauszug'])
    await expect(clerk.call('practice.saveExpense', { ...input, id: second.id })).rejects.toThrow('gibt es nicht')
    await clerk.call('practice.saveExpense', { ...input, id, text: 'Beglaubigter Registerauszug', amount: 2_000 })
    expect(w.db.value<string>("SELECT data FROM auditLog WHERE entity = 'feeExpense' AND action = 'update'")).toContain('"amount":1000')
    const { id: invoiceId } = await w.call('practice.createInvoice', { clientId: client.id })
    expect((await w.call('practice.invoice', { id: invoiceId })).row.net).toBe(2_000)
    expect(await clerk.call<unknown[]>('practice.expenses')).toEqual([])
    expect((await clerk.call('practice.expenses', { state: 'all' }))[0]).toMatchObject({ invoiceStatus: 'draft', clientName: client.name })
    await expect(clerk.call('practice.saveExpense', { ...input, id })).rejects.toThrow('Rechnungsentwurf')
    await expect(clerk.call('practice.removeExpense', { id })).rejects.toThrow('Rechnungsentwurf')
    await w.call('practice.removeInvoices', { ids: [invoiceId] })
    await clerk.call('practice.removeExpense', { id })
    expect(await clerk.call<unknown[]>('practice.expenses')).toEqual([])
  })
})

describe('sub-orders', () => {
  test('belong to one order of the same client, one level deep', async () => {
    const { id: parentId } = await w.call('practice.saveEngagement', order())
    const { id: part } = await w.call('practice.saveEngagement', order({ title: 'Bewertung 2026', parentId, budgetMinutes: 240 }))
    await expect(w.call('practice.saveEngagement', order({ clientId: other.id, title: 'x2', parentId }))).rejects.toThrow('passt nicht')
    await expect(w.call('practice.saveEngagement', order({ title: 'x3', parentId: part }))).rejects.toThrow('keine eigenen Unteraufträge')
    await expect(w.call('practice.saveEngagement', order({ id: parentId, parentId: part }))).rejects.toThrow('keine eigenen Unteraufträge')
    expect((await w.call('practice.engagement', { id: parentId })).children.map((c: { title: string }) => c.title)).toEqual(['Bewertung 2026'])
    await expect(w.call('practice.moveEngagements', { ids: [parentId], status: 'done' })).rejects.toThrow('Bewertung 2026')
    await expect(w.call('practice.removeEngagement', { id: parentId })).rejects.toThrow('Unteraufträge')
    await w.call('practice.moveEngagements', { ids: [part], status: 'done' })
    await w.call('practice.moveEngagements', { ids: [parentId], status: 'done' })
  })
})

describe('own kinds of orders', () => {
  test('bring fees, hours, dates and the steps of the manual', async () => {
    await expect(clerk.call('practice.saveOrderType', { name: 'Prüfung', kind: 'advice', dueMonths: 0, budgetMinutes: 0, billing: 'hours', fee: null, hourlyRate: null, procedureKey: null, renews: false })).rejects.toThrow('Kanzleileitung')
    const type = { name: 'Betriebsprüfung', kind: 'advice', dueMonths: 6, budgetMinutes: 1200, billing: 'hours', fee: null, hourlyRate: 16_500, procedureKey: 'betriebspruefung', renews: false }
    await expect(w.call('practice.saveOrderType', { ...type, procedureKey: 'gibt-es-nicht' })).rejects.toThrow('Ablauf')
    const { id } = await w.call('practice.saveOrderType', type)
    expect(await w.call('practice.createEngagements', { year: 2025, clientIds: [client.id], typeIds: [id], userId: null })).toEqual({ created: 1 })
    expect(await w.call('practice.createEngagements', { year: 2025, clientIds: [client.id], typeIds: [id], userId: null })).toEqual({ created: 0 })
    const row = w.db.one<{ id: number }>('SELECT * FROM engagements WHERE orderTypeId = ?', [id])!
    expect(row).toMatchObject({ title: 'Betriebsprüfung 2025', start: '2026-01-01', due: '2026-06-30', hourlyRate: 16_500, budgetMinutes: 1200 })
    const task = w.db.one<{ id: number }>('SELECT * FROM firmTasks WHERE engagementId = ?', [row.id])!
    expect(task).toMatchObject({ procedureKey: 'betriebspruefung', due: '2026-06-30' })
    expect(w.db.value<number>('SELECT COUNT(*) FROM taskSteps WHERE taskId = ?', [task.id])).toBeGreaterThan(5)
  })
})

describe('renewal without anybody asking', () => {
  test('marked orders and their parts come back in the new year, once', async () => {
    const make = (o: Record<string, unknown>) => w.call('practice.saveEngagement', order({ year: 2030, status: 'planned', ...o })).then((r) => r.id as number)
    const books = await make({ kind: 'bookkeeping', title: 'Buchführung 2030', billing: 'monthly', fee: 25_000, renews: true })
    const parent = await make({ title: 'Laufende Beratung 2030', renews: true })
    const part = await make({ title: 'Vertragsprüfung 2030', parentId: parent, renews: true })
    await make({ title: 'Einmalige Beratung 2030' })
    const leaving = testClient(w.db, { until: '2030-12-31' })
    await make({ clientId: leaving.id, title: 'Beratung 2030', renews: true })
    expect(renewDue(w.db, '2030-11-30')).toBe(0)
    expect(renewDue(w.db, '2030-12-01')).toBe(3)
    const rows = w.db.all<{ id: number; title: string; parentId: number | null; renewedFrom: number; fee: number | null; renews: number }>('SELECT id, title, parentId, renewedFrom, fee, renews FROM engagements WHERE year = 2031 ORDER BY id')
    expect(rows.map((r) => [r.title, r.renewedFrom, r.fee, r.renews])).toEqual([['Buchführung 2031', books, 25_000, 1], ['Laufende Beratung 2031', parent, null, 1], ['Vertragsprüfung 2031', part, null, 1]])
    expect(rows[2]!.parentId).toBe(rows[1]!.id)
    expect(renewDue(w.db, '2030-12-02')).toBe(0)
    // Deleted on purpose: it must not come back the next day.
    await w.call('practice.removeEngagement', { id: rows[0]!.id })
    expect(renewDue(w.db, '2031-01-02')).toBe(0)
  })
  test('the monthly task moves to the order of the new year', async () => {
    const { id } = await w.call('practice.saveEngagement', order({ year: 2040, kind: 'payroll', title: 'Lohn 2040', renews: true }))
    renewDue(w.db, '2040-12-05')
    const { id: taskId } = await w.call('practice.saveTask', { title: 'Lohn Dezember', clientId: client.id, engagementId: id, userId: null, due: addDays(today(), 3), repeat: 'month' })
    w.db.update('firmTasks', taskId, { period: '2040-12' })
    const { nextId } = await w.call('practice.moveTask', { id: taskId, status: 'done' })
    expect(w.db.value("SELECT e.year FROM firmTasks t JOIN engagements e ON e.id = t.engagementId WHERE t.id = ?", [nextId])).toBe(2041)
  })
  test('the firm chooses the month', async () => {
    await w.call('practice.saveRenewal', { month: 10 })
    const plan = await w.call('practice.renewalPlan')
    expect(plan.label).toBe('Oktober')
    expect(yearOf(today())).toBeGreaterThan(2025)
  })
})
