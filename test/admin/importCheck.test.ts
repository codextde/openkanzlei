import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Client } from '../../src/server/module.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { bring, bytes, exportOf, type Files, rows, tampered, upload } from './archives.ts'

setDefaultTimeout(60_000)
let there: World
let here: World
let archive: Uint8Array
let alpha: Client
const at = '2026-05-04T08:00:00.000Z'
const notice = { reason: '10', start: '2026-05-01', end: null, due: '2026-06-10', personGroup: '101', contributionGroup: '1111', insurer: '15027365', pay: null, pensionPay: null, midijob: 0, moved: null }

beforeAll(async () => {
  there = await world()
  here = await world()
  const { db } = there
  alpha = testClient(db, { name: 'Alpha GmbH' })
  const clientId = alpha.id
  saveDocument(db, { clientId, name: 'Rechnung.pdf', mime: 'application/pdf', bytes: bytes('Rechnung'), kind: 'invoice_in', date: '2026-03-05' })
  const employeeId = db.insert('employees', { clientId, number: 1, firstName: 'Lea', lastName: 'Berg', start: '2026-05-01', createdAt: at })
  db.insert('payNotices', { clientId, employeeId, key: '10:2026-05-01', reason: '10', start: '2026-05-01', due: '2026-06-10', data: JSON.stringify(notice), createdAt: at })
  db.insert('recurring', { clientId, kind: 'repeat', name: 'Miete', every: 'month', day: 1, start: '2026-01', entry: JSON.stringify({ account: '4210', contra: '1200', amount: 150_000, side: 'S', text: 'Miete' }), createdAt: at })
  const importId = db.insert('exchangeImports', { clientId, package: 'p', kind: 'master', name: 'Kunden.csv', sha: 'a'.repeat(64), status: 'done', createdAt: at })
  db.insert('exchangeImportItems', { importId, entity: 'partner', key: '1', before: JSON.stringify({ name: 'Alt GmbH' }) })
  archive = await exportOf(there, clientId)
})
afterAll(() => [there, here].forEach((w) => rmSync(w.db.dir, { recursive: true, force: true })))

const stored = () => [here.db.value('SELECT COUNT(*) FROM clients'), here.db.value('SELECT COUNT(*) FROM documents'), existsSync(join(here.db.dir, 'files')) ? (readdirSync(join(here.db.dir, 'files'), { recursive: true }) as string[]).filter((n) => n.length > 60).length : 0]
/** Brings the export in with one field written over, and gives what the program says. */
async function refused(table: string, change: Record<string, unknown> | ((files: Files) => void)): Promise<string> {
  const before = stored()
  const changed = tampered(archive, (files) => (typeof change === 'function' ? change(files) : rows(files, table, (row) => Object.assign(row, change))))
  const said = await bring(here, [changed], 4711).then(() => 'taken in', (e: Error) => e.message)
  expect(stored()).toEqual(before)
  return said
}
const sentence = (table: string, why: string) => new RegExp(`^Die Tabelle „${table}“ im Auszug stimmt nicht: In der Zeile mit der Nummer \\d+ ${why}\\. Es wird nichts eingelesen\\.$`)

test('broken JSON is refused with table, row and field, before anything is written', async () => {
  expect(await refused('payNotices', { data: '{"reason":' })).toMatch(sentence('payNotices', 'ist „data“ unlesbar'))
  expect(await refused('recurring', { entry: 'Miete' })).toMatch(sentence('recurring', 'ist „entry“ unlesbar'))
  expect(await refused('clients', { settings: '{' })).toMatch(sentence('clients', 'ist „settings“ unlesbar'))
})

test('the preview says it already', async () => {
  const id = await upload(here, [tampered(archive, (files) => rows(files, 'payNotices', (row) => (row.data = '[')))])
  await expect(here.call('system.importPreview', { id })).rejects.toThrow('ist „data“ unlesbar')
})

test('JSON of another shape is refused with the field inside of it', async () => {
  const data = (change: object) => refused('payNotices', { data: JSON.stringify({ ...notice, ...change }) })
  expect(await refused('payNotices', { data: '7' })).toMatch(sentence('payNotices', 'stimmt „data“ nicht: Eine Angabe hat die falsche Form'))
  expect(await data({ insurer: { a: 1 } })).toMatch(sentence('payNotices', 'stimmt „data.insurer“ nicht: Eine Angabe hat die falsche Form'))
  expect(await data({ due: undefined })).toMatch(sentence('payNotices', 'stimmt „data.due“ nicht: Eine Angabe fehlt'))
  expect(await data({ start: '2026-02-31' })).toMatch(sentence('payNotices', 'stimmt „data.start“ nicht: Ein Datum gibt es nicht'))
  expect(await data({ reason: 'gibt es nicht' })).toMatch(sentence('payNotices', 'stimmt „data.reason“ nicht: Eine Auswahl gibt es nicht'))
})

test('numbers without an end are refused, inside of JSON and beside it', async () => {
  expect(await refused('payNotices', { data: JSON.stringify(notice).replace('"pay":null', '"pay":1e999') })).toContain('stimmt „data.pay“ nicht')
  expect(await refused('recurring', (files) => { files['einlesen/recurring.jsonl'] = bytes(new TextDecoder().decode(files['einlesen/recurring.jsonl']).replace('"month",1,', '"month",1e999,')) })).toContain('Es wird nichts eingelesen.')
})

test('a day or a month that does not exist is refused', async () => {
  expect(await refused('payNotices', { due: '2026-13-01' })).toMatch(sentence('payNotices', 'ist „due“ kein gültiges Datum'))
  expect(await refused('employees', { start: '<script>' })).toMatch(sentence('employees', 'ist „start“ kein gültiges Datum'))
  expect(await refused('recurring', { start: '2026-00' })).toMatch(sentence('recurring', 'ist „start“ kein gültiges Datum'))
  expect(await refused('payNotices', { createdAt: 'gestern' })).toMatch(sentence('payNotices', 'ist „createdAt“ kein gültiges Datum'))
})

test('a value the table itself forbids is named with its row', async () => {
  expect(await refused('payNotices', { state: 'kaputt' })).toMatch(sentence('payNotices', "passt ein Wert nicht zu „state IN \\('open','submitted','replaced'\\)“"))
})

test('a kept value cannot name columns the import never wrote', async () => {
  const before = JSON.stringify({ 'name" = (SELECT password FROM users) --': 'x' })
  expect(await refused('exchangeImportItems', { before })).toMatch(sentence('exchangeImportItems', 'stimmt „before.*“ nicht: .*'))
})

test('exports of other versions pass: keys nobody knows are kept, optional ones may be missing', async () => {
  const { moved: _, ...older } = notice
  const client = await bring(here, [tampered(archive, (files) => rows(files, 'payNotices', (row) => (row.data = JSON.stringify({ ...older, later: { a: 1 } }))))], 4712)
  expect(JSON.parse(here.db.value<string>('SELECT data FROM payNotices WHERE clientId = ?', [client.id])!)).toEqual({ ...older, later: { a: 1 } })
})
