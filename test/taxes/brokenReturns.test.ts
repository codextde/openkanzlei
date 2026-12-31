import { afterAll, beforeAll, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { getClient } from '../../src/server/access.ts'
import { runJob } from '../../src/server/jobs.ts'
import type { Client } from '../../src/server/module.ts'
import { modules } from '../../src/server/modules/index.ts'
import { kstFigures } from '../../src/server/modules/taxes/corporate.ts'
import { membersOf } from '../../src/server/modules/taxes/taxGroup.ts'
import { concernedByVat } from '../../src/server/modules/vat/concerned.ts'
import { testClient, type World, world } from '../helpers.ts'

/** One return nobody can read: whose tax stops, and whose does not. */
setDefaultTimeout(180_000)
const at = '2026-01-01T00:00:00.000Z'
let w: World
let parent: Client
let child: Client
let returnId: number
const log = spyOn(console, 'error').mockImplementation(() => {})
const add = (clientId: number, kind: string, data: object, more: object = {}) => w.db.insert('taxReturns', { clientId, kind, year: 2026, data: JSON.stringify(data), createdAt: at, updatedAt: at, ...more })
/** Cuts off the end, as a disk or a hand would. */
const cut = (id: number, column = 'data') => w.db.run(`UPDATE taxReturns SET ${column} = substr(${column}, 1, length(${column}) - 1) WHERE id = ?`, [id])

beforeAll(async () => {
  w = await world()
  parent = testClient(w.db, { name: 'Mutter GmbH' })
  child = testClient(w.db, { name: 'Tochter GmbH' })
  returnId = add(child.id, 'kst', { result: [{ id: '1', values: { profit: 90_000_00 } }], control: [{ id: '1', values: { controlled: true, since: '2020-01-01', parent: parent.id } }] })
  expect(kstFigures(w.db, getClient(w.db, parent.id), 2026).result.taxableIncome).toBe(90_000_00)
  cut(returnId)
})
afterAll(() => (log.mockRestore(), rmSync(w.db.dir, { recursive: true, force: true })))

test('the tax of the parent is not saved without the income of the subsidiary (§ 14 KStG)', async () => {
  const name = `Nicht lesbar: Körperschaftsteuererklärung, Nummer ${returnId}.`
  expect(() => membersOf(w.db, parent.id, 2026)).toThrow(name)
  await expect(w.call('taxes.open', { clientId: parent.id, kind: 'kst', year: 2026 })).rejects.toThrow(name)
  expect(w.db.value('SELECT COUNT(*) FROM taxReturns WHERE clientId = ?', [parent.id])).toBe(0)
})
test('the same after the return was handed in, and its working copy is the broken one', () => {
  const { id } = testClient(w.db, { name: 'Zweite Tochter GmbH' })
  const other = testClient(w.db, { name: 'Zweite Mutter GmbH' })
  const data = { result: [{ id: '1', values: { profit: 1_00 } }], control: [{ id: '1', values: { controlled: true, since: '2020-01-01', parent: other.id } }] }
  const row = add(id, 'kst', {}, { filedData: JSON.stringify(data), status: 'filed', filedAt: at })
  cut(row)
  expect(membersOf(w.db, other.id, 2026).map((c) => c.id)).toEqual([id])
  cut(row, 'filedData')
  expect(() => membersOf(w.db, other.id, 2026)).toThrow('Nicht lesbar')
})
test('a company outside of the group keeps its tax', async () => {
  const { id } = testClient(w.db, { name: 'Fremde GmbH' })
  expect((await w.call('taxes.open', { clientId: id, kind: 'kst', year: 2026 })).id).toBeGreaterThan(0)
})
test('the list of all clients opens, and the client with the broken return keeps its pages for VAT', async () => {
  const { id } = testClient(w.db, { name: 'Privat', legalForm: 'privat', vatMethod: 'none', vatPeriod: 'none' })
  const broken = add(id, 'est', {})
  expect(concernedByVat(w.db, id).size).toBe(0)
  cut(broken)
  expect(((await w.call('clients.list', {})) as { id: number }[]).map((c) => c.id)).toContain(id)
  expect(concernedByVat(w.db, id).size).toBe(1)
  // A firm whose owner has the tax office of another town asks all income tax returns.
  const firm = testClient(w.db, { name: 'Laden', legalForm: 'einzelunternehmen', taxOffice: '2801' })
  expect(Array.isArray((await w.call('taxes.income', { clientId: firm.id })).owners)).toBe(true)
})
test('the daily job goes on after a client it cannot read, and says which one', async () => {
  const last = testClient(w.db, { name: 'Letzte GmbH' })
  const row = add(last.id, 'kst', { result: [{ id: '1', values: { profit: 10_000_00 } }] }, { total: 777 })
  for (const job of modules.taxes.jobs!) await runJob(w.db, { ...job, key: `job.taxes.${job.name}` })
  expect(w.db.value('SELECT total FROM taxReturns WHERE id = ?', [row])).not.toBe(777)
  const notes = w.db.all<{ title: string; text: string }>("SELECT title, text FROM notices WHERE title LIKE 'Summen der Steuererklärungen%'")
  expect(notes.map((n) => n.text).join('\n')).toContain(`Tochter GmbH (${child.number}): Nicht lesbar: Steuererklärung`)
  expect(w.db.value<string>("SELECT error FROM jobRuns WHERE key = 'job.taxes.taxes.totals' ORDER BY id DESC LIMIT 1")).toContain('Tochter GmbH')
})
