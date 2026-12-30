import { Database } from 'bun:sqlite'
import { beforeAll, expect, test } from 'bun:test'
import { addDays, formatDate, today } from '../../../src/core/dates.ts'
import type { Client } from '../../../src/server/module.ts'
import { addLaw, loadLaw } from '../../../src/server/modules/legal/library.ts'
import { librarySchema, libraryVersionSchema } from '../../../src/server/modules/legal/schema.ts'
import { type Actor, person } from '../../admin/actors.ts'
import { testClient, type World, world } from '../../helpers.ts'
import { ustg, zip } from './samples.ts'

let w: World
let clerk: Actor
let [mine, other]: Client[] = []
let id: number
const slug = 'ustg_1980'
const load = (xml: string) => loadLaw(w.db, id, async () => ({ status: 200, body: zip('BJNR119530979.xml', xml), modified: null }))
/** § 19 Abs. 1 UStG as it read until the end of 2024: 22,000 instead of 25,000 euros (Jahressteuergesetz 2024, Art. 24). */
const until2024 = () => ustg('zuletzt geändert durch Art. 1 G v. 1.7.2024 I Nr. 100').replace('25 000', '22 000')
/** The change announced for 1 January 2027 is in the text now. */
const later = () => ustg('zuletzt geändert durch Art. 14 G v. 21.12.2026 I Nr. 408').replace(/<standangabe checked="ja"><standtyp>Hinweis[\s\S]*?<\/standangabe>/, '').replace('25 000', '30 000')
const upload = (who: { cookie: string }, file: [string, Uint8Array | string], fields: Record<string, string>, path = `legal/laws/${id}/version`) => {
  const form = new FormData()
  form.append('file', new File([file[1] as BlobPart], file[0]))
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  return w.fetch(path, { method: 'POST', body: form, headers: { cookie: who.cookie } })
}
const notices = (userId: number) => w.db.all<{ title: string; text: string; href: string }>('SELECT title, text, href FROM notices WHERE userId = ? ORDER BY id', [userId])

beforeAll(async () => {
  w = await world()
  mine = testClient(w.db, { name: 'Kleine Töpferei', number: 101 })
  other = testClient(w.db, { name: 'Fremde AG', number: 102 })
  clerk = await person(w, { kind: 'staff', role: 'staff', email: 'clerk@test.example', clients: [{ clientId: mine.id, perms: { kanzlei: 'read' } }], perms: {} })
  id = addLaw(w.db, slug, '', null)
  await load(ustg())
})
const law = (day?: string) => w.call('legal.law', { slug, day })
const text19 = async (day?: string) => (await w.call('legal.norm', { slug, path: '19', day })).text as string

