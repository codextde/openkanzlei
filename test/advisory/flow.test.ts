import { beforeAll, expect, test } from 'bun:test'
import { caseKinds, type CaseKind } from '../../src/core/advisory/cases.ts'
import type { Client } from '../../src/server/module.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let mine: Client
let other: Client
let clerk: Actor
let reader: Actor
let foreign: number

beforeAll(async () => {
  w = await world()
  mine = testClient(w.db, { name: 'Meine GmbH' })
  other = testClient(w.db, { name: 'Fremde GmbH' })
  const staff = { kind: 'staff', role: 'staff', clients: [{ clientId: mine.id, perms: {} }] }
  clerk = await person(w, { ...staff, email: 'clerk@test.example', perms: { beratung: 'write' } })
  reader = await person(w, { ...staff, email: 'reader@test.example', perms: { beratung: 'read' } })
  foreign = (await w.call('advisory.addCase', { clientId: other.id, kind: 'valuation' })).id
})
const pdf = async (a: { fetch: Actor['fetch'] }, path: string) => {
  const r = await a.fetch(path)
  return { status: r.status, start: new TextDecoder().decode((await r.arrayBuffer()).slice(0, 5)) }
}

test('every kind of case is created, printed and changed', async () => {
  for (const kind of Object.keys(caseKinds) as CaseKind[]) {
    const { id } = await clerk.call('advisory.addCase', { clientId: mine.id, kind })
    const row = await clerk.call('advisory.case', { clientId: mine.id, id })
    expect(row.title).toBe(caseKinds[kind])
    expect(await clerk.call('advisory.saveCase', { clientId: mine.id, id, version: row.version, input: row.input, notes: 'Unser Rat' })).toEqual({ version: row.version + 1 })
    expect(await pdf(clerk, `advisory/${mine.id}/cases/${id}/pdf`)).toEqual({ status: 200, start: '%PDF-' })
  }
})

test('two people on one case: the later one is told, nothing is lost', async () => {
  const { id } = await clerk.call('advisory.addCase', { clientId: mine.id, kind: 'loans', title: 'Maschine' })
  const { version, input } = await clerk.call('advisory.case', { clientId: mine.id, id })
  await w.call('advisory.saveCase', { clientId: mine.id, id, version, title: 'Maschine neu' })
  await expect(clerk.call('advisory.saveCase', { clientId: mine.id, id, version, input })).rejects.toThrow('inzwischen geändert')
  await expect(clerk.call('advisory.saveCase', { clientId: mine.id, id, version: version + 1, input: { amount: 'viel' } })).rejects.toThrow('Eingabe passt nicht')
  const copy = await clerk.call('advisory.addCase', { clientId: mine.id, kind: 'loans', from: id })
  expect((await clerk.call('advisory.case', { clientId: mine.id, id: copy.id })).title).toBe('Maschine neu 2')
})

test('a gift of money comes back without the questions about a business', async () => {
  const { id } = await clerk.call('advisory.addCase', { clientId: mine.id, kind: 'gift', title: 'Geld' })
  expect((await clerk.call('advisory.case', { clientId: mine.id, id })).input.scenarios[0].transfers[0].items[0]).not.toHaveProperty('business')
})

test('the PDF goes into the documents of the client', async () => {
  const { id } = await clerk.call('advisory.addCase', { clientId: mine.id, kind: 'legalForm', title: 'Für das Gespräch' })
  const { documentId } = await clerk.call('advisory.fileCase', { clientId: mine.id, id })
  expect(w.db.one('SELECT clientId, title, kind FROM documents WHERE id = ?', [documentId])).toEqual({ clientId: mine.id, title: 'Für das Gespräch', kind: 'report' })
})

test('rights: other clients are closed, reading is not writing', async () => {
  const refused = /gibt es nicht|fehlt das Recht/
  for (const [name, input] of [['cases', { kind: 'valuation' }], ['case', { id: foreign }], ['addCase', { kind: 'valuation' }], ['saveCase', { id: foreign, version: 1 }], ['removeCase', { id: foreign }], ['fileCase', { id: foreign }], ['bookFigures', {}], ['rating', {}]] as const) {
    await expect(clerk.call(`advisory.${name}`, { clientId: other.id, ...input })).rejects.toThrow(refused)
  }
  // The id belongs to another client than the one named.
  for (const name of ['case', 'removeCase', 'fileCase']) await expect(clerk.call(`advisory.${name}`, { clientId: mine.id, id: foreign })).rejects.toThrow('gibt es nicht')
  await expect(clerk.call('advisory.addCase', { clientId: mine.id, kind: 'valuation', from: foreign })).rejects.toThrow('gibt es nicht')
  expect((await pdf(clerk, `advisory/${other.id}/cases/${foreign}/pdf`)).status).toBeGreaterThanOrEqual(400)
  expect((await pdf(clerk, `advisory/${mine.id}/cases/${foreign}/pdf`)).status).toBe(404)
  await expect(reader.call('advisory.addCase', { clientId: mine.id, kind: 'valuation' })).rejects.toThrow(refused)
  expect(await reader.call('advisory.cases', { clientId: mine.id, kind: 'valuation' })).toBeArray()
})
