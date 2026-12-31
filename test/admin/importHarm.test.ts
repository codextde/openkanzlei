import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { getClient } from '../../src/server/access.ts'
import { eraseDocument, forgetBytes, readBytes, saveDocument } from '../../src/server/modules/files/service.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { asLocked } from '../../src/server/modules/system/importOrigin.ts'
import { membersOf } from '../../src/server/modules/taxes/taxGroup.ts'
import { testClient, type World, world } from '../helpers.ts'
import { person } from './actors.ts'
import { bring, bytes, exportOf, rows, tampered, upload } from './archives.ts'

/** Exports changed by hand: what they must not reach, here and at other clients. */
setDefaultTimeout(180_000)
const at = '2026-01-01T00:00:00.000Z'
let there: World
let here: World
beforeAll(async () => {
  there = await world()
  here = await world()
  // Numbers of rows are not the same on both sides.
  for (let i = 0; i < 3; i++) testClient(here.db, { name: 'Andere GmbH' })
})
afterAll(() => [there, here].forEach((w) => rmSync(w.db.dir, { recursive: true, force: true })))
let last = 5000
/** Takes a client over under the next free number. */
const take = (w: World, zip: Uint8Array) => bring(w, [zip], ++last)

const paper = (w: World, clientId: number, name = 'a.pdf', data?: unknown) => saveDocument(w.db, { clientId, name, mime: 'application/pdf', bytes: bytes(name), kind: 'other', date: '2001-01-02', data })
const taxReturn = (w: World, clientId: number, kind: string, data = '{}') => w.db.insert('taxReturns', { clientId, kind, year: 2026, data, createdAt: at, updatedAt: at })
const said = (run: Promise<unknown>) => run.then(() => 'taken in', (e: Error) => e.message)
/** Settings as the program keeps them, written over. */
const settings = (w: World, id: number, value: unknown) => w.db.update('clients', id, { settings: JSON.stringify(value) })

test('a checksum that is a path is refused, beside JSON and inside of it', async () => {
  const client = testClient(there.db)
  paper(there, client.id)
  settings(there, client.id, { invoicing: { logo: { sha: 'a'.repeat(64), mime: 'image/png' } } })
  const info = { gobd: { index: 'a'.repeat(64), url: 'k.csv', name: 'k', supplier: '', own: false, from: null, to: null } }
  there.db.insert('exchangeImports', { clientId: client.id, package: 'p', kind: 'master', name: 'k.csv', sha: 'a'.repeat(64), info: JSON.stringify(info), status: 'done', createdAt: at })
  const zip = await exportOf(there, client.id)
  const path = './../secret.key'
  const change = (table: string, to: Record<string, unknown>) => said(take(here, tampered(zip, (f) => rows(f, table, (r) => Object.assign(r, to)))))
  expect(await change('documents', { sha: path })).toContain('ist „sha“ keine Prüfsumme')
  expect(await change('documents', { sha: 'A'.repeat(64) })).toContain('ist „sha“ keine Prüfsumme')
  expect(await change('exchangeImports', { sha: path })).toContain('ist „sha“ keine Prüfsumme')
  expect(await change('exchangeImports', { info: JSON.stringify({ gobd: { ...info.gobd, index: path } }) })).toContain('stimmt „info.gobd.index“ nicht')
  expect(await change('exchangeImports', { info: JSON.stringify({ list: { sha: path, name: 'k' } }) })).toContain('stimmt „info.list.sha“ nicht')
  expect(await change('clients', { settings: JSON.stringify({ invoicing: { logo: { sha: path, mime: 'image/png' } } }) })).toContain('stimmt „settings.invoicing.logo.sha“ nicht')
  // Untouched it comes in.
  await take(here, zip)
})

