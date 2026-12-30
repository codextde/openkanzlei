import { beforeEach, expect, test } from 'bun:test'
import { zipFiles } from '../../src/core/exchange/zip.ts'
import type { Client } from '../../src/server/module.ts'
import { type DocumentKind, saveDocument } from '../../src/server/modules/files/service.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { testClient, type World, world } from '../helpers.ts'
import { download, send, take, text, trial, withNumbers } from './help.ts'

let w: World
let c: Client
let year: number
beforeEach(async () => {
  w = await world()
  setSetting(w.db, 'firm', { name: 'Testkanzlei', consultantNumber: 1001 })
  c = withNumbers(w, testClient(w.db))
  year = w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])!
  for (const [kind, account] of [['customer', '10001'], ['supplier', '70001']] as const) savePartner(w.db, c, { kind, name: `Partner ${account} & Co.`, account })
})
const file = (name: string, kind: DocumentKind, date: string) => saveDocument(w.db, { clientId: c.id, name, mime: 'application/pdf', bytes: new TextEncoder().encode(name), kind, date })
const span = { from: '2026-01-01', to: '2026-12-31' }

test('XML-Schnittstelle online: no package without consultant and client number', async () => {
  const fresh = testClient(w.db)
  saveDocument(w.db, { clientId: fresh.id, name: 'a.pdf', mime: 'application/pdf', bytes: new Uint8Array([1]), kind: 'invoice_in', date: '2026-03-10' })
  await expect(w.call('exchange.runDocuments', { clientId: fresh.id, ...span })).rejects.toThrow('Für die Übergabe fehlt die Mandantennummer beim Empfänger.')
})

test('XML-Schnittstelle online: files with booking proposals; a credit note goes without', async () => {
  const [invoice, bill, credit, letter] = [file('RE 1.pdf', 'invoice_out', '2026-03-10'), file('ä.pdf', 'invoice_in', '2026-03-11'), file('G-1.pdf', 'invoice_out', '2026-03-12'), file('Brief.pdf', 'letter', '2026-03-13')]
  post(w.db, c.id, [
    { date: '2026-03-10', amount: 119_000, side: 'S', account: '10001', contra: '8400', doc1: 'RE-1', documentId: invoice, dueDate: '2026-04-09' }, { date: '2026-03-10', amount: 10_700, side: 'S', account: '10001', contra: '8300', doc1: 'RE-1', documentId: invoice },
    { date: '2026-03-11', amount: 11_900, side: 'H', account: '70001', contra: '4930', taxKey: '9', doc1: 'L-1', documentId: bill }, { date: '2026-03-12', amount: 1_190, side: 'H', account: '10001', contra: '8400', doc1: 'G-1', documentId: credit },
  ])
  expect(await w.call('exchange.documentsPreview', { clientId: c.id, ...span })).toMatchObject({ documents: 4, parts: 1, proposals: 2, notes: [{ text: expect.stringContaining('ohne Buchungsvorschlag') }] })
  const { id } = await w.call('exchange.runDocuments', { clientId: c.id, ...span })
  const files = await download(w, `exchange/${c.id}/export/${id}?part=0`)
  const index = text(files['document.xml'])
  expect(index).toContain(`<consultantNumber>1001</consultantNumber>`)
  expect(index).toContain(`<clientNumber>${c.number}</clientNumber>`)
  expect(index.match(/<document guid=/g) ?? index.match(/<document /g)).toHaveLength(4)
  expect(Object.keys(files).filter((n) => n.endsWith('.xml')).length).toBe(3)
  const sale = text(Object.entries(files).find(([, bytes]) => text(bytes).includes('accountsReceivableLedger') && text(bytes).includes('<LedgerImport'))![1])
  expect(sale).toContain('consolidatedAmount="1297.00"')
  expect([...sale.matchAll(/<accountNo>(\d+)<\/accountNo>/g)].map((m) => m[1])).toEqual(['8400', '8300'])
  expect(sale).toContain('Partner 10001 &amp; Co.')
  expect(Object.keys(files).some((n) => text(files[n]) === 'Brief.pdf')).toBe(true)
  void letter
  await expect(w.call('exchange.runDocuments', { clientId: c.id, ...span })).rejects.toThrow('keine neuen Belege')
})

