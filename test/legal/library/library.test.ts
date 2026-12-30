import { beforeAll, expect, test } from 'bun:test'
import { loadFeed, loadLaw, type Read, refreshLibrary } from '../../../src/server/modules/legal/library.ts'
import { searchLibrary } from '../../../src/server/modules/legal/librarySearch.ts'
import { type Actor, person } from '../../admin/actors.ts'
import { testClient, type World, world } from '../../helpers.ts'
import { feed, ruling, ustg, zip } from './samples.ts'

let w: World
let reader: Actor
let outsider: Actor
beforeAll(async () => {
  w = await world()
  const mine = testClient(w.db, { name: 'Meine GmbH' })
  // No right for the office: reads, but chooses nothing.
  reader = await person(w, { kind: 'staff', role: 'staff', email: 'reader@test.example', clients: [{ clientId: mine.id, perms: {} }], perms: { rewe: 'write' } })
  outsider = await person(w, { email: 'kunde@test.example', clients: [{ clientId: mine.id, perms: { belege: 'write' } }] })
})
/** Stands in for the two sites and keeps what was asked. */
function site(answers: Record<string, { status?: number; body?: Uint8Array | string; modified?: string } | Error>) {
  const asked: { url: string; since: string | null }[] = []
  const read: Read = async (url, since) => {
    asked.push({ url, since: since ?? null })
    const a = answers[url] ?? { status: 404 }
    if (a instanceof Error) throw a
    return { status: a.status ?? 200, body: typeof a.body === 'string' ? new TextEncoder().encode(a.body) : (a.body ?? new Uint8Array()), modified: a.modified ?? null }
  }
  return { asked, read }
}
const address = 'https://www.gesetze-im-internet.de/ustg_1980/xml.zip'
const stand = 'Mon, 28 Dec 2026 19:55:38 GMT'
let id: number