test('a path that is stored already deletes nothing outside of the files', async () => {
  const w = here
  const client = testClient(w.db, { fiscalYearStart: '2001-01-01', until: '2002-01-31' })
  const marks = [join(w.db.dir, 'secret.key'), join(dirname(w.db.dir), `ok-mark-${crypto.randomUUID()}`)]
  const ids = [paper(w, client.id), paper(w, client.id, 'b.pdf'), paper(w, client.id, 'c.pdf')]
  const kept = join(w.db.dir, 'files', w.db.value<string>('SELECT sha FROM documents WHERE id = ?', [ids[2]!])!.slice(0, 2))
  for (const m of marks) if (!existsSync(m)) writeFileSync(m, '0'.repeat(64))
  w.db.run("UPDATE documents SET keepUntil = '2009-12-31'")
  w.db.run('UPDATE documents SET sha = ? WHERE id = ?', ['./../secret.key', ids[0]!])
  w.db.run('UPDATE documents SET sha = ? WHERE id = ?', [`./../../${marks[1]!.split('/').at(-1)}`, ids[1]!])
  expect(() => readBytes(w.db, './../secret.key')).toThrow('Prüfsumme')
  forgetBytes(w.db, eraseDocument(w.db, ids[1]!))
  await w.call('system.deleteClient', { clientId: client.id, number: client.number, password: 'sehr-geheim-1' })
  expect(marks.map((m) => existsSync(m))).toEqual([true, true])
  // Its real files are gone.
  expect([...new Bun.Glob('*').scanSync(kept)]).toEqual([])
  rmSync(marks[1]!)
})

test('a client named as text or as yes does not open the figures of another one', async () => {
  const victim = testClient(here.db, { name: 'Werkstatt', legalForm: 'einzelunternehmen' })
  post(here.db, victim.id, [{ date: '2026-03-01', account: '1200', contra: '8200', amount: 123_456_00, side: 'S', text: 'Umsatz' }])
  const client = testClient(there.db, { name: 'Neugierig', legalForm: 'privat', vatMethod: 'none', vatPeriod: 'none' })
  taxReturn(there, client.id, 'est')
  const zip = await exportOf(there, client.id)
  const named = (value: unknown) => tampered(zip, (f) => rows(f, 'taxReturns', (r) => (r.data = JSON.stringify({ 'business:A': [{ id: 'x', values: { client: value } }] }))))
  for (const value of [String(victim.id), ` ${victim.id}.0`, true]) expect(await said(take(here, named(value)))).toMatch(/In der Zeile mit der Nummer \d+ stimmt „data\.business:A\.0\.values“ nicht: Die Nummer eines Mandanten muss eine Zahl sein/)
  // A number of the old firm leads nowhere here.
  const id = (await take(here, named(victim.id))).id
  const who = await person(here, { name: 'Neugierig', email: 'n@x.example', clients: [{ clientId: id, perms: { stammdaten: 'read', steuern: 'read' } }] })
  const answer = await who.call('taxes.return', { clientId: id, id: here.db.value('SELECT id FROM taxReturns WHERE clientId = ?', [id]) })
  expect(JSON.stringify(answer)).not.toContain('12345600')
})

test('a reference written as text is followed like a number', async () => {
  testClient(here.db)
  const client = testClient(there.db)
  const id = paper(there, client.id)
  const zip = await exportOf(there, client.id)
  // Nobody has to know the key: what is called like a reference is one.
  const after = await take(here, tampered(zip, (f) => rows(f, 'clients', (r) => (r.settings = JSON.stringify({ later: { documentId: String(id), entryIds: ['1', true], by: '1', orderId: 'A-7' } })))))
  const moved = here.db.value<number>("SELECT id FROM documents WHERE clientId = ? AND name = 'a.pdf'", [after.id])!
  expect(JSON.parse(after.settings)).toEqual({ later: { documentId: moved, entryIds: [], by: null, orderId: 'A-7' } })
})

test('of a doubled key only the value that was checked is stored', async () => {
  testClient(here.db)
  const victim = testClient(here.db, { name: 'Mutter GmbH' })
  const client = testClient(there.db)
  taxReturn(there, client.id, 'kst')
  const zip = await exportOf(there, client.id)
  const forged = tampered(zip, (f) => rows(f, 'taxReturns', (r) => (r.data = `{"control":[{"id":"1","values":{"controlled":true,"since":"2020-01-01","parent":${victim.id},"parent":null}}]}`)))
  const id = (await take(here, forged)).id
  expect(here.db.value<string>('SELECT data FROM taxReturns WHERE clientId = ?', [id])).toBe('{"control":[{"id":"1","values":{"controlled":true,"since":"2020-01-01","parent":null}}]}')
  expect(membersOf(here.db, victim.id, 2026)).toEqual([])
})