test('Umzug: postings first, files after them find their entry by the GUID', async () => {
  const doc = file('RE-1.pdf', 'invoice_out', '2026-03-10')
  post(w.db, c.id, [{ date: '2026-03-10', amount: 119_000, side: 'S', account: '10001', contra: '8400', doc1: 'RE-1', documentId: doc }])
  const books = await w.call('exchange.runExport', { clientId: c.id, fiscalYearId: year, ...span, content: ['bookings', 'partners'] })
  const papers = await w.call('exchange.runDocuments', { clientId: c.id, ...span })
  const target = testClient(w.db)
  const up = await send(w, target.id, [{ name: 'buchungen.zip', bytes: zipFiles(await download(w, `exchange/${c.id}/export/${books.id}`)) }, { name: 'belege.zip', bytes: zipFiles(await download(w, `exchange/${c.id}/export/${papers.id}`)) }])
  const list = await w.call('exchange.importPackage', { clientId: target.id, package: up.package })
  expect(list.map((f: any) => f.kind)).toEqual(['partners', 'bookings', 'balances', 'documents'])
  for (const f of list) await take(w, target.id, f.id)
  expect(w.db.one('SELECT d.name, d.status FROM entries e JOIN documents d ON d.id = e.documentId WHERE e.clientId = ?', [target.id])).toEqual({ name: expect.stringMatching(/RE-1.*\.pdf$/), status: 'booked' })

  // The trial balance that came along was kept for the comparison.
  const targetYear = w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [target.id])!
  expect(await w.call('exchange.compare', { clientId: target.id, yearId: targetYear })).toMatchObject({ control: { asOf: '2026-12-31' }, differences: [], same: 3 })
  post(w.db, target.id, [{ date: '2026-04-01', amount: 1_000, side: 'S', account: '1000', contra: '1200' }])
  expect((await w.call('exchange.compare', { clientId: target.id, yearId: targetYear })).differences).toEqual([{ account: '1000', name: expect.any(String), theirs: 0, ours: 1_000, difference: 1_000 }, { account: '1200', name: expect.any(String), theirs: 0, ours: -1_000, difference: -1_000 }])

  await w.call('exchange.undoPackage', { clientId: target.id, package: up.package })
  expect(await trial(w, target.id, targetYear)).toEqual({ 1000: 1_000, 1200: -1_000 })
})

test('a small upload cannot fill the memory: one limit for everything in it', async () => {
  const mb = 1024 * 1024
  const line = 'Datum;Betrag;Konto;Gegenkonto\r\n'
  const table = (size: number) => new TextEncoder().encode(line + '\0'.repeat(size))
  const inner = zipFiles({ 'a.csv': table(70 * mb) })
  const nested = zipFiles({ '1.zip': inner, '2.zip': inner, '3.zip': inner, '4.zip': inner })
  expect(nested.length).toBeLessThan(2 * mb)
  await expect(send(w, c.id, [{ name: 'alles.zip', bytes: nested }])).rejects.toThrow('größer als 250 MB')
  await expect(send(w, c.id, [{ name: 'eine.zip', bytes: zipFiles({ 'gross.csv': table(90 * mb) }) }])).rejects.toThrow('„gross.csv“ ist entpackt größer als 80 MB')
  expect(w.db.value('SELECT COUNT(*) FROM exchangeImports')).toBe(0)

  // An archive inside an archive is opened; a table of nothing but separators is refused in words.
  const good = zipFiles({ 'innen.zip': zipFiles({ 'buchungen.csv': new TextEncoder().encode(`${line}10.03.2026;119,00;1000;8400\r\n`) }), 'leer.csv': new TextEncoder().encode(line + ';'.repeat(11 * mb)) })
  const { package: pack } = await send(w, c.id, [{ name: 'gut.zip', bytes: good }])
  expect((await w.call('exchange.importPackage', { clientId: c.id, package: pack })).map((f: any) => [f.name, f.kind, f.info.why ?? null])).toEqual([['buchungen.csv', 'csvBookings', null], ['leer.csv', 'unknown', expect.stringContaining('10 Millionen Zellen')]])
}, 60_000)
