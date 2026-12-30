import { beforeAll, expect, test } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import { bookPlace, splitBook } from '../../../src/core/legal/library/book.ts'
import { commentHeading, splitComments } from '../../../src/core/legal/library/comments.ts'
import type { Work } from '../../../src/core/legal/library/place.ts'
import { addPaperFile } from '../../../src/server/modules/legal/papers.ts'
import { renderPdf } from '../../../src/server/pdf.ts'
import { type Actor, person } from '../../admin/actors.ts'
import { type World, world } from '../../helpers.ts'
import { ruling } from './samples.ts'

/** The firm's own commentary and the works it has a licence for. */
let w: World
let [north, south, reader]: Actor[] = []
let sites: { north: number; south: number }
const law = '§ 1 Abgaben\nDie Gemeinden erheben Abgaben nach diesem Gesetz, soweit nichts anderes bestimmt ist.\n§ 8 Beiträge\n(1) Die Gemeinden können Beiträge erheben.'
beforeAll(async () => {
  w = await world()
  sites = { north: w.db.insert('sites', { name: 'Nord', createdAt: new Date().toISOString() }), south: w.db.insert('sites', { name: 'Süd', createdAt: new Date().toISOString() }) }
  const staff = (email: string, siteId: number, kanzlei: 'read' | 'write') => person(w, { kind: 'staff', role: 'staff', email, clients: [], perms: { kanzlei }, siteId })
  ;[north, south, reader] = [await staff('nord@test.example', sites.north, 'write'), await staff('sued@test.example', sites.south, 'write'), await staff('leser@test.example', sites.north, 'read')]
  await addPaperFile(w.db, { kind: 'state', abbr: 'KAG NRW', title: 'Kommunalabgabengesetz', issuer: '', fileNumber: '', issued: null, validFrom: '2020-01-01', validTo: null }, { name: 'kag.txt', bytes: strToU8(law) }, null)
})
const send = async (path: string, name: string, body: string | Uint8Array, fields: Record<string, string> = {}, cookie = w.cookie) => {
  const form = new FormData()
  form.append('file', new File([body as BlobPart], name))
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  const r = await w.fetch(path, { method: 'POST', body: form, headers: { cookie } })
  return (await r.json()) as Record<string, any>
}
const works: Work[] = [{ slug: 'kag', abbr: 'KAG NRW', kind: 'state', issuer: '', issued: null, fileNumber: '' }, { slug: 'ustae', abbr: 'UStAE', kind: 'decree', issuer: '', issued: null, fileNumber: '' }, { slug: 'b', abbr: 'BMF v. 15.10.2024', kind: 'letter', issuer: 'BMF', issued: '2024-10-15', fileNumber: '' }]

