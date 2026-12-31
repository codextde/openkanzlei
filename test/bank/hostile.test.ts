import { beforeEach, describe, expect, test } from 'bun:test'
import { deflateSync } from 'node:zlib'
import { createCanvas } from '@napi-rs/canvas'
import type { Content } from 'pdfmake/interfaces'
import { addDays } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { currentClient, type World, world } from '../helpers.ts'
import { type PaperData, paperPdf, own, signed } from './paperSamples.ts'

let w: World
let client: Client
const upload = async (name: string, body: Uint8Array, clientId = client.id) => {
  const form = new FormData()
  form.append('file', new File([body as BlobPart], name))
  return ((await (await w.fetch(`bank/${clientId}/import`, { method: 'POST', body: form })).json()) as any)[0]
}
const account = (clientId: number) => w.call('bank.saveAccount', { clientId, kind: 'giro', name: 'Girokonto', account: '1200', iban: own })
const day = (i: number, opening = 10_000 + i * 100): PaperData => ({ number: i + 1, from: addDays('2026-01-01', i), to: addDays('2026-01-01', i), opening, bookings: [{ date: addDays('2026-01-01', i), amount: 100, type: 'Gutschrift', name: `Kunde ${i + 1}` }] })

/** Pages that all print the same packed content. */
function pdfWith(pages: number, content: Buffer, filter = '/FlateDecode', packed = deflateSync(content, { level: 9 })): Uint8Array {
  const objects: (string | Buffer)[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${5 + i} 0 R`).join(' ')}] >>`,
    Buffer.concat([Buffer.from(`<< /Length ${packed.length} /Filter ${filter} >>\nstream\n`), packed, Buffer.from('\nendstream')]),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...Array.from({ length: pages }, () => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 3 0 R /Resources << /Font << /F1 4 0 R >> >> >>'),
  ]
  const out = [Buffer.from('%PDF-1.7\n')]
  const at = objects.map((o, i) => {
    const place = out.reduce((n, b) => n + b.length, 0)
    out.push(Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(o as string), Buffer.from('\nendobj\n')]))
    return place
  })
  const end = out.reduce((n, b) => n + b.length, 0)
  out.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${end}\n%%EOF`))
  return new Uint8Array(Buffer.concat(out))
}
const words = Buffer.from('BT /F1 9 Tf 50 700 Td (Kontoauszug Nr. 3 Umsaetze und noch mehr Buchstaben) Tj ET\n')

beforeEach(async () => {
  w = await world()
  client = currentClient(w.db, { name: 'Test GmbH' })
  await account(client.id)
})

describe('Seiten, die niemand gelesen hat', () => {
  test('Hundert Tagesauszüge in einer Datei kommen alle an', async () => {
    const result = await upload('jahr.pdf', await paperPdf(...Array.from({ length: 100 }, (_, i) => signed(day(i)))))
    expect(result.statements).toHaveLength(100)
    expect(result.statements.flatMap((s: any) => s.problems)).toEqual([])
  })
  test('Mehr Seiten, als gelesen werden: ein Satz, kein halber Auszug', async () => {
    expect(await upload('dick.pdf', pdfWith(600, words))).toMatchObject({ state: 'error', error: expect.stringContaining('600 Seiten') })
  })
  test('Gedruckte Seiten und mittendrin ein Scan: er wird auch gelesen; zu viele Scans sagen es', async () => {
    const canvas = createCanvas(900, 600)
    const x = canvas.getContext('2d')
    x.fillStyle = '#fff'
    x.fillRect(0, 0, 900, 600)
    x.fillStyle = '#000'
    x.font = '24px sans-serif'
    x.fillText('Kontoauszug Nr. 13, Zahlung an Lieferant -5.000,00', 20, 60)
    const scan: Content[] = [{ image: `data:image/png;base64,${canvas.toBuffer('image/png').toString('base64')}`, width: 500 }]
    const printed = Array.from({ length: 12 }, (_, i) => signed(day(i)))
    // The picture says more than the statement before it: nobody can store that unseen.
    expect((await upload('scan.pdf', await paperPdf(...printed, scan))).state).toBe('paper')
    expect(await upload('scans.pdf', await paperPdf(...Array.from({ length: 13 }, () => scan)))).toMatchObject({ state: 'error', error: expect.stringContaining('eingescannte Seiten') })
    expect(w.db.value('SELECT COUNT(*) FROM bankStatements')).toBe(0)
  }, 400_000)
})

describe('Kleine Dateien, die groß werden', () => {
  test.each([['einfach gepackt', '/FlateDecode', (b: Buffer) => deflateSync(b, { level: 9 })], ['doppelt gepackt', '[/FlateDecode /FlateDecode]', (b: Buffer) => deflateSync(deflateSync(b, { level: 9 }))]] as const)('Ein Strom von 300 MB, %s, wird nicht ausgepackt', async (_, filter, pack) => {
    const content = Buffer.concat([words, Buffer.alloc(300e6, ' ')])
    const bytes = pdfWith(1, content, filter, pack(content))
    expect(bytes.length).toBeLessThan(400_000)
    Bun.gc(true)
    const before = process.memoryUsage().rss
    let top = 0
    const timer = setInterval(() => (top = Math.max(top, process.memoryUsage().rss)), 10)
    const result = await upload('bombe.pdf', bytes)
    clearInterval(timer)
    expect(result).toMatchObject({ state: 'error', error: expect.stringContaining('ausgepackt') })
    expect(top - before).toBeLessThan(300e6)
  })
  test('Was sich vorher nicht ausmessen lässt, hält die Grenze für den Speicher auf, und danach geht es weiter', async () => {
    // Two bytes stand for 128 (RunLengthDecode), and nothing in the file says so.
    const content = Buffer.alloc(24e6, Buffer.from([129, 32]))
    expect(await upload('lauf.pdf', pdfWith(1, content, '/RunLengthDecode', content))).toMatchObject({ state: 'error', error: expect.stringContaining('Speicher') })
    expect((await upload('gut.pdf', await paperPdf(signed(day(0))))).state).toBe('done')
  })
})

test('Eine Datei, die lange braucht, hält die anderen Mandanten nicht länger auf als sie selbst', async () => {
  const other = currentClient(w.db, { name: 'Andere GmbH' })
  await account(other.id)
  const good = await paperPdf(signed(day(0)))
  await upload('warm.pdf', good, other.id)
  const slow = pdfWith(3, Buffer.concat([words, Buffer.from('q 1 0 0 1 0 0 cm Q\n'.repeat(400_000))]))
  const form = new FormData()
  for (let i = 0; i < 8; i++) form.append('file', new File([slow as BlobPart, `% ${i}`], `${i}.pdf`))
  const order: string[] = []
  const long = w.fetch(`bank/${client.id}/import`, { method: 'POST', body: form }).then(async (r) => (order.push('long'), r.json()))
  await Bun.sleep(30)
  const short = upload('gut.pdf', await paperPdf(signed(day(1))), other.id).then((r) => (order.push('short'), r))
  const [many, one] = await Promise.all([long, short])
  expect(order).toEqual(['short', 'long'])
  expect(one.state).toBe('done')
  expect((many as any).map((r: any) => [r.file, r.state])).toEqual(Array.from({ length: 8 }, (_, i) => [`${i}.pdf`, 'error']))
})