test('the first copy says from which day on there are versions; an earlier year gets the nearest one and a warning', async () => {
  const { version, versions } = await law()
  expect(versions).toHaveLength(1)
  expect(version).toMatchObject({ validFrom: today(), validTo: null, known: 0, sure: true, source: 'site' })
  const found = await w.call('legal.librarySearch', { text: 'Kleinunternehmer 2024' })
  expect(found).toMatchObject({ day: null })
  const asked = await w.call('legal.librarySearch', { text: '§ 19 UStG 2024' })
  expect(asked).toMatchObject({ day: '2024-12-31', without: ['UStG'], jump: { path: '19', sure: false } })
})
test('an older version from the XML of the ministry: its days, the question of 2024 gets the text of 2024', async () => {
  const file: [string, string] = ['BJNR119530979.xml', until2024()]
  expect((await upload(clerk, file, { validTo: '2024-12-31' })).status).toBe(403)
  expect((await upload(w, file, { validFrom: '2024-01-01', validTo: '2024-12-31' })).status).toBe(200)
  expect((await law()).version).toMatchObject({ validFrom: today() })
  expect(await text19('2024-06-30')).toContain('22 000')
  expect(await text19()).toContain('25 000')
  expect(await w.call('legal.librarySearch', { text: 'Kleinunternehmer Gesamtumsatz', day: '2024-12-31' })).toMatchObject({ without: [], laws: [{ key: '§ 19', snippet: expect.stringContaining('22 000') }] })
  expect((await w.call('legal.librarySearch', { text: '§ 19 UStG VZ 2024' })).jump).toMatchObject({ path: '19', sure: true, span: '01.01.2024 bis 31.12.2024' })
  // The same period twice, another law, a scan without text.
  const refused = async (f: [string, string], fields: Record<string, string>) => ((await (await upload(w, f, fields)).json()) as { error: string }).error
  expect(await refused(file, { validFrom: '2024-07-01', validTo: '2025-06-30' })).toContain('überschneidet sich mit der Fassung 01.01.2024 bis 31.12.2024')
  expect(await refused(['EStG.xml', until2024().replace('1979-11-26', '1934-10-16')], { validTo: '2022-12-31' })).toContain('nicht UStG')
  expect(await refused(['leer.txt', ' 1 2 3 '], {})).toContain('kein lesbarer Text')
})
test('what changed between two versions, in the law and in one paragraph', async () => {
  const [now] = (await law()).versions
  const all = await w.call('legal.lawChanges', { slug, version: now.id })
  expect(all).toMatchObject({ before: { span: '01.01.2024 bis 31.12.2024' }, changes: [{ key: '§ 19', kind: 'changed' }] })
  const { lines } = await w.call('legal.normChange', { slug, path: '19', version: now.id })
  expect(lines).toEqual([{ kind: 'changed', pieces: expect.arrayContaining([{ kind: 'gone', text: '22' }, { kind: 'new', text: '25' }]) }])
  expect((await w.call('legal.norm', { slug, path: '19' })).changed).toEqual([now.id])
  expect((await w.call('legal.norm', { slug, path: '17' })).changed).toEqual([])
})
test('who watches a paragraph hears of its change, with the clients that quote it and nobody else may see', async () => {
  const note = (clientId: number, text: string) => w.db.insert('clientNotes', { clientId, date: today(), kind: 'call', subject: 'Telefonat', text, createdAt: today() })
  note(mine!.id, 'Die Grenze nach § 19 Abs. 1 UStG ist noch nicht erreicht.')
  note(other!.id, 'Prüfen, ob §§ 18 bis 19 UStG passen.')
  note(other!.id, 'Hier geht es um § 15 Abs. 1 Satz 1 Nr. 19 UStG.')
  const [admin, staff] = [w.db.value<number>("SELECT id FROM users WHERE email = 'admin@test.example'")!, w.db.value<number>("SELECT id FROM users WHERE email = 'clerk@test.example'")!]
  await w.call('legal.watchLaw', { slug, path: '19', on: true })
  await w.call('legal.watchLaw', { slug, path: '19', on: true })
  await clerk.call('legal.watchLaw', { slug, path: '19', on: true })
  await clerk.call('legal.watchLaw', { slug, path: '17', on: true })
  await expect(w.call('legal.watchLaw', { slug, path: '999', on: true })).rejects.toThrow('gibt es nicht')
  expect((await w.call('legal.quotingClients', { slug, path: '19' })).map((q: { name: string; hits: unknown[] }) => [q.name, q.hits.length])).toEqual([['Kleine Töpferei', 1], ['Fremde AG', 1]])
  expect((await clerk.call('legal.quotingClients', { slug, path: '19' })).map((q: { name: string }) => q.name)).toEqual(['Kleine Töpferei'])

  w.db.run('UPDATE lawVersions SET validFrom = ?, known = 0 WHERE validTo IS NULL', ['2026-12-01'])
  expect(await load(later())).toBe('new')
  const [now, before] = (await law()).versions
  // Announced for 1 January 2027: the day the law names, once it has come; before that the day of the look.
  if (today() >= '2027-01-01') expect([now.validFrom, before.validTo, now.known]).toEqual(['2027-01-01', '2026-12-31', 1])
  else expect([now.validFrom, before.validTo, now.known]).toEqual([today(), addDays(today(), -1), 0])
  expect(notices(admin)).toEqual([{ title: '§ 19 UStG hat sich geändert', text: 'Besteuerung der Kleinunternehmer. Zitiert bei 2 Mandanten.', href: `/gesetze/${slug}/19?aenderung=${now.id}` }])
  expect(notices(staff)).toEqual([{ title: '§ 19 UStG hat sich geändert', text: 'Besteuerung der Kleinunternehmer. Zitiert bei einem Mandanten.', href: `/gesetze/${slug}/19?aenderung=${now.id}` }])
  expect(await clerk.call('legal.lawWatches')).toMatchObject([{ label: '§ 19 UStG', change: { version: now.id } }, { label: '§ 17 UStG', change: null }])
  // The same text once more is no news.
  expect(await load(later())).toBe('same')
  expect(notices(admin)).toHaveLength(1)
})
test('days can be set right, a version can go, the only one cannot', async () => {
  const { versions } = await law()
  const oldest = versions.at(-1)
  await w.call('legal.saveLawVersion', { id: oldest.id, validFrom: '2023-01-01', validTo: '2024-12-31', state: 'Wachstumschancengesetz' })
  expect((await law('2023-05-05')).version).toMatchObject({ sure: true, state: 'Wachstumschancengesetz' })
  await expect(w.call('legal.saveLawVersion', { id: oldest.id, validFrom: '2025-01-01', validTo: '2024-12-31' })).rejects.toThrow('vor dem ersten')
  await expect(clerk.call('legal.removeLawVersion', { id: oldest.id })).rejects.toThrow('fehlt das Recht')
  for (const v of versions.slice(1)) await w.call('legal.removeLawVersion', { id: v.id })
  await expect(w.call('legal.removeLawVersion', { id: versions[0].id })).rejects.toThrow('einzige Fassung')
  expect(w.db.value('SELECT COUNT(*) FROM lawNorms')).toBe(5)
  expect(formatDate((await w.call('legal.library')).laws[0].since)).toBe(formatDate(versions[0].validFrom))
})
test('laws loaded before there were versions keep their text as the first one', () => {
  const db = new Database(':memory:')
  db.run('PRAGMA foreign_keys = ON')
  db.run('CREATE TABLE users (id INTEGER PRIMARY KEY)')
  db.run(librarySchema)
  db.run("INSERT INTO laws (id, slug, abbr, title, state, loadedAt, addedAt) VALUES (1, 'ao_1977', 'AO', 'Abgabenordnung', 'Stand X', '2026-12-28T10:00:00.000Z', '2026-12-28'), (2, 'bgb', 'BGB', 'Noch nicht geladen', '', NULL, '2026-12-28')")
  db.run("INSERT INTO lawNorms (lawId, position, key, path, title, section, text) VALUES (1, 0, '§ 1', '1', '', '', 'a'), (1, 1, '§ 2', '2', '', '', 'b')")
  db.run(libraryVersionSchema)
  expect(db.query('SELECT lawId, validFrom, validTo, known, state, source FROM lawVersions').all()).toEqual([{ lawId: 1, validFrom: '2026-12-28', validTo: null, known: 0, state: 'Stand X', source: 'site' }])
  expect(db.query('SELECT COUNT(*) AS n FROM lawNorms WHERE versionId = 1').get()).toEqual({ n: 2 })
  db.run('DELETE FROM laws WHERE id = 1')
  expect(db.query('SELECT (SELECT COUNT(*) FROM lawVersions) + (SELECT COUNT(*) FROM lawNorms) AS n').get()).toEqual({ n: 0 })
})
