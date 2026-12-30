import { beforeAll, expect, test } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import { numberAt } from '../../../src/core/legal/library/citation.ts'
import { splitPaper } from '../../../src/core/legal/library/paper.ts'
import { lawName, portals } from '../../../src/core/legal/library/state.ts'
import { loadPaper } from '../../../src/server/modules/legal/papers.ts'
import { getDocument } from '../../../src/server/modules/system/outside.ts'
import { testClient, type World, world } from '../../helpers.ts'
import { ruling, ustg, zip } from './samples.ts'

/** Many laws of a state at once, and many decisions with their links. */
let w: World
beforeAll(async () => {
  w = await world()
})
const send = async (path: string, files: [string, string | Uint8Array][], fields: Record<string, string> = {}) => {
  const form = new FormData()
  for (const [name, body] of files) form.append('file', new File([body as BlobPart], name))
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  return (await (await w.fetch(path, { method: 'POST', body: form })).json()) as Record<string, any>
}
const kag = (rule = 'Beiträge werden erhoben.') => `Kommunalabgabengesetz für das Land Nordrhein-Westfalen (KAG)\nGültig ab\n01.01.2024\n§ 1 Kommunalabgaben\nDie Gemeinden erheben Abgaben nach diesem Gesetz.\n§ 8 Beiträge\n${rule}`

test('every state has a portal of its own', () => {
  expect(portals.map((p) => p.state).toSorted()).toEqual(['BB', 'BE', 'BW', 'BY', 'HB', 'HE', 'HH', 'MV', 'NI', 'NW', 'RP', 'SH', 'SL', 'SN', 'ST', 'TH'])
  for (const p of portals) expect(new URL(p.url).protocol).toBe('https:')
})
test('the head of a law gives its title and the short name people quote', () => {
  const name = (head: string, short: string) => Object.values(lawName(head, short))
  expect(name('KAG: Kommunalabgabengesetz (KAG) in der Fassung der Bekanntmachung vom 4. April 1993 (GVBl. S. 264)', 'Bay')).toEqual(['Kommunalabgabengesetz', 'BayKAG'])
  expect(name('Landesrecht\n# Gemeindeordnung für das Land Nordrhein-Westfalen (GO NRW)', 'NRW')).toEqual(['Gemeindeordnung für das Land Nordrhein-Westfalen', 'GO NRW'])
  expect(name('Sächsisches Kommunalabgabengesetz (SächsKAG)\nVom 26. August 2004', 'Sachsen')).toEqual(['Sächsisches Kommunalabgabengesetz', 'SächsKAG'])
  expect(name('Gesetz zur Regelung einer Landesgrundsteuer (Landesgrundsteuergesetz - LGrStG) vom 4. November 2020', 'BW')).toEqual(['Gesetz zur Regelung einer Landesgrundsteuer', 'LGrStG BW'])
  expect(name('Ein Brief ohne Namen', 'HE')).toEqual(['', ''])
})
test('portals print the heading below the number and buttons in between', () => {
  const norms = splitPaper('# § 1\nZuweisung von Aufgaben\nParagraph ausdrucken\nDie Hilfen obliegen den Ämtern.\n# § 2\n(1) Diese Verordnung tritt in Kraft.', 'state')
  expect(norms).toMatchObject([{ key: '§ 1', title: 'Zuweisung von Aufgaben', text: 'Die Hilfen obliegen den Ämtern.' }, { key: '§ 2', title: '', text: '(1) Diese Verordnung tritt in Kraft.' }])
})
test('a ZIP of laws is looked at first, then kept with the names somebody confirmed; a second upload is a new version', async () => {
  const pack = zipSync({ 'nrw/kag.txt': strToU8(kag()), 'nrw/gesetz.xml': strToU8(ustg()), 'nrw/leer.txt': strToU8('nichts'), 'bild.png': strToU8('x') })
  const { laws } = await send('legal/laws/state', [['nrw.zip', pack]], { state: 'NW' })
  expect(laws).toMatchObject([{ name: 'nrw/kag.txt', abbr: 'KAG NRW', title: 'Kommunalabgabengesetz für das Land Nordrhein-Westfalen', validFrom: '2024-01-01', places: 2, known: false }, { abbr: 'UStG' }, { name: 'nrw/leer.txt', error: expect.stringContaining('kein lesbarer Text') }])
  expect(w.db.value('SELECT COUNT(*) FROM laws')).toBe(0)
  const chosen = (validFrom: string, key = laws[0].key) => JSON.stringify({ [key]: { abbr: 'KAG NRW', title: 'Kommunalabgabengesetz', validFrom } })
  expect(await send('legal/laws/state', [['nrw.zip', pack]], { state: 'NW', chosen: chosen('2024-01-01') })).toEqual({ saved: [{ slug: 'kag-nrw', abbr: 'KAG NRW', version: false }], failed: [] })
  const next = await send('legal/laws/state', [['kag.txt', kag('Beiträge werden nicht mehr erhoben.')]], { state: 'NW' })
  expect(next.laws).toMatchObject([{ known: true }])
  expect(await send('legal/laws/state', [['kag.txt', kag('Beiträge werden nicht mehr erhoben.')]], { state: 'NW', chosen: chosen('2026-01-01', next.laws[0].key) })).toMatchObject({ saved: [{ version: true }] })
  expect((await w.call('legal.norm', { slug: 'kag-nrw', path: '8', day: '2025-06-30' })).text).toBe('Beiträge werden erhoben.')
  expect((await w.call('legal.norm', { slug: 'kag-nrw', path: '8', day: '2026-06-30' })).text).toBe('Beiträge werden nicht mehr erhoben.')
  expect((await w.call('legal.library', {})).papers).toMatchObject([{ issuer: 'Nordrhein-Westfalen', versions: 2 }])
  expect(await send('legal/laws/state', [['kag.txt', kag()]], {})).toMatchObject({ error: 'Bitte ein Land wählen.' })
  expect(await send('legal/laws/state', [['kag.txt', kag()]], { state: 'NW', chosen: '{"0:kag.txt":{"abbr":""}}' })).toMatchObject({ error: expect.any(String) })
  expect(await send('legal/laws/state', [['viele.zip', zipSync(Object.fromEntries(Array.from({ length: 61 }, (_, n) => [`${n}.txt`, strToU8('x')])))]], { state: 'NW' })).toMatchObject({ error: expect.stringContaining('zu viele Dateien') })
})
test('the address of a law is enough: its name comes from the text', async () => {
  const { id } = await w.call('legal.addPaperLink', { kind: 'state', issuer: 'Bayern', url: 'https://recht.example.com/BayKAG' })
  const page = 'Kommunalabgabengesetz (KAG) in der Fassung der Bekanntmachung\nArt. 1 Abgabenberechtigte\nDie Gemeinden sind berechtigt, Abgaben zu erheben.'
  await loadPaper(w.db, id, (address, since) => getDocument(address, since, async (url) => ({ status: url.pathname === '/robots.txt' ? 404 : 200, type: 'text/plain', modified: null, location: null, body: strToU8(page) })))
  expect(w.db.one('SELECT abbr, title FROM laws WHERE id = ?', [id])).toEqual({ abbr: 'BayKAG', title: 'Kommunalabgabengesetz' })
  await expect(w.call('legal.addPaperLink', { kind: 'state', issuer: 'Anderswo', url: 'https://recht.example.com/x' })).rejects.toThrow('Kurznamen')
})

