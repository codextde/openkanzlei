import { beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import { splitPaper } from '../../../src/core/legal/library/paper.ts'
import { textOfDocx, textOfHtml } from '../../../src/core/legal/library/upload.ts'
import { loadPaper, refreshPapers } from '../../../src/server/modules/legal/papers.ts'
import { getDocument, Incoming, type Reply } from '../../../src/server/modules/system/outside.ts'
import { type World, world } from '../../helpers.ts'

/** Files and web servers that were made to stop the program. */
setDefaultTimeout(90_000)
let w: World
beforeAll(async () => {
  w = await world()
})
const law = '§ 1 Abgaben\nDie Gemeinden erheben Abgaben nach diesem Gesetz, soweit nichts anderes bestimmt ist.\n§ 2 Satzung\nAbgaben brauchen eine Satzung.'
async function upload(path: string, name: string, body: string | Uint8Array, fields: Record<string, string> = {}) {
  const form = new FormData()
  form.append('file', new File([body as BlobPart], name))
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  let [last, pause] = [performance.now(), 0]
  const beat = setInterval(() => ([pause, last] = [Math.max(pause, performance.now() - last), performance.now()]), 10)
  const answer = await w.fetch(path, { method: 'POST', body: form })
  await Bun.sleep(20)
  clearInterval(beat)
  // The server answers others while a file is read.
  expect(pause).toBeLessThan(1000)
  return { status: answer.status, ...((await answer.json()) as { id: number; slug: string; error?: string }) }
}
/** A child that is stopped when it hangs; the last lines say where. */
async function run(command: string[], timeout = 80_000) {
  const child = Bun.spawn([process.execPath, ...command], { cwd: `${import.meta.dir}/../../..`, stdout: 'pipe', stderr: 'pipe', timeout, killSignal: 'SIGKILL' })
  const [out, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { code, end: `${out.trim().split('\n').slice(-6).join('\n')}\n${errors.trim().split('\n').slice(-20).join('\n')}` }
}

test('no reader of files from strangers runs long on repetitions of what it looks for', async () => {
  expect(await run(['test/legal/library/patterns.ts'], 280_000)).toMatchObject({ code: 0, end: expect.stringContaining('done') })
}, 300_000)
test('a web server that means harm costs one visit', async () => {
  const { code, end } = await run(['test', './test/legal/library/stranger.ts'])
  expect({ code, end: code === 0 ? '' : end }).toEqual({ code: 0, end: '' })
})
test('an answer is read once, whatever its packets are, and only when it is one', () => {
  const chunked = 'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n'
  const bytes = Buffer.from(`${chunked}${'1\r\nx\r\n'.repeat(1_000_000)}0\r\n\r\n`)
  const got = new Incoming(30_000_000)
  const start = performance.now()
  let body: Uint8Array | undefined
  for (let at = 0; at < bytes.length; at += 4096) body = got.add(bytes.subarray(at, at + 4096)).body(false)
  expect(body?.length).toBe(1_000_000)
  expect(performance.now() - start).toBeLessThan(3000)
  const read = (text: string) => new Incoming(100_000).add(Buffer.from(text)).body(false)
  for (const size of ['-6', '', '+3', '0x3', ' 3', '3 4', '123456789', 'x'.repeat(2000)]) expect(() => read(`${chunked}${size}\r\nabc\r\n`)).toThrow('beschädigt')
  expect(() => read(`${chunked}2\r\nabc\r\n`)).toThrow('beschädigt')
  expect(() => read(`HTTP/1.1 200 OK\r\n${'x: y\r\n'.repeat(12_000)}`)).toThrow('nicht mit HTTP')
  expect(() => read('x'.repeat(100_001))).toThrow('zu groß')
})
test('small files that would grow or take minutes: a sentence, or a text of sane size', async () => {
  const word = zipSync({ 'word/document.xml': strToU8('<w:p '.repeat(400_000)) })
  expect(word.length).toBeLessThan(10_000)
  expect(await upload('legal/papers', 'erlass.docx', word, { kind: 'decree', abbr: 'X' })).toMatchObject({ status: 400, error: expect.stringContaining('kein lesbarer Text') })
  const bomb = zipSync({ 'word/document.xml': strToU8('<w:p><w:t>Ein Satz.</w:t></w:p>'.repeat(2_000_000)) })
  expect(await upload('legal/papers', 'erlass.docx', bomb, { kind: 'decree', abbr: 'X' })).toMatchObject({ status: 400, error: expect.stringContaining('länger, als ein Gesetz') })
  expect(await upload('legal/rulings', 'urteile.zip', zipSync({ 'a.xml': strToU8('<p>x</p>'.repeat(3_000_000)) }))).toMatchObject({ status: 400, error: expect.stringContaining('größer als 5 MB') })
  const lists = `<body>${'<ul>'.repeat(32_000)}${'x<br>'.repeat(32_000)}`
  expect(textOfHtml(lists).length).toBeLessThan(5 * lists.length)
  expect(textOfDocx(`${'<w:p '.repeat(100_000)}<w:p><w:t>Ein Satz.</w:t></w:p>`)).toBe('Ein Satz.')
  expect(splitPaper(`${'.'.repeat(100_000)}x`, 'letter')).toHaveLength(1)
  expect(w.db.value('SELECT COUNT(*) FROM laws')).toBe(0)
  // The same way for another version of a text that is here.
  const { id } = await upload('legal/papers', 'kag.txt', law, { kind: 'state', abbr: 'KAG X', validFrom: '2020-01-01' })
  expect(await upload(`legal/laws/${id}/version`, 'alt.docx', bomb, { validFrom: '2010-01-01' })).toMatchObject({ status: 400 })
  expect(w.db.value('SELECT COUNT(*) FROM lawVersions')).toBe(1)
})
test('what a file says about itself is no longer than what a person may type', async () => {
  const long = `Bundesministerium der Finanzen\nDATUM 15. Oktober 2024\nAktenzeichen: ${'IVC9'.repeat(20_000)}\nBetreff: ${'langer Titel '.repeat(40_000)}\nEin Satz mit vielen Buchstaben.`
  const { slug } = await upload('legal/papers', 'brief.txt', long, { kind: 'letter' })
  expect(w.db.one('SELECT abbr, length(title) AS title, length(fileNumber) AS number FROM laws WHERE slug = ?', [slug])).toEqual({ abbr: 'BMF v. 15.10.2024', title: 300, number: 80 })
  for (const [name, input] of [['legal.librarySearch', { text: 'Buchstaben' }], ['legal.librarySearch', { text: 'BMF v. 15.10.2024' }], ['legal.quotingClients', { slug }], ['legal.library', {}]] as const) await w.call(name, input)
  const xml = `<norm><jurabk>${'LangG '.repeat(50_000)}</jurabk><langue>Gesetz</langue></norm><norm><enbez>§ 1</enbez><text><Content><P>Ein Satz mit genug Buchstaben für ein Gesetz.</P></Content></text></norm>`
  const made = await upload('legal/papers', 'gesetz.xml', xml, { kind: 'state' })
  expect(w.db.value<string>('SELECT abbr FROM laws WHERE id = ?', [made.id])!.length).toBeLessThanOrEqual(60)
})
test('a link that took the server down twice is not tried a third time', async () => {
  const { id } = await w.call('legal.addPaperLink', { kind: 'state', abbr: 'KAG Y', url: 'https://schlecht.example/%E0%A4%A' })
  const row = () => w.db.one<{ wanted: number; tries: number; error: string | null }>('SELECT wanted, tries, error FROM laws WHERE id = ?', [id])!
  let visits = 0
  const answer = (body: string): Reply & { url: string } => ({ status: 200, body: strToU8(body), type: 'text/plain', modified: null, location: null, url: '' })
  // The count stands in the row before the visit starts: whatever happens then, it stays.
  const falls = async () => (visits++, expect(row().tries).toBe(visits), new Promise<never>(() => {}))
  for (const n of [1, 2]) {
    void refreshPapers(w.db, falls)
    expect([visits, row()]).toEqual([n, { wanted: 1, tries: n, error: null }])
  }
  await refreshPapers(w.db, falls)
  expect([visits, row()]).toEqual([2, { wanted: 0, tries: 0, error: expect.stringContaining('mehrfach abgebrochen') }])
  // Somebody who asks for it once more gets it.
  expect(await loadPaper(w.db, id, async () => answer(law))).toBe('new')
  expect(row()).toEqual({ wanted: 0, tries: 0, error: null })
})
test('a robots.txt does not lead to another port', async () => {
  const asked: string[] = []
  const site = async (url: URL): Promise<Reply> => {
    asked.push(url.href)
    return { status: 302, body: new Uint8Array(), type: '', modified: null, location: 'https://b.example:8443/admin?do=1' }
  }
  await expect(getDocument('https://hafen.example/x', null, site)).rejects.toThrow('robots.txt nicht erreichbar')
  expect(asked).toEqual(['https://hafen.example/robots.txt'])
})
