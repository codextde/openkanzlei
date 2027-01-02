import { beforeAll, expect, test } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import { localDay, today } from '../../../src/core/dates.ts'
import { loadLetters, loadPaper, refreshPapers } from '../../../src/server/modules/legal/papers.ts'
import { readOwnLetters } from '../../../src/server/modules/legal/quoting.ts'
import { getDocument, type Reply, TooSoon } from '../../../src/server/modules/system/outside.ts'
import { saveDocument } from '../../../src/server/modules/files/service.ts'
import { renderPdf as render } from '../../../src/server/pdf.ts'
import { person } from '../../admin/actors.ts'
import { testClient, type World, world } from '../../helpers.ts'
import { bmfPage, bmfRobots } from './samples.ts'

let w: World
beforeAll(async () => {
  w = await world()
})
/** A website of the test: pages by address, and what was asked. Each test takes hosts of its own because pauses are kept per host. */
function web(pages: Record<string, Partial<Omit<Reply, 'body'>> & { body?: string | Uint8Array }>) {
  const asked: string[] = []
  const get = async (url: URL): Promise<Reply> => {
    asked.push(url.href)
    const p = pages[url.href] ?? { status: 404 }
    return { status: 200, type: 'text/html', modified: null, location: null, ...p, body: typeof p.body === 'string' ? new TextEncoder().encode(p.body) : (p.body ?? new Uint8Array()) }
  }
  return { asked, read: (address: string, since?: string | null) => getDocument(address, since, get) }
}
const letter = (rate = 'drei') => `Bundesministerium der Finanzen\nDATUM 5. Mai 2025\nBETREFF Aufteilung von Vorsteuer bei gemischt genutzten Gebäuden\nGZ III C 2 - S 7306/22/10001 :001\n1 Maßgeblich ist der Flächenschlüssel.\n2 Der Umsatzschlüssel kommt nur in Betracht, wenn er genauer ist; ${rate} Fälle sind ausgenommen.\n3 Dieses Schreiben gilt in allen offenen Fällen.`
const upload = async (name: string, body: string | Uint8Array, fields: Record<string, string>) => {
  const form = new FormData()
  form.append('file', new File([body as BlobPart], name))
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  const r = await w.fetch('legal/papers', { method: 'POST', body: form })
  return (await r.json()) as { id: number; slug: string; error?: string; field?: string }
}