test('a line that names a place heads a note; a sentence that quotes one does not', () => {
  const head = (line: string) => commentHeading(line, works, ['UStG', 'AO'])
  expect(head('§ 15 Abs. 1 Satz 1 Nr. 1 UStG: Vorsteuer aus Gemeinschaftspraxen')).toEqual({ place: '§ 15 Abs. 1 Satz 1 Nr. 1 UStG', title: 'Vorsteuer aus Gemeinschaftspraxen' })
  expect(head('# § 8 KAG NRW')).toEqual({ place: '§ 8 KAG NRW', title: '' })
  expect(head('UStAE Abschn. 15.2a Abs. 2: Rechnungsangaben')?.place).toBe('UStAE Abschn. 15.2a Abs. 2')
  expect(head('BFH V R 7/24 – Zinsen')).toEqual({ place: 'BFH V R 7/24', title: 'Zinsen' })
  expect(head('BMF v. 15.10.2024, Rz. 12: E-Rechnung')?.title).toBe('E-Rechnung')
  for (const line of ['§ 15 UStG verlangt eine Rechnung', 'Nach § 15 UStG ist das anders.', 'Der Mandant rief an', '§ 15 des Vertrags: Kündigung']) expect(head(line)).toBeNull()
})
test('a file of notes is taken apart, as text and as a table; what stands before the first place is counted', () => {
  const { entries, before } = splitComments('Leitlinien der Kanzlei\n§ 15 UStG: Vorsteuer\nErste Zeile.\nZweite Zeile.\n§ 8 KAG NRW | Beiträge | Straßen nur mit Satzung.', works, ['UStG'])
  expect(before).toBe(1)
  expect(entries).toEqual([{ place: '§ 15 UStG', title: 'Vorsteuer', text: 'Erste Zeile.\nZweite Zeile.' }, { place: '§ 8 KAG NRW', title: 'Beiträge', text: 'Straßen nur mit Satzung.' }])
})
test('a note keeps its versions, its author and its day, and stands beside the paragraph and in the search', async () => {
  const { id } = await w.call('legal.saveComment', { place: '§ 8 KAG NRW', title: 'Beiträge', text: 'Wir halten die Satzung der Stadt für unwirksam.' })
  const first = await w.call('legal.comment', { id })
  await w.call('legal.saveComment', { id, version: first.version, place: '§ 8 KAG NRW', title: 'Beiträge', text: 'Seit 2026 halten wir die Satzung für wirksam.' })
  // Somebody else still has the old text open.
  await expect(w.call('legal.saveComment', { id, version: first.version, place: '§ 8 KAG NRW', title: '', text: 'Veraltet' })).rejects.toThrow('inzwischen geändert')
  const now = await w.call('legal.comment', { id })
  expect(now).toMatchObject({ author: 'Test Admin', versions: 2, slug: 'kag-nrw', path: '8' })
  expect(now.history.map((v: { text: string }) => v.text)).toEqual(['Seit 2026 halten wir die Satzung für wirksam.', 'Wir halten die Satzung der Stadt für unwirksam.'])
  expect((await w.call('legal.norm', { slug: 'kag-nrw', path: '8' })).comments).toMatchObject([{ id }])
  expect((await w.call('legal.librarySearch', { text: 'Satzung wirksam' })).comments).toMatchObject([{ id }])
  expect((await w.call('legal.librarySearch', { text: '§ 8 KAG NRW' })).comments).toMatchObject([{ id }])
})
test('a note for one site stays there; people of a site change only their own', async () => {
  const { id } = await north!.call('legal.saveComment', { place: '§ 1 KAG NRW', text: 'Nur für uns im Norden.' })
  expect((await north!.call('legal.comments', {})).map((n: { id: number }) => n.id)).toContain(id)
  expect((await south!.call('legal.comments', {})).map((n: { id: number }) => n.id)).not.toContain(id)
  expect((await south!.call('legal.librarySearch', { text: 'Norden' })).comments).toEqual([])
  for (const [name, input] of [['legal.comment', { id }], ['legal.saveComment', { id, place: '§ 1 KAG NRW', text: 'Fremd' }], ['legal.removeComment', { id }]] as const) await expect(south!.call(name, input)).rejects.toThrow('gibt es nicht')
  const { id: all } = await w.call('legal.saveComment', { place: '§ 1 KAG NRW', text: 'Für alle.' })
  await expect(north!.call('legal.saveComment', { id: all, place: '§ 1 KAG NRW', text: 'Anders' })).rejects.toThrow('ganze Kanzlei')
  await expect(reader!.call('legal.saveComment', { place: '§ 1 KAG NRW', text: 'Darf nicht' })).rejects.toThrow('Recht')
})
test('a note finds its law or decision as soon as the firm loads it', async () => {
  const { id } = await w.call('legal.saveComment', { place: 'BFH V R 7/24', title: 'Zinsen', text: 'Für uns maßgeblich.' })
  expect((await w.call('legal.comment', { id })).rulingId).toBeNull()
  const { ids } = await send('legal/rulings', 'a.xml', ruling())
  expect((await w.call('legal.comment', { id })).rulingId).toBe(ids[0])
  expect((await w.call('legal.ruling', { id: ids[0] })).comments).toMatchObject([{ id, title: 'Zinsen' }])
})
test('notes come from a file, after somebody has looked at them', async () => {
  const found = await send('legal/comments/read', 'leitlinien.txt', '§ 8 KAG NRW: Vorteil\nEin Vorteil genügt.\n§ 99 AO: Betreten\nNur mit Termin.')
  expect(found).toMatchObject({ before: 0, entries: [{ place: '§ 8 KAG NRW', known: true }, { place: '§ 99 AO', known: false }] })
  const { ids } = await w.call('legal.addComments', { entries: found.entries.map(({ known: _, ...e }: { known: boolean }) => e) })
  expect(ids).toHaveLength(2)
  expect(await send('legal/comments/read', 'x.txt', 'Ein Text ohne jede Stelle, der nichts nennt.')).toMatchObject({ error: expect.stringContaining('keine Zeile, die eine Stelle nennt') })
})