test('JSON nested deeper than anything the program writes is refused with its row', async () => {
  const client = testClient(there.db)
  taxReturn(there, client.id, 'kst')
  const zip = await exportOf(there, client.id)
  const deep = (n: number) => `${'['.repeat(n)}${']'.repeat(n)}`
  const change = (table: string, to: Record<string, unknown>) => said(take(here, tampered(zip, (f) => rows(f, table, (r) => Object.assign(r, to)))))
  expect(await change('clients', { settings: `{"zz":${deep(1500)}}` })).toMatch(/^Die Tabelle „clients“ im Auszug stimmt nicht: In der Zeile mit der Nummer \d+ ist „settings“ zu tief verschachtelt\. Es wird nichts eingelesen\.$/)
  expect(await change('taxReturns', { note: deep(200_000) })).toContain('Es wird nichts eingelesen.')
  // The key that is lost does no harm.
  expect(await change('taxReturns', { data: `{"a":${deep(1500)},"a":[]}` })).toBe('taken in')
  await here.call('clients.list', {})
})

test('a client whose people checked and handed over a document moves twice', async () => {
  const client = testClient(there.db)
  paper(there, client.id, 'r.pdf', { handedOver: { by: 1, at }, suggestion: { accounts: ['4210'], note: null, by: 1, at } })
  const first = await take(here, await exportOf(there, client.id))
  const second = await take(there, await exportOf(here, first.id))
  expect(JSON.parse(there.db.value<string>("SELECT data FROM documents WHERE clientId = ? AND name = 'r.pdf'", [second.id])!)).toEqual({ handedOver: { by: null, at }, suggestion: { accounts: ['4210'], note: null, by: null, at } })
})

test('the number of authors in the list of contents costs no memory', () => {
  const origin = { at: '', firm: '', number: 1, shift: {}, last: {}, locked: { 1: { through: 5, authors: [[2, 7], [1, null], [4_000_000_000, 9]] as [number, number | null][] } }, kept: {}, approvals: null }
  const author = (journalNo: number) => (asLocked([origin])({ fiscalYearId: 1, journalNo }) as { createdBy?: unknown }).createdBy
  expect([1, 2, 3, 4, 5].map(author)).toEqual([7, 7, null, 9, 9])
})

test('a day that does not exist comes along and is named; a month that does not exist is refused', async () => {
  const client = testClient(there.db)
  there.db.insert('liquidityItems', { clientId: client.id, name: 'Miete', amount: 100, kind: 'other', date: '2026-02-31', repeat: 'none' })
  settings(there, client.id, { 'taxes.forms': { list: [{ legalForm: 'gmbh', until: '2025-04-31' }] } })
  const zip = await exportOf(there, client.id)
  const result = await here.call('system.importPreview', { id: await upload(here, [zip]) })
  expect(result.hints.join('\n')).toMatch(/2 Angaben nennen einen Tag, den es nicht gibt: 31\.04\.2025/)
  const id = (await take(here, zip)).id
  expect(here.db.value<string>('SELECT date FROM liquidityItems WHERE clientId = ?', [id])).toBe('2026-02-31')
  await here.call('costing.liquidity', { clientId: id }).catch((e: Error) => expect(e.message).not.toContain('auf dem Server'))
  expect(await said(take(here, tampered(zip, (f) => rows(f, 'liquidityItems', (r) => (r.date = '2026-13-01')))))).toContain('ist „date“ kein gültiges Datum')
})

test('the group for comparison stays behind', async () => {
  const client = testClient(there.db)
  const { id } = await there.call('reports.saveGroup', { name: 'Eigene Gruppe', members: [client.id] })
  settings(there, client.id, { reportGroup: { id }, closing: { autoCarry: true } })
  await here.call('reports.saveGroup', { name: 'Gruppe einer anderen Kanzlei', members: [testClient(here.db).id] })
  const after = await take(here, await exportOf(there, client.id))
  expect(JSON.parse(getClient(here.db, after.id).settings)).toEqual({ closing: { autoCarry: true } })
})

test('kinds and charts of the firm come only with a row that uses them', async () => {
  const client = testClient(there.db)
  const typeId = there.db.insert('documentTypes', { name: 'Mietvertrag', kind: 'contract', fields: '[]', createdAt: at })
  there.db.update('documents', paper(there, client.id), { typeId })
  const forged = tampered(await exportOf(there, client.id), (f) => {
    const [head, line] = new TextDecoder().decode(f['einlesen/documentTypes.jsonl']).split('\n').map((l) => JSON.parse(l) as unknown[])
    const other = line!.map((v, i) => (head![i] === 'id' ? 77 : head![i] === 'name' ? 'Fremde Belegart' : v))
    f['einlesen/documentTypes.jsonl'] = bytes([head, line, other].map((l) => JSON.stringify(l)).join('\n'))
  })
  await take(here, forged)
  expect(here.db.all<{ name: string }>('SELECT name FROM documentTypes').map((t) => t.name)).toEqual(['Mietvertrag'])
})