test('an entered address: only https and public servers, checked again on every redirect, and only what robots.txt allows', async () => {
  const site = web({
    'https://eins.example.com/robots.txt': { body: 'User-agent: *\nDisallow: /intern' }, 'https://eins.example.com/a': { status: 302, location: 'https://127.0.0.1/geheim' }, 'https://eins.example.com/b': { status: 301, location: '/intern/b' }, 'https://eins.example.com/c': { status: 302, location: 'http://eins.example.com/d' }, 'https://eins.example.com/e': { body: 'Text' }, 'https://eins.example.com/f': { status: 302, location: 'https://eins.example.com:8443/x' },
    'https://zwei.example.com/robots.txt': { status: 503 },
  })
  expect(new TextDecoder().decode((await site.read('https://eins.example.com/e')).body)).toBe('Text')
  for (const [address, reason] of [['http://eins.example.com/e', /https/i], ['https://localhost/x', /./], ['https://10.0.0.8/x', /./], ['https://[::1]/x', /./], ['https://169.254.169.254/latest/meta-data', /./], ['https://nutzer:wort@eins.example.com/e', /./], ['https://eins.example.com/a', /./], ['https://eins.example.com/b', /erlaubt Programmen diese Seite nicht/], ['https://eins.example.com/c', /https/i], ['https://eins.example.com/f', /./], ['https://zwei.example.com/x', /robots.txt nicht erreichbar/]] as const) await expect(site.read(address)).rejects.toThrow(reason)
  expect(site.asked.filter((u) => /127|geheim|intern|10\.0|169|localhost|8443|^http:/.test(u))).toEqual([])
})
test('the pause a site asks for is kept; the text waits and the server comes back by itself', async () => {
  const site = web({ 'https://pause.example.com/robots.txt': { body: 'User-agent: *\nCrawl-delay: 120' }, 'https://pause.example.com/eins.txt': { body: letter() }, 'https://pause.example.com/zwei.txt': { body: letter() } })
  const [a, b] = [await w.call('legal.addPaperLink', { kind: 'letter', url: 'https://pause.example.com/eins.txt' }), await w.call('legal.addPaperLink', { kind: 'letter', url: 'https://pause.example.com/zwei.txt' })]
  expect(await loadPaper(w.db, a.id, site.read)).toBe('new')
  await expect(loadPaper(w.db, b.id, site.read)).rejects.toThrow(TooSoon)
  expect(w.db.one('SELECT wanted, error, loadedAt FROM laws WHERE id = ?', [b.id])).toEqual({ wanted: 1, error: null, loadedAt: null })
  expect(w.db.one('SELECT abbr, title, issuer, issued, fileNumber, wanted FROM laws WHERE id = ?', [a.id])).toEqual({ abbr: 'BMF v. 05.05.2025', title: 'Aufteilung von Vorsteuer bei gemischt genutzten Gebäuden', issuer: 'BMF', issued: '2025-05-05', fileNumber: 'III C 2 - S 7306/22/10001 :001', wanted: 0 })
  for (const { id } of [a, b]) await w.call('legal.removeLaw', { id })
})
test('only the firm adds texts, and there only who may change the library', async () => {
  const c = testClient(w.db, { name: 'Außenstehende GmbH' })
  const all = { stammdaten: 'write', belege: 'write', rewe: 'write', bank: 'write', auftrag: 'write', lohn: 'write', steuern: 'write', abschluss: 'write' } as const
  const people = await Promise.all([
    person(w, { email: 'mandant@test.example', clients: [{ clientId: c.id, perms: all }] }),
    person(w, { kind: 'employee', role: 'employee', email: 'lohn@test.example' }),
    person(w, { kind: 'staff', role: 'staff', email: 'azubi@test.example', perms: { ...all, kanzlei: 'read' } }),
  ])
  const { id } = await upload('schreiben.txt', letter(), { kind: 'letter' })
  const before = w.db.value('SELECT COUNT(*) FROM lawVersions')
  for (const cookie of [...people.map((p) => p.cookie), 'x=1'])
    for (const path of ['legal/papers', `legal/laws/${id}/version`]) {
      const form = new FormData()
      form.append('file', new File([letter()], 'x.txt'))
      form.append('kind', 'letter')
      expect([401, 403]).toContain((await w.fetch(path, { method: 'POST', body: form, headers: { cookie } })).status)
    }
  expect(w.db.value('SELECT COUNT(*) FROM lawVersions')).toBe(before)
  for (const p of people.slice(0, 2)) await expect(p.call('legal.librarySearch', { text: 'Umsatzschlüssel' })).rejects.toThrow(/für die Kanzlei|fehlt/)
  await w.call('legal.removeLaw', { id })
})
test('a letter by upload: its place is found by the usual quotation, its words by the search', async () => {
  const { slug, id } = await upload('schreiben.txt', letter(), { kind: 'letter' })
  const law = await w.call('legal.law', { slug })
  expect(law).toMatchObject({ abbr: 'BMF v. 05.05.2025', issuer: 'BMF', version: { validFrom: '2025-05-05', known: 1, source: 'file' } })
  expect(law.norms.map((n: { key: string }) => n.key)).toEqual(['Einleitung', 'Rz. 1', 'Rz. 2', 'Rz. 3'])
  const jump = async (text: string) => (await w.call('legal.librarySearch', { text })).jump
  expect(await jump('BMF v. 5.5.2025, Rz. 2')).toMatchObject({ slug, path: 'rz-2', label: 'BMF v. 05.05.2025, Rz. 2' })
  expect(await jump('BMF-Schreiben vom 5. Mai 2025, Rn. 99')).toMatchObject({ slug, path: null })
  expect(await jump('III C 2 - S 7306/22/10001')).toMatchObject({ slug })
  expect(await jump('BMF v. 6.5.2025')).toEqual({ type: 'missing', law: 'BMF v. 6.5.2025', label: 'BMF v. 6.5.2025', slug: null })
  expect((await w.call('legal.librarySearch', { text: 'Flächenschlüssel', only: 'papers' })).laws).toMatchObject([{ kind: 'letter', key: 'Rz. 1', until: null }])
  // A second one of the same day: the person chooses, unless only one of them has the place.
  const twin = await upload('anderes.txt', letter().replace(/\n2 [\s\S]*/, '').replace('Aufteilung', 'Andere Aufteilung'), { kind: 'letter' })
  expect(await jump('BMF v. 5.5.2025')).toMatchObject({ type: 'choice', works: [{ title: expect.any(String) }, { title: expect.any(String) }] })
  expect(await jump('BMF v. 5.5.2025, Rz. 3')).toMatchObject({ type: 'law', slug, path: 'rz-3' })
  await w.call('legal.savePaper', { id, abbr: 'BMF v. 05.05.2025', title: 'Alt', issuer: 'BMF', fileNumber: '', issued: '2025-05-05', replacedById: twin.id })
  expect(await w.call('legal.law', { slug: twin.slug })).toMatchObject({ replaces: [{ slug }] })
})
test('a decree and state law: PDF, Word and HTML; a short name is needed and stays single', async () => {
  const pdf = await render({ content: [{ text: 'Umsatzsteuer-Anwendungserlass (Stand 13. November 2026)' }, { text: '15.2a. Ordnungsmäßige Rechnung', margin: [0, 10, 0, 6] }, { text: '(1) Die Rechnung muss den Steuerbetrag gesondert ausweisen.' }, { text: '15.2b. Leistung für das Unternehmen', margin: [0, 10, 0, 6] }, { text: '(1) Die Leistung muss für das Unternehmen bezogen sein.' }] })
  const { slug } = await upload('ustae.pdf', pdf, { kind: 'decree' })
  expect(slug).toBe('ustae')
  expect(await w.call('legal.norm', { slug, path: 'abschn-15-2a' })).toMatchObject({ key: 'Abschn. 15.2a', title: 'Ordnungsmäßige Rechnung', text: '(1) Die Rechnung muss den Steuerbetrag gesondert ausweisen.', version: { validFrom: '2026-11-13', state: 'Stand 13.11.2026' } })
  expect((await w.call('legal.librarySearch', { text: 'Abschn. 15.2a Abs. 1 UStAE' })).jump).toMatchObject({ slug: 'ustae', path: 'abschn-15-2a', part: '1' })
  expect((await w.call('legal.librarySearch', { text: 'Abschn. 15.2b' })).jump).toMatchObject({ path: 'abschn-15-2b' })
  expect(await upload('ustae.pdf', pdf, { kind: 'decree' })).toMatchObject({ error: expect.stringContaining('gibt es schon'), field: 'abbr' })
  const word = zipSync({ 'word/document.xml': strToU8('<w:document><w:body><w:p><w:r><w:t>§ 7 Beitragssatz</w:t></w:r></w:p><w:p><w:r><w:t>Der Satz beträgt 3 Prozent der Aufwendungen.</w:t></w:r></w:p></w:body></w:document>') })
  expect(await upload('kag.docx', word, { kind: 'state' })).toMatchObject({ field: 'abbr' })
  await upload('kag.docx', word, { kind: 'state', abbr: 'KAG NRW', title: 'Kommunalabgabengesetz', issuer: 'NRW', validFrom: '2020-01-01' })
  await upload('stiftg.html', '<html><body><main><h1>§ 1 Zweck</h1><p>Dieses Gesetz gilt für Stiftungen des Landes.</p></main></body></html>', { kind: 'state', abbr: 'StiftG BW' })
  expect((await w.call('legal.librarySearch', { text: '§ 7 KAG NRW' })).jump).toMatchObject({ kind: 'state', path: '7', sure: true })
  expect((await w.call('legal.librarySearch', { text: 'Stiftungen Landes' })).laws).toMatchObject([{ abbr: 'StiftG BW', key: '§ 1' }])
})
test('new letters of the ministry as notices, once a day when switched on; the text comes with the next visit', async () => {
  const list = 'https://www.bundesfinanzministerium.de/Web/DE/Service/Publikationen/BMF_Schreiben/bmf_schreiben.html'
  const site = web({ 'https://www.bundesfinanzministerium.de/robots.txt': { body: bmfRobots }, [list]: { body: bmfPage } })
  await refreshPapers(w.db, site.read)
  expect(site.asked).toEqual([])
  await expect(w.call('legal.loadLetterFeed')).rejects.toThrow('einschalten')
  await w.call('legal.saveLetterFeed', { bmf: true })
  await refreshPapers(w.db, site.read)
  expect(site.asked).toEqual(['https://www.bundesfinanzministerium.de/robots.txt', list])
  const { papers, letters } = await w.call('legal.library')
  expect({ ...letters, checkedAt: localDay(letters.checkedAt) }).toMatchObject({ bmf: true, error: null, checkedAt: today() })
  const notice = papers.find((p: { issued: string }) => p.issued === '2026-12-22')
  expect(notice).toMatchObject({ abbr: 'BMF v. 22.12.2026', loadedAt: null, versions: 0 })
  expect((await w.call('legal.librarySearch', { text: 'Reisekosten' })).laws).toMatchObject([{ slug: notice.slug, path: null, snippet: expect.stringContaining('nur der Hinweis'.slice(4)) }])
  // Three minutes have not passed: neither the list nor the letter is asked for.
  await expect(loadLetters(w.db, site.read)).rejects.toThrow('Pause')
  await expect(loadPaper(w.db, notice.id, site.read)).rejects.toThrow('Pause')
  await refreshPapers(w.db, site.read)
  expect(site.asked).toHaveLength(2)
  // Somebody has the file already: the notice gets the text.
  const text = letter().replace('5. Mai 2025', '22. Dezember 2026').replace('Aufteilung von Vorsteuer bei gemischt genutzten Gebäuden', 'Steuerliche Behandlung der Reisekosten von Arbeitnehmern')
  expect(await upload('reisekosten.txt', text, { kind: 'letter' })).toMatchObject({ id: notice.id, slug: notice.slug })
})
test('a watched letter that changes at its address becomes a second version, and its reader hears of it', async () => {
  const address = 'https://drei.example.com/brief.txt'
  const { id, slug } = await w.call('legal.addPaperLink', { kind: 'letter', url: address, abbr: 'Flächenschreiben' })
  await loadPaper(w.db, id, web({ [address]: { body: letter() } }).read)
  await w.call('legal.watchLaw', { slug, path: 'rz-2', on: true })
  w.db.run("UPDATE laws SET checkedAt = '2020-01-01T00:00:00.000Z' WHERE id = ?", [id])
  await refreshPapers(w.db, web({ [address]: { body: letter('vier') } }).read)
  const { versions } = await w.call('legal.law', { slug })
  expect(versions.map((v: { validFrom: string; known: number }) => [v.validFrom, v.known])).toEqual([[today(), 0], ['2025-05-05', 1]])
  expect(w.db.one('SELECT title, href FROM notices ORDER BY id DESC')).toEqual({ title: 'Flächenschreiben, Rz. 2 hat sich geändert', href: `/gesetze/${slug}/rz-2?aenderung=${versions[0].id}` })
})
test('letters the program filed as PDF are read, so that their quotations are found', async () => {
  const c = testClient(w.db, { name: 'Vermieter GmbH' })
  const bytes = await render({ content: 'Wir legen Einspruch ein und berufen uns auf das BMF-Schreiben vom 5. Mai 2025, Rn. 2.' })
  const documentId = saveDocument(w.db, { clientId: c.id, name: 'Einspruch.pdf', mime: 'application/pdf', bytes, kind: 'letter', status: 'filed', title: 'Einspruch', date: today(), source: 'post', userId: null })
  const { slug } = w.db.one<{ slug: string }>("SELECT slug FROM laws WHERE abbr = 'Flächenschreiben'")!
  const quoting = (path: string) => w.call('legal.quotingClients', { slug, path })
  expect(await quoting('rz-2')).toEqual([])
  expect(await readOwnLetters(w.db)).toBe(1)
  expect(await readOwnLetters(w.db)).toBe(0)
  expect(await quoting('rz-2')).toMatchObject([{ name: 'Vermieter GmbH', hits: [{ what: 'Dokument', title: 'Einspruch', href: `/m/${c.id}/belege/${documentId}`, snippet: expect.stringContaining('Rn. 2') }] }])
  expect(await quoting('rz-1')).toEqual([])
})
