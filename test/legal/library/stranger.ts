/** The way through a real socket to a web server that means harm. Runs in a process of its own (hostile.test.ts): it bends the modules for DNS and TLS, and a server that hangs has to be stopped from outside. */
import { expect, mock, test } from 'bun:test'
import * as dns from 'node:dns/promises'
import { type AddressInfo, connect, createServer } from 'node:net'
import * as tls from 'node:tls'

const answers = new Map<string, string>()
const stranger = createServer((socket) => {
  socket.on('error', () => {})
  socket.on('data', (d) => socket.write(answers.get(d.toString().split(' ')[1]!) ?? 'HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n'))
})
await new Promise<void>((ready) => stranger.listen(0, '127.0.0.1', ready))
const { port } = stranger.address() as AddressInfo
// Only the way there is another one: the name leads to a public address, the socket to this machine.
mock.module('node:dns/promises', () => ({ ...dns, lookup: async () => [{ address: '93.184.215.14', family: 4 }] }))
mock.module('node:tls', () => ({ ...tls, connect: (_: unknown, ready: () => void) => connect({ host: '127.0.0.1', port }, ready) }))
const { world } = await import('../../helpers.ts')
const { refreshPapers } = await import('../../../src/server/modules/legal/papers.ts')

const w = await world()
const page = 'HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n'
const chunked = `${page}Transfer-Encoding: chunked\r\n\r\n`
const whole = (body: string) => `${page}Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`
const law = '§ 1 Abgaben\nDie Gemeinden erheben Abgaben nach diesem Gesetz, soweit nichts anderes bestimmt ist.\n§ 2 Satzung\nAbgaben brauchen eine Satzung.'
let host = 0
/** Loads a text from a new host and says how it ended and how long the server stood still. */
async function load(robots: string | null, text: string, by: 'person' | 'job' = 'person') {
  answers.clear()
  if (robots) answers.set('/robots.txt', robots)
  answers.set('/kag.html', text)
  const { id } = await w.call('legal.addPaperLink', { kind: 'state', abbr: `KAG ${++host}`, url: `https://h${host}.example/kag.html` })
  let [last, pause] = [performance.now(), 0]
  const beat = setInterval(() => ([pause, last] = [Math.max(pause, performance.now() - last), performance.now()]), 10)
  if (by === 'job') await refreshPapers(w.db)
  else await w.call('legal.loadPaper', { id }).catch(() => undefined)
  await Bun.sleep(20)
  clearInterval(beat)
  expect(pause).toBeLessThan(1500)
  return w.db.one<{ wanted: number; tries: number; error: string | null; loadedAt: string | null }>('SELECT wanted, tries, error, loadedAt FROM laws WHERE id = ?', [id])!
}

test('honest answers arrive, whole or in chunks', async () => {
  const chunks = law.match(/[\s\S]{1,7}/g)!.map((c) => `${Buffer.byteLength(c).toString(16)}\r\n${c}\r\n`).join('')
  for (const answer of [whole(law), `${chunked}${chunks}0\r\n\r\n`]) expect(await load(null, answer)).toMatchObject({ error: null, wanted: 0, tries: 0, loadedAt: expect.any(String) })
  expect(w.db.value<string>("SELECT text FROM lawNorms WHERE path = '2' ORDER BY id DESC")).toBe('Abgaben brauchen eine Satzung.')
})
test('a chunk of negative length ends the visit, asked by a person or by the job after a start', async () => {
  for (const by of ['person', 'job'] as const) {
    expect(await load(`${chunked}-6\r\n`, whole(law), by)).toMatchObject({ loadedAt: null, wanted: 0, error: expect.stringContaining('robots.txt') })
    expect(await load(null, `${chunked}-6\r\n`, by)).toMatchObject({ loadedAt: null, wanted: 0, error: expect.stringContaining('beschädigt') })
  }
})
test('a robots.txt of spaces and megabytes of tiny chunks do not stop the server', async () => {
  expect(await load(whole(`User-agent: *\nDisallow: ${' '.repeat(6000)}#\u2028`), whole(law))).toMatchObject({ error: null })
  expect(await load(null, `${chunked}${'1\r\nx\r\n'.repeat(2_000_000)}0\r\n\r\n`)).toMatchObject({ error: null })
})