const chapter = (n: number) => `§ ${n} Übersicht\n${Array.from({ length: 6 }, (_, i) => `${i + 1} Randnummer ${i + 1} zu Paragraf ${n} erklärt den Vorsteuerabzug ausführlich.`).join('\n')}`
test('a commentary is cut at its Randnummern, a handbook at its pages; places read as people quote them', () => {
  const { by, parts } = splitBook([{ page: '', text: `${chapter(14)}\n${chapter(15)}` }])
  expect(by).toBe('margin')
  expect(bookPlace(parts.find((p) => p.text.includes('Randnummer 3 zu Paragraf 15'))!)).toBe('§ 15, Rz. 3')
  const pages = splitBook([{ page: '12', text: 'Eine Seite ohne Zahlen.' }, { page: '13', text: 'Die nächste. 2024 war es anders.' }])
  expect(pages.by).toBe('page')
  expect(pages.parts.map(bookPlace)).toEqual(['S. 12', 'S. 13'])
  // Nothing is lost, and no piece is too long to quote.
  const long = 'Ein langer Satz über die Umsatzsteuer. '.repeat(200)
  const cut = splitBook([{ page: '1', text: long }]).parts
  expect(cut.every((p) => p.text.length <= 1500)).toBe(true)
  expect(cut.map((p) => p.text).join(' ').replace(/\s+/g, ' ')).toBe(long.trim())
})
const epub = (extra: Record<string, string> = {}) => zipSync(Object.fromEntries(Object.entries({
  mimetype: 'application/epub+zip', 'META-INF/container.xml': '<container><rootfiles><rootfile full-path="OEBPS/buch.opf"/></rootfiles></container>',
  'OEBPS/buch.opf': '<package><metadata><dc:title>Umsatzsteuer im Alltag</dc:title><dc:creator>Erika Muster</dc:creator><dc:publisher>Selbstverlag</dc:publisher></metadata><manifest><item id="a" href="eins.xhtml"/><item id="b" href="zwei.xhtml"/></manifest><spine><itemref idref="b"/><itemref idref="a"/></spine></package>',
  'OEBPS/zwei.xhtml': `<html><body><span epub:type="pagebreak" title="7"/><h1>Vorsteuer</h1><p>${'Auf Seite sieben steht der Vorsteuerabzug. '.repeat(6)}</p><span epub:type="pagebreak" title="8"/><p>Seite acht handelt von Gutschriften.</p></body></html>`,
  'OEBPS/eins.xhtml': '<html><body><h1>Anhang</h1><p>Hier folgt ein Muster einer Rechnung.</p></body></html>', ...extra,
}).map(([name, text]) => [name, strToU8(text)])))
const facts = { short: 'Muster, USt', edition: '2. Aufl. 2026' }
test('an e-book keeps its printed pages and tells its own title; a protected one is refused with a sentence', async () => {
  const { id, unit } = await send('legal/books', 'buch.epub', epub(), facts)
  expect(unit).toBe('page')
  const book = await w.call('legal.book', { id })
  expect(book).toMatchObject({ title: 'Umsatzsteuer im Alltag', authors: 'Erika Muster', publisher: 'Selbstverlag', mayAsk: false })
  expect(book.parts.map((p: { place: string }) => p.place)).toEqual(['S. 7', 'S. 8', 'S. 8'])
  expect((await w.call('legal.librarySearch', { text: 'Gutschriften' })).books).toMatchObject([{ label: 'Muster, USt, 2. Aufl. 2026, S. 8' }])
  expect(await send('legal/books', 'buch.epub', epub({ 'META-INF/encryption.xml': '<EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>' }), facts)).toMatchObject({ error: expect.stringContaining('kopiergeschützt') })
  expect(await send('legal/books', 'leer.txt', 'zu kurz', { ...facts, title: 'X Y', publisher: 'Z Z' })).toMatchObject({ error: expect.stringContaining('kein lesbarer Text') })
  await w.call('legal.removeBook', { id })
  expect((await w.call('legal.librarySearch', { text: 'Gutschriften' })).books).toEqual([])
  expect(w.db.value("SELECT COUNT(*) FROM bookText WHERE bookText MATCH '\"Gutschriften\"'")).toBe(0)
})
test('a PDF is quoted by the number printed on its page, not by the place in the file', async () => {
  const words = ['Aktivierung', 'Bewertung', 'Entnahme', 'Rückstellung']
  const pdf = await renderPdf({ pageSize: 'A4', footer: (n: number) => ({ text: String(n + 100), alignment: 'center' }), content: words.map((word, n) => ({ text: `${word} ist das Thema dieser Seite, die ausführlich genug ist, um gelesen zu werden.`, ...(n && { pageBreak: 'before' as const }) })) })
  const { unit } = await send('legal/books', 'handbuch.pdf', new Uint8Array(pdf), { ...facts, short: 'Handbuch', title: 'Handbuch', publisher: 'Selbstverlag' })
  expect(unit).toBe('page')
  expect((await w.call('legal.librarySearch', { text: 'Entnahme' })).books).toMatchObject([{ label: 'Handbuch, 2. Aufl. 2026, S. 103' }])
})
test('a work for one site is not there for the others, and only the firm changes one of the firm', async () => {
  const text = `${chapter(14)}\n${chapter(15)}`
  const { id } = await send('legal/books', 'kommentar.txt', text, { ...facts, title: 'Kommentar', publisher: 'Verlag' }, north!.cookie)
  const [part] = (await north!.call('legal.librarySearch', { text: 'Randnummer Paragraf Vorsteuerabzug' })).books
  expect(part.label).toStartWith('Muster, USt, 2. Aufl. 2026, § 1')
  expect((await south!.call('legal.librarySearch', { text: 'Randnummer Paragraf' })).books).toEqual([])
  for (const input of [{ id }, { part: part.id }]) await expect(south!.call('legal.book', input)).rejects.toThrow('gibt es nicht')
  await expect(south!.call('legal.removeBook', { id })).rejects.toThrow('gibt es nicht')
  await expect(reader!.call('legal.removeBook', { id })).rejects.toThrow('Recht')
  expect(await send('legal/books', 'x.txt', text, { ...facts, title: 'Kommentar', publisher: 'Verlag' }, reader!.cookie)).toMatchObject({ error: 'Dafür fehlt das Recht.' })
})
