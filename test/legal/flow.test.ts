import { beforeAll, expect, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { renderPdf } from '../../src/server/pdf.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let mine: Client
let other: Client
let clerk: Actor
let reader: Actor
let bookkeeper: Actor
let outsider: Actor
let id: number
let foreign: number
const settings = { enabled: true, pattern: 'NNN/YY', iban: 'DE89370400440532013000', bank: 'Testbank', moneyDays: 14 }
const opponent = { role: 'opponent', name: 'Holzwerk Nord GmbH', street: 'Weg 1', zip: '20095', city: 'Hamburg' }
const refused = /gibt es nicht|fehlt das Recht/

beforeAll(async () => {
  w = await world()
  mine = testClient(w.db, { name: 'Meine GmbH' })
  other = testClient(w.db, { name: 'Fremde AG' })
  const staff = { kind: 'staff', role: 'staff', clients: [{ clientId: mine.id, perms: {} }] }
  clerk = await person(w, { ...staff, email: 'clerk@test.example', perms: { kanzlei: 'write', belege: 'write' } })
  reader = await person(w, { ...staff, email: 'reader@test.example', perms: { kanzlei: 'read' } })
  bookkeeper = await person(w, { ...staff, email: 'buch@test.example', perms: { belege: 'write', rewe: 'write' } })
  outsider = await person(w, { email: 'kunde@test.example', clients: [{ clientId: mine.id, perms: { belege: 'write' } }] })
})

test('off by default, then only the admin switches it on', async () => {
  await expect(clerk.call('legal.matters')).rejects.toThrow('ausgeschaltet')
  expect((await clerk.call('system.me')).legal).toBe(false)
  await expect(clerk.call('legal.saveSettings', settings)).rejects.toThrow()
  await expect(w.call('legal.saveSettings', { ...settings, iban: 'DE00' })).rejects.toThrow('IBAN')
  await w.call('legal.saveSettings', settings)
  expect((await clerk.call('system.me')).legal).toBe(true)
  id = (await clerk.call('legal.addMatter', { clientId: mine.id, title: 'Kaufpreis', area: 'civil', value: 1_000_000, parties: [opponent] })).id
  foreign = (await w.call('legal.addMatter', { clientId: other.id, title: 'Geheime Sache', area: 'labour' })).id
  expect((await clerk.call('legal.matter', { id })).number).toBe(`001/${today().slice(2, 4)}`)
  await expect(w.call('legal.saveSettings', { ...settings, enabled: false })).rejects.toThrow('offene Akten')
})

test('conflicts stop a new matter until the check is written down; hidden clients stay hidden', async () => {
  const against = { clientId: mine.id, title: 'Gegen Mandantin', area: 'civil', parties: [{ role: 'opponent', name: 'Fremde AG' }] }
  const hits = await clerk.call('legal.conflicts', { names: [{ name: 'Fremde AG', side: 'opponent' }] })
  expect(hits).toMatchObject([{ name: null, opposite: true, match: 'same' }])
  expect(JSON.stringify(hits)).not.toContain('Geheime')
  await expect(clerk.call('legal.addMatter', against)).rejects.toThrow('Möglicher Interessenkonflikt')
  await expect(clerk.call('legal.addMatter', { clientId: mine.id, title: 'x1', area: 'civil', parties: [{ role: 'opponent', name: 'Harmlos KG' }] })).resolves.toHaveProperty('id')
  const next = await clerk.call('legal.addMatter', { ...against, conflictNote: 'Mandat beendet, Einwilligung liegt vor' })
  expect((await clerk.call('legal.matter', { id: next.id })).conflictList).toHaveLength(1)
  expect(await w.call('legal.conflicts', { names: [{ name: 'Holzwerk Nord', side: 'client' }] })).toMatchObject([{ opposite: true, as: 'Gegner' }])
})

test('periods land in the deadline book and need a second look', async () => {
  const { ids } = await clerk.call('legal.addPeriod', { matterId: id, rule: 'berufung', event: '2026-12-01', linked: true, userId: null })
  expect(w.db.all('SELECT kind, due, strict, clientId FROM deadlines WHERE id IN (?, ?) ORDER BY due', ids)).toEqual([{ kind: 'court', due: '2027-01-04', strict: 1, clientId: mine.id }, { kind: 'court', due: '2027-02-01', strict: 1, clientId: mine.id }])
  expect(await clerk.call('practice.completeDeadlines', { ids })).toEqual({ waiting: 2 })
  await expect(clerk.call('practice.checkDeadline', { id: ids[0] })).rejects.toThrow('andere Person')
  await w.call('practice.checkDeadline', { id: ids[0] })
  await w.call('practice.checkDeadline', { id: ids[1] })
  await clerk.call('legal.saveHearing', { matterId: id, at: `${addDays(today(), 20)}T10:15`, kind: 'hearing', place: 'Saal 1', userId: null, note: null })
  expect((await clerk.call('legal.calendar')).filter((e: { matterId: number }) => e.matterId === id).map((e: { type: string }) => e.type)).toContain('hearing')
})

test('client money: never more out than in, and nothing is erased', async () => {
  const add = (direction: 'in' | 'out', amount: number) => clerk.call('legal.addMoney', { matterId: id, date: addDays(today(), -30), direction, amount, party: 'Holzwerk', purpose: 'Zahlung' })
  const first = await add('in', 50_000)
  await expect(add('out', 50_001)).rejects.toThrow('nur 500,00')
  const out = await add('out', 20_000)
  expect((await clerk.call('legal.clientMoney')).lines).toMatchObject([{ matterId: id, balance: 30_000, days: 30, late: true }])
  await expect(clerk.call('legal.cancelMoney', { id: first.id, reason: 'verbucht' })).rejects.toThrow('schon ausgezahlt')
  await clerk.call('legal.cancelMoney', { id: out.id, reason: 'falsche Akte' })
  expect((await clerk.call('legal.matter', { id })).money).toMatchObject({ balance: 50_000, entries: { length: 3 } })
  expect(() => w.db.run('DELETE FROM legalMoney')).toThrow('storniert')
  await expect(clerk.call('legal.setMatterStatus', { id, status: 'closed' })).rejects.toThrow('Anderkonto')
  await add('out', 50_000)
})

test('claim: payment through the Anderkonto closes it and lifts the limitation from the book', async () => {
  const debtor = (await clerk.call('legal.matter', { id })).parties[0].id
  const day = addDays(today(), -10)
  const c = await clerk.call('legal.addClaim', { matterId: id, title: 'Rechnung 1', debtorId: debtor, limitationFrom: day, entries: [{ date: day, kind: 'principal', text: 'Rechnung 1', amount: 100_000 }] })
  const watch = () => w.db.value<string>('SELECT status FROM deadlines WHERE ref = ? ORDER BY id DESC', [`legal:${id}:limitation:${c.id}`])
  expect(watch()).toBe('open')
  await expect(clerk.call('legal.saveClaim', { id: c.id, debtorId: 999 })).rejects.toThrow('Gegner in dieser Akte')
  await clerk.call('legal.saveClaimEntry', { claimId: c.id, date: day, kind: 'payment', text: 'Teil', amount: 40_000 })
  await clerk.call('legal.addMoney', { matterId: id, date: today(), direction: 'in', amount: 60_000, party: 'Holzwerk', purpose: 'Rest', claimId: c.id })
  expect((await clerk.call('legal.claims', { state: 'all' }))[0]).toMatchObject({ id: c.id, status: 'paid', total: 0, paid: 100_000 })
  expect(watch()).toBe('void')
  for (const paper of ['konto', 'mahnantrag', 'vollstreckungsbescheid']) expect((await clerk.fetch(`legal/matters/${id}/claims/${c.id}/${paper}`)).headers.get('content-type')).toBe('application/pdf')
  await clerk.call('legal.addMoney', { matterId: id, date: today(), direction: 'out', amount: 60_000, party: mine.name, purpose: 'Weiterleitung' })
})

test('fees become a draft invoice with number, rate and value of each fee (§ 10 RVG)', async () => {
  const input = { value: 1_000_000, vatPercent: 19, positions: [{ no: 3100 }, { no: 3104 }, { no: 7002 }] }
  const fee = await clerk.call('legal.saveFee', { matterId: id, title: 'Erste Instanz', calculation: { kind: 'rvg', input } })
  expect((await clerk.call('legal.fees', { matterId: id }))[0].total).toBe(196_350)
  const { invoiceId } = await clerk.call('legal.invoiceFee', { id: fee.id, advance: true, date: today() })
  const invoice = await w.call('practice.invoice', { id: invoiceId })
  expect(JSON.stringify(invoice)).toContain('Nr. 3100 VV RVG')
  expect(w.db.one('SELECT kind, status FROM feeInvoices WHERE id = ?', [invoiceId])).toEqual({ kind: 'advance', status: 'draft' })
  expect(w.db.value('SELECT gross FROM feeInvoices WHERE id = ?', [invoiceId])).toBe(196_350)
  await expect(clerk.call('legal.invoiceFee', { id: fee.id, advance: false, date: today() })).rejects.toThrow('schon eine Rechnung')
  await expect(clerk.call('legal.removeFee', { id: fee.id })).rejects.toThrow('Rechnung')
})

test('papers: filed for the office only, message with names the courts accept', async () => {
  const form = new FormData()
  form.append('file', new File([(await renderPdf({ content: 'Vertrag' })) as BlobPart], 'K 1: Vertrag.pdf'))
  const { ids } = (await (await clerk.fetch(`legal/matters/${id}/documents`, { method: 'POST', body: form })).json()) as { ids: number[] }
  expect((await clerk.fetch(`files/${mine.id}/${ids[0]}`)).status).toBe(200)
  for (const a of [bookkeeper, outsider]) expect((await a.fetch(`files/${mine.id}/${ids[0]}`)).status).toBeGreaterThanOrEqual(400)
  const message = await clerk.call('legal.saveMessage', { matterId: id, recipient: 'Landgericht Hamburg', safeId: null, reference: '3 O 1/26', subject: 'Klageschrift', body: 'Namens der Klägerin erheben wir Klage.', documents: ids })
  const zip = new TextDecoder('latin1').decode(await (await clerk.fetch(`legal/matters/${id}/messages/${message.id}/zip`)).arrayBuffer())
  expect(zip).toContain('01_Klageschrift_001_')
  expect(zip).toContain('02_Anlage_1_K_1_Vertrag.pdf')
  await clerk.call('legal.markSent', { id: message.id })
  await expect(clerk.call('legal.removeMessage', { id: message.id })).rejects.toThrow('gesendet')
  await expect(clerk.call('legal.writeLetter', { matterId: id, to: 'insurer', subject: 'Deckung', body: 'Bitte um Deckungszusage.' })).rejects.toThrow('Rechtsschutzversicherung')
  const letter = await clerk.call('legal.writeLetter', { matterId: id, to: 'opponent', subject: 'Zahlungsaufforderung', body: 'Bitte zahlen Sie bis Freitag.' })
  expect((await clerk.call('legal.matter', { id })).documents.map((d: { id: number }) => d.id)).toContain(letter.documentId)
})

test('rights: matters of other clients are closed everywhere', async () => {
  expect(JSON.stringify(await clerk.call('legal.matters', { state: 'all' }))).not.toContain('Geheime')
  const m = { matterId: foreign }
  const party = (await w.call('legal.saveParty', { ...m, role: 'opponent', name: 'Karl Gegner' })).id
  const money = (await w.call('legal.addMoney', { ...m, date: today(), direction: 'in', amount: 100, party: 'Karl', purpose: 'Zahlung' })).id
  const claim = (await w.call('legal.addClaim', { ...m, title: 'Fremde Forderung', debtorId: party, limitationFrom: today(), entries: [{ date: today(), kind: 'principal', text: 'Rechnung', amount: 100 }] })).id
  const fee = (await w.call('legal.saveFee', { ...m, title: 'Fremd', calculation: { kind: 'rvg', input: { value: 100, positions: [{ no: 2300 }] } } })).id
  const calls: [string, object][] = [
    ['matter', { id: foreign }], ['saveMatter', { id: foreign, title: 'Neu' }], ['setMatterStatus', { id: foreign, status: 'closed' }], ['addMatter', { clientId: other.id, title: 'Neu', area: 'civil' }], ['saveParty', { ...m, role: 'other', name: 'Neu' }], ['removeParty', { id: party }],
    ['addNote', { ...m, kind: 'note', text: 'Hallo' }], ['addPeriod', { ...m, rule: 'berufung', event: today(), userId: null }], ['addDate', { ...m, title: 'Neu', due: today(), strict: true, userId: null }], ['saveHearing', { ...m, at: `${today()}T10:00`, kind: 'hearing', place: null, userId: null, note: null }],
    ['clientPapers', m], ['linkDocuments', { ...m, ids: [1] }], ['addTime', { ...m, date: today(), minutes: 5, text: 'Hallo', billable: false }], ['addTask', { ...m, title: 'Neu', due: null, userId: null }], ['letterDraft', { ...m, kind: 'info' }], ['writeLetter', { ...m, to: 'client', subject: 'Hallo', body: 'Ein langer Text.' }],
    ['fees', m], ['saveFee', { ...m, title: 'Neu', calculation: { kind: 'rvg', input: { value: 100, positions: [{ no: 2300 }] } } }], ['removeFee', { id: fee }], ['invoiceFee', { id: fee, advance: false, date: today() }], ['addMoney', { ...m, date: today(), direction: 'in', amount: 1, party: 'Karl', purpose: 'Zahlung' }], ['cancelMoney', { id: money, reason: 'falsch' }],
    ['claim', { id: claim }], ['saveClaim', { id: claim, title: 'Neu' }], ['saveClaimEntry', { claimId: claim, date: today(), kind: 'payment', text: 'Zahlung', amount: 1 }], ['addClaim', { ...m, title: 'Neu', debtorId: null, limitationFrom: today(), entries: [{ date: today(), kind: 'principal', text: 'Rechnung', amount: 1 }] }],
  ]
  for (const [name, input] of calls) {
    const error = await clerk.call(`legal.${name}`, input).then(() => `${name} went through`, (e: Error) => e.message)
    expect(error).toMatch(refused)
  }
  for (const path of [`fees/${fee}/pdf`, 'money/pdf', `claims/${claim}/konto`]) expect((await clerk.fetch(`legal/matters/${foreign}/${path}`)).status).toBeGreaterThanOrEqual(400)
  // A row of another matter behind the number of an own one.
  expect((await clerk.fetch(`legal/matters/${id}/claims/${claim}/konto`)).status).toBe(404)
  await expect(clerk.call('legal.addMoney', { matterId: id, date: today(), direction: 'in', amount: 1, party: 'Karl', purpose: 'Zahlung', claimId: claim })).rejects.toThrow(refused)
  await expect(reader.call('legal.addNote', { matterId: id, kind: 'note', text: 'Hallo' })).rejects.toThrow(refused)
  expect((await reader.call('legal.matter', { id })).id).toBe(id)
  for (const a of [bookkeeper, outsider]) await expect(a.call('legal.matters')).rejects.toThrow()
})

test('a finished matter is put away and stays closed for changes', async () => {
  await clerk.call('legal.setMatterStatus', { id, status: 'closed' })
  const row = await clerk.call('legal.matter', { id })
  expect([row.status, row.keepUntil]).toEqual(['closed', `${Number(today().slice(0, 4)) + 6}-12-31`])
  await expect(clerk.call('legal.addNote', { matterId: id, kind: 'note', text: 'Hallo' })).rejects.toThrow('abgelegt')
  await clerk.call('legal.setMatterStatus', { id, status: 'open' })
})