test('nothing is loaded before somebody asks; the right decides who may', async () => {
  const none = site({})
  await refreshLibrary(w.db, none.read, 0)
  expect(none.asked).toEqual([])
  await expect(reader.call('legal.addLaws', { laws: [{ slug: 'ustg_1980' }] })).rejects.toThrow('fehlt das Recht')
  await expect(outsider.call('legal.library')).rejects.toThrow('für die Kanzlei')
  await expect(w.call('legal.addLaws', { laws: [{ slug: '../../etc' }] })).rejects.toThrow('gibt es nicht')
  ;[id] = (await w.call('legal.addLaws', { laws: [{ slug: 'ustg_1980' }] })).ids
  expect((await w.call('legal.addLaws', { laws: [{ slug: 'ustg_1980' }] })).ids).toEqual([id])
  expect((await reader.call('legal.librarySearch', { text: '§ 17 Abs. 2 UStG' })).jump).toEqual({ type: 'missing', law: 'UStG', label: '§ 17 Abs. 2 UStG', slug: 'ustg_1980' })
})
test('loads once, asks for changes only, and keeps the old text when the site fails', async () => {
  const first = site({ [address]: { body: zip('BJNR119530979.xml', ustg()), modified: stand } })
  expect(await loadLaw(w.db, id, first.read)).toBe('new')
  expect(first.asked).toEqual([{ url: address, since: null }])
  const same = site({ [address]: { status: 304 } })
  expect(await loadLaw(w.db, id, same.read)).toBe('same')
  expect(same.asked[0]!.since).toBe(stand)
  await expect(loadLaw(w.db, id, site({ [address]: new Error('Der Server antwortet nicht.') }).read)).rejects.toThrow('UStG ließ sich nicht laden. Der Server antwortet nicht.')
  await expect(loadLaw(w.db, id, site({ [address]: { body: zip('x.xml', '<html/>') } }).read)).rejects.toThrow('kein Gesetz')
  const [law] = (await reader.call('legal.library')).laws
  expect(law).toMatchObject({ abbr: 'UStG', state: 'zuletzt geändert durch Art. 5 G v. 29.6.2026 I Nr. 197', pending: [expect.stringContaining('1.1.2027')], error: expect.stringContaining('kein Gesetz') })
  expect(w.db.value('SELECT COUNT(*) FROM lawNorms WHERE lawId = ?', [id])).toBe(5)
  // Another line about the state is no new text.
  expect(await loadLaw(w.db, id, site({ [address]: { body: zip('BJNR119530979.xml', ustg('zuletzt geändert durch G v. 1.1.2027')) } }).read)).toBe('same')
  expect(w.db.value('SELECT COUNT(*) FROM lawNorms WHERE lawId = ?', [id])).toBe(5)
})
test('the hourly look: a copy of a week is asked again, a fresh one is not', async () => {
  const s = site({ [address]: { status: 304 } })
  await refreshLibrary(w.db, s.read, 0)
  expect(s.asked).toEqual([])
  w.db.run("UPDATE laws SET checkedAt = '2020-01-01T00:00:00.000Z'")
  await refreshLibrary(w.db, s.read, 0)
  await refreshLibrary(w.db, s.read, 0)
  expect(s.asked).toHaveLength(1)
})
test('a quotation anywhere in the search jumps to the paragraph; words are found with their endings and umlauts', async () => {
  const search = (text: string) => reader.call('legal.librarySearch', { text })
  expect((await search('Forderungsausfall § 17 Abs. 2 UStG')).jump).toMatchObject({ type: 'law', law: 'UStG', slug: 'ustg_1980', path: '17', part: '2', label: '§ 17 Abs. 2 UStG', sure: true })
  expect((await search('§ 99 UStG')).jump).toEqual({ type: 'missing', law: 'UStG', label: '§ 99 UStG', slug: null })
  const hits = (await search('ÄNDERUNG bemessungsgrund')).laws
  expect(hits.map((h: { key: string }) => h.key)).toEqual(['§ 17'])
  expect(hits[0].snippet).toContain('Bemessungsgrundlage')
  // The quotation is no search word of its own.
  expect((await search('§ 15a UStG Bemessungsgrundlage')).laws.map((h: { key: string }) => h.key)).toEqual((await search('Bemessungsgrundlage')).laws.map((h: { key: string }) => h.key))
  // Both words have to be there.
  expect((await search('Kleinunternehmer Anzahlung')).laws).toEqual([])
  const norm = await reader.call('legal.norm', { slug: 'ustg_1980', path: '17' })
  expect(norm).toMatchObject({ key: '§ 17', before: { path: '15a' }, next: { path: '19' }, url: 'https://www.gesetze-im-internet.de/ustg_1980/__17.html' })
})
test('decisions: notice from the feed, then the full text from the file a person saved', async () => {
  await expect(w.call('legal.loadRulingFeed')).rejects.toThrow('einschalten')
  const bfh = site({ 'https://www.bundesfinanzhof.de/de/precedent.rss': { body: feed } })
  expect(await loadFeed(w.db, bfh.read)).toBe(1)
  expect(await loadFeed(w.db, bfh.read)).toBe(0)
  const [notice] = await reader.call('legal.rulings')
  expect(notice).toMatchObject({ fileNumber: 'V R 7/24', full: 0, published: '2026-05-07', date: null })
  const send = (who: { cookie: string }, name: string, body: Uint8Array | string) => {
    const form = new FormData()
    form.append('file', new File([body as BlobPart], name))
    return w.fetch('legal/rulings', { method: 'POST', body: form, headers: { cookie: who.cookie } })
  }
  expect((await send(reader, 'a.xml', ruling())).status).toBe(403)
  expect(await (await send(w, 'a.xml', '<x/>')).json()).toMatchObject({ error: expect.stringContaining('keine Entscheidung') })
  const saved = await (await send(w, 'jb-STRE202610088.zip', zip('STRE202610088.xml', ruling()))).json()
  expect(saved).toEqual({ ids: [notice.id], known: 0, failed: [] })
  expect(await reader.call('legal.ruling', { id: notice.id })).toMatchObject({ date: '2026-02-12', published: '2026-05-07', headnote: 'Zinsen nach § 233a AO sind keine Strafe.' })
  // The feed does not take the text away again.
  await loadFeed(w.db, bfh.read)
  await w.call('legal.saveRulingFeed', { bfh: true })
  await expect(w.call('legal.loadRulingFeed')).rejects.toThrow('eine Minute Abstand')
  const found = searchLibrary(w.db, 'was sagt V R 7/24')
  expect(found.jump).toEqual({ type: 'ruling', id: notice.id, label: 'BFH, V R 7/24' })
  expect(searchLibrary(w.db, 'Vollverzinsung Klägerin').rulings).toMatchObject([{ fileNumber: 'V R 7/24', title: 'Vollverzinsung nach § 233a AO', full: true }])
})
