import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createServer, type Server } from 'node:net'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { fetchMail } from '../../src/server/modules/documents/mailbox.ts'
import { readFile } from '../../src/server/modules/documents/read/extract.ts'
import { readWaiting } from '../../src/server/modules/documents/reader.ts'
import { takeIn } from '../../src/server/modules/documents/store.ts'
import { seal } from '../../src/server/secrets.ts'
import { testClient, type World, world } from '../helpers.ts'
import { send } from './paper.ts'

let w: World
beforeAll(async () => void (w = await world()))
const context = { self: { name: 'Test GmbH', vatId: null, taxNumber: null, iban: null }, partners: [] }

/** One page with one line of text in a tiny font. */
function pdf(text: string): Uint8Array {
  const stream = `BT /F1 1 Tf 10 700 Td (${text}) Tj ET`
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  let out = '%PDF-1.4\n'
  const at: number[] = []
  objects.forEach((o, i) => {
    at.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  return strToU8(`${out}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF`)
}
/** How long nobody else was served while `work` ran. */
async function blocked(work: () => Promise<unknown>): Promise<number> {
  let worst = 0
  let last = performance.now()
  const step = () => {
    const now = performance.now()
    worst = Math.max(worst, now - last)
    last = now
  }
  const timer = setInterval(step, 10)
  await work()
  await Bun.sleep(20)
  step()
  clearInterval(timer)
  return worst
}

describe('a file made to be slow does not stop the server', () => {
  const xml = (body: string) => strToU8(`<?xml version="1.0"?>${body}`)
  const cases: [string, Uint8Array, string][] = [
    ['XML of brackets', xml('<'.repeat(200_000)), 'application/xml'],
    ['e-invoice of brackets', xml(`<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2">${'<x>'.repeat(60_000)}`), 'application/xml'],
    ['PDF with one long word', pdf('a'.repeat(200_000)), 'application/pdf'],
    ['PDF with one long number', pdf('1.'.repeat(100_000)), 'application/pdf'],
    ['PDF full of "Rechnung"', pdf('Rechnung'.repeat(25_000)), 'application/pdf'],
  ]
  for (const [name, bytes, mime] of cases) {
    test(name, async () => {
      const start = performance.now()
      const pause = await blocked(() => readFile(bytes, mime, context).catch(() => null))
      expect(pause).toBeLessThan(1500)
      expect(performance.now() - start).toBeLessThan(20_000)
    }, 120_000)
  }
  test('an ordinary XML keeps its words without the tags', async () => {
    expect((await readFile(xml('<a href="x">Guten</a><b>Tag &gt; Nacht</b> < 5'), 'application/xml', context)).text).toBe('Guten Tag &gt; Nacht < 5')
  })
  test('a document that ends the server twice is not read a third time', async () => {
    const c = testClient(w.db)
    const { body } = await send(w, c.id, [{ name: 'a.txt', bytes: strToU8('Hallo Welt') }])
    const id = body.taken[0]!.id
    await readWaiting(w.db)
    const state = () => w.db.one<any>('SELECT readState, readTries, data FROM documents WHERE id = ?', [id])
    expect(state()).toMatchObject({ readState: 'done', readTries: 0 })
    // As after two starts of the server in the middle of the work.
    w.db.update('documents', id, { readState: 'waiting', readTries: 2 })
    await readWaiting(w.db)
    expect(state()).toMatchObject({ readState: 'failed' })
    expect(JSON.parse(state().data).error).toContain('abgebrochen')
    // A person may try again.
    await w.call('documents.reread', { clientId: c.id, ids: [id] })
    await readWaiting(w.db)
    expect(state()).toMatchObject({ readState: 'done', readTries: 0 })
  })
})

describe('archives', () => {
  const big = (n: number) => {
    const a = new Uint8Array(110 * 1024 * 1024)
    a[0] = n
    return zipSync({ 'a.txt': a }, { level: 9 })
  }
  test('archives inside an archive share one limit', () => {
    const c = testClient(w.db)
    const outer = zipSync(Object.fromEntries([1, 2, 3].map((n) => [`${n}.zip`, big(n)])))
    expect(() => w.db.tx(() => takeIn(w.db, c.id, { name: 'o.zip', bytes: outer, source: 'upload', target: 'inbox' }))).toThrow('300 MB')
    expect(w.db.value('SELECT COUNT(*) FROM documents WHERE clientId = ?', [c.id])).toBe(0)
  }, 60_000)
  test('a false size in the directory does not help', () => {
    const c = testClient(w.db)
    const zip = zipSync({ 'a.txt': new Uint8Array(400 * 1024 * 1024) }, { level: 9 })
    const v = new DataView(zip.buffer, zip.byteOffset)
    for (let i = zip.length - 46; i > 0; i--) if (v.getUint32(i, true) === 0x02014b50) v.setUint32(i + 24, 10, true)
    expect(() => takeIn(w.db, c.id, { name: 'a.zip', bytes: zip, source: 'upload', target: 'inbox' })).toThrow('300 MB')
  }, 60_000)
  test('files and mails count together', async () => {
    const c = testClient(w.db)
    const small = (from: number) => zipSync(Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`${from + i}.txt`, strToU8(`Text ${from + i}`)])))
    const { body } = await send(w, c.id, [{ name: 'eins.zip', bytes: small(0) }, { name: 'zwei.zip', bytes: small(1000) }])
    expect(body.taken).toHaveLength(300)
    expect(body.refused.map((r) => r.name)).toEqual(['zwei.zip'])
    const parts = Array.from({ length: 501 }, (_, i) => `--x\r\nContent-Disposition: attachment; filename="${i}.csv"\r\n\r\n${i}\r\n`).join('')
    const mail = await send(w, c.id, [{ name: 'viel.eml', bytes: strToU8(`From: a@b.example\r\nContent-Type: multipart/mixed; boundary=x\r\n\r\n${parts}--x--`) }])
    expect(mail.body.refused[0]!.reason).toContain('zu viele')
  }, 60_000)
})

