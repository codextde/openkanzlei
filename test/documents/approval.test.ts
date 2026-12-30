import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { remind } from '../../src/server/modules/documents/approvals.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { savePartner } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { person } from './person.ts'

let w: World
let c: Client
let anna: ReturnType<typeof person>
let bert: ReturnType<typeof person>
let partnerId: number
let number = 0
const call = <T = any>(name: string, input: Record<string, unknown> = {}) => w.call<T>(`documents.${name}`, { clientId: c.id, ...input })
const invoice = (amount: number) =>
  saveDocument(w.db, { clientId: c.id, name: `r${++number}.pdf`, mime: 'application/pdf', bytes: new TextEncoder().encode(`r${number}`), kind: 'invoice_in', number: `R-${number}`, date: '2026-12-01', partnerId, partnerName: 'Holz Kern', amount, data: { reading: { source: 'xml', kind: 'invoice_in', credit: false, partnerId, fields: {}, taxes: [], lines: [], skonto: null, paid: null, messages: [], pages: 1 } } })
const status = async (id: number) => (await call('get', { id })).status

beforeAll(async () => {
  w = await world()
  c = testClient(w.db)
  anna = person(w, 'client', [[c.id, { belege: 'write' }]])
  bert = person(w, 'client', [[c.id, { belege: 'write' }]])
  partnerId = savePartner(w.db, c, { kind: 'supplier', name: 'Holz Kern', iban: 'DE02120300000000202051' })
  await call('saveApprovalSettings', { active: true, required: true, auto: false, steps: [{ name: 'Einkauf', from: 10000, needed: 1, people: [anna.id] }, { name: 'Geschäftsführung', from: 500000, needed: 2, people: [anna.id, bert.id] }] })
})

describe('approval of invoices', () => {
  test('small amounts need none', async () => {
    await expect(call('startApproval', { ids: [invoice(9999)] })).rejects.toThrow('Für 99,99 € ist keine Freigabe nötig.')
    expect((await call('propose', { id: invoice(9999) })).block).toBeNull()
  })
  test('one step: only the named person, then it can be booked and paid', async () => {
    const id = invoice(20000)
    expect((await call('propose', { id })).block).toBe('Dieser Beleg braucht erst eine Freigabe.')
    await call('startApproval', { ids: [id] })
    expect(w.db.value<string>('SELECT href FROM notices WHERE userId = ? ORDER BY id DESC', [anna.id])).toBe(`/m/${c.id}/rechnungsfreigabe?beleg=${id}`)
    await expect(bert.call('documents.vote', { clientId: c.id, id, yes: true })).rejects.toThrow('andere Personen zuständig')
    await expect(call('vote', { id, yes: true })).rejects.toThrow('andere Personen zuständig')
    await expect(call('pay', { id, iban: 'DE02120300000000202051', amount: 20000, date: '2099-01-04' })).rejects.toThrow('wartet noch auf die Freigabe')
    expect((await anna.call('documents.approvals', { clientId: c.id }))[0]).toMatchObject({ id, mine: true, stepName: 'Einkauf' })
    expect(await anna.call('documents.vote', { clientId: c.id, id, yes: true })).toEqual({ status: 'approved' })
    const { paymentId } = await call('pay', { id, iban: 'DE02120300000000202051', amount: 20000, date: '2099-01-04' })
    expect(w.db.one<any>('SELECT name, amount, ref, purpose FROM bankPayments WHERE id = ?', [paymentId])).toEqual({ name: 'Holz Kern', amount: 20000, ref: `document:${id}`, purpose: 'supplier' })
    await expect(call('pay', { id, iban: 'DE02120300000000202051', amount: 20000, date: '2099-01-04' })).rejects.toThrow('steht schon in der Zahlungsliste')
  })
  test('taking the entry back keeps the release', async () => {
    const id = invoice(20000)
    await call('startApproval', { ids: [id] })
    await anna.call('documents.vote', { clientId: c.id, id, yes: true })
    const { ids: [entry] } = await w.call('ledger.post', { clientId: c.id, entries: [{ date: '2026-12-01', amount: 20000, side: 'S', account: '4980', contra: '1200', documentId: id }] })
    expect(await status(id)).toBe('booked')
    await w.call('ledger.remove', { clientId: c.id, id: entry })
    expect(await status(id)).toBe('approved')
  })
  test('four eyes: two steps, two different people', async () => {
    const id = invoice(600000)
    await call('startApproval', { ids: [id] })
    await anna.call('documents.vote', { clientId: c.id, id, yes: true })
    expect(await status(id)).toBe('approval')
    await anna.call('documents.vote', { clientId: c.id, id, yes: true })
    await expect(anna.call('documents.vote', { clientId: c.id, id, yes: true })).rejects.toThrow('zweite Person')
    expect(await status(id)).toBe('approval')
    await bert.call('documents.vote', { clientId: c.id, id, yes: true, comment: 'wie bestellt' })
    expect(await status(id)).toBe('approved')
    const { steps } = await call('get', { id })
    expect(steps.map((s: any) => [s.name, s.status, s.votes.length])).toEqual([['Einkauf', 'approved', 1], ['Geschäftsführung', 'approved', 2]])
  })
  test('no with a reason; a second round starts afresh', async () => {
    const id = invoice(30000)
    await call('startApproval', { ids: [id] })
    await expect(anna.call('documents.vote', { clientId: c.id, id, yes: false })).rejects.toThrow('kurz begründen')
    await anna.call('documents.vote', { clientId: c.id, id, yes: false, comment: 'falsche Menge' })
    expect((await call('propose', { id })).block).toMatch(/abgelehnt/)
    await call('startApproval', { ids: [id] })
    await anna.call('documents.vote', { clientId: c.id, id, yes: true })
    const { steps } = await call('get', { id })
    expect(steps.map((s: any) => [s.round, s.status])).toEqual([[2, 'approved'], [1, 'rejected']])
  })
  test('what waits three days is brought to mind once', async () => {
    const id = invoice(40000)
    await call('startApproval', { ids: [id] })
    w.db.run("UPDATE approvalSteps SET openedAt = '2026-01-01T00:00:00.000Z' WHERE documentId = ?", [id])
    const lines = () => w.db.value<number>("SELECT COUNT(*) FROM notices WHERE userId = ? AND title LIKE 'Erinnerung%'", [anna.id])
    remind(w.db)
    remind(w.db)
    expect(lines()).toBe(1)
  })
  test('settings refuse people without the right and four eyes with one person', async () => {
    const steps = (needed: 1 | 2, people: number[]) => ({ active: true, required: true, auto: false, steps: [{ name: 'Alle', from: 0, needed, people }] })
    const stranger = person(w, 'client', [])
    await expect(call('saveApprovalSettings', steps(1, [stranger.id]))).rejects.toThrow('kein Recht')
    await expect(call('saveApprovalSettings', steps(2, [anna.id]))).rejects.toThrow('zwei Personen')
    await expect(anna.call('documents.saveApprovalSettings', { clientId: c.id, ...steps(1, [anna.id]) })).rejects.toThrow('nur Ihre Kanzlei')
  })
})