test('a file number is found however its parts are spaced, and never as a part of another', () => {
  expect(numberAt('so auch BFH, VR 7/24, Rz. 3', 'V R 7/24')).toBe(13)
  for (const text of ['IV R 7/24', 'V R 7/245', 'V R 17/24', '']) expect(numberAt(text, 'V R 7/24')).toBe(-1)
})
test('decisions come by the hundred, also as a ZIP of ZIPs; each finds its paragraphs, the others it quotes and the clients', async () => {
  const text = (no: number) => ruling(`STRE2026${10000 + no}`, `X R ${no}/25`).replace('Die Klägerin berichtigte', 'Wie im Urteil V R 7/24 berichtigte die Klägerin')
  const many = zipSync(Object.fromEntries([...Array.from({ length: 30 }, (_, n) => [`STRE2026${10001 + n}.zip`, zip('a.xml', text(n + 1))] as const), ['fremd.zip', zip('a.xml', '<x/>')] as const]))
  const first = await send('legal/rulings', [['a.xml', ruling()], ['viele.zip', many]])
  expect(first).toMatchObject({ known: 0, failed: ['a.xml'] })
  expect(first.ids).toHaveLength(31)
  expect(await send('legal/rulings', [['viele.zip', many]])).toMatchObject({ known: 30 })
  const { id: lawId } = await send('legal/papers', [['ao.txt', '§ 233a Verzinsung\nSteuern werden verzinst, soweit dieses Gesetz es bestimmt.\n§ 233 Grundsatz\nAnsprüche werden nur verzinst, wenn es bestimmt ist.']], { kind: 'state', abbr: 'AO', validFrom: '2020-01-01' })
  expect(lawId).toBeGreaterThan(0)
  const quoted = await w.call('legal.ruling', { id: first.ids[0] })
  expect(quoted.quotedBy).toHaveLength(30)
  expect(quoted.places).toContainEqual({ label: expect.stringContaining('§ 233a'), slug: 'ao', path: '233a', part: null })
  expect((await w.call('legal.ruling', { id: first.ids[1] })).quotes).toMatchObject([{ fileNumber: 'V R 7/24' }])
  expect((await w.call('legal.norm', { slug: 'ao', path: '233a' })).rulings).toHaveLength(30)
  expect((await w.call('legal.norm', { slug: 'ao', path: '233' })).rulings).toEqual([])
  const client = testClient(w.db, { name: 'Zins GmbH' })
  w.db.insert('clientNotes', { clientId: client.id, date: '2026-03-02', subject: 'Zinsen', text: 'Wir berufen uns auf BFH V R 7/24.', kind: 'note', createdAt: new Date().toISOString() })
  expect(await w.call('legal.quotingClients', { ruling: first.ids[0] })).toMatchObject([{ name: 'Zins GmbH', hits: [{ title: 'Zinsen' }] }])
})