test('the list inside an archive cannot carry a formula', async () => {
  const c = testClient(w.db)
  const { body } = await send(w, c.id, [{ name: 'a.txt', bytes: strToU8('Formel') }])
  await readWaiting(w.db)
  await w.call('documents.save', { clientId: c.id, id: body.taken[0]!.id, partnerName: '=HYPERLINK("http://x.example";"hier")', number: '@SUM(1)' })
  const response = await w.fetch(`documents/${c.id}/zip?ids=${body.taken[0]!.id}`)
  const list = new TextDecoder().decode(unzipSync(new Uint8Array(await response.arrayBuffer()))['Inhalt.csv']!)
  expect(list).toContain(`"'=HYPERLINK(""http://x.example"";""hier"")"`)
  expect(list).toContain(`"'@SUM(1)"`)
})

describe('one bad mail', () => {
  const attachment = (subject: string, name: string, bytes: Uint8Array) => [`From: a@lieferant.example`, `Subject: ${subject}`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="abc"', '', '--abc', 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${name}"`, '', Buffer.from(bytes).toString('base64'), '--abc--', ''].join('\r\n')
  const mails = new Map([[1, attachment('Kaputt', 'defekt.zip', strToU8('PK\x03\x04 das ist kein Archiv'))], [2, 'zu groß'], [3, attachment('Gut', 'beleg.csv', strToU8('Quittung 12,00'))]])
  const seen = new Set<number>()
  const server: Server = createServer((socket) => {
    socket.on('error', () => {})
    socket.write('* OK bereit\r\n')
    let rest = ''
    socket.on('data', (chunk) => {
      rest += chunk.toString('latin1')
      for (let end = rest.indexOf('\r\n'); end >= 0; end = rest.indexOf('\r\n')) {
        const line = rest.slice(0, end)
        rest = rest.slice(end + 2)
        if (/\{\d+\}$/.test(line)) {
          socket.write('+ weiter\r\n')
          continue
        }
        const tag = /^a\d+/.exec(line)?.[0] ?? `a1`
        const id = Number(/UID \w+ (\d+)/.exec(line)?.[1])
        if (line.includes('SEARCH')) socket.write(`* SEARCH ${[...mails.keys()].filter((k) => !seen.has(k)).join(' ')}\r\n`)
        if (line.includes('RFC822.SIZE')) socket.write(`* 1 FETCH (UID ${id} RFC822.SIZE ${id === 2 ? 99_000_000 : mails.get(id)!.length})\r\n`)
        if (line.includes('BODY.PEEK')) socket.write(`* 1 FETCH (UID ${id} BODY[] {${mails.get(id)!.length}}\r\n${mails.get(id)})\r\n`)
        if (line.includes('STORE')) seen.add(id)
        if (/^a\d+/.test(line) || line === '' || line.length < 40) socket.write(`${tag} OK\r\n`)
      }
    })
  })
  let port = 0
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as { port: number }).port
  })
  afterAll(() => void server.close())

  test('does not hold up the others, is noted and kept whole', async () => {
    const c = testClient(w.db)
    w.db.insert('documentMailboxes', { clientId: c.id, host: '127.0.0.1', port, user: 'x', password: seal(w.db, 'y'), folder: 'INBOX' })
    const row = () => w.db.one<any>('SELECT * FROM documentMailboxes WHERE clientId = ?', [c.id])
    await fetchMail(w.db, row(), true)
    expect([...seen]).toEqual([1, 2, 3])
    expect(row().lastError).toContain('Kaputt')
    expect(row().lastError).toContain('60 MB')
    const docs = w.db.all<any>('SELECT name, title, mime, status FROM documents WHERE clientId = ? ORDER BY id', [c.id])
    expect(docs).toMatchObject([{ title: 'Kaputt', mime: 'message/rfc822', status: 'new' }, { name: 'beleg.csv' }])
    await fetchMail(w.db, row(), true)
    expect(row().lastError).toBeNull()
  })
})
