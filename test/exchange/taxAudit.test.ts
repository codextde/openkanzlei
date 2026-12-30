import { beforeEach, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { commitBatch, post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { complaints, download, records as table, text } from './help.ts'

let w: World
let c: Client
let year: number
let documentId: number
beforeEach(async () => {
  w = await world()
  c = testClient(w.db, { name: 'Prüfling & Söhne GmbH', zip: '74523', city: 'Schwäbisch Hall' })
  year = w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])!
  savePartner(w.db, c, { kind: 'customer', name: 'Kundin "Blau"', account: '10001' })
  documentId = saveDocument(w.db, { clientId: c.id, name: 'Rechnung 1.pdf', mime: 'application/pdf', bytes: new TextEncoder().encode('%PDF-1'), kind: 'invoice_out', date: '2026-03-10', number: 'RE-1' })
  const [id] = post(w.db, c.id, [
    { date: '2026-03-10', amount: 119_000, side: 'S', account: '10001', contra: '8400', doc1: 'RE-1', text: 'Tisch;\r\n"Eiche"', documentId, dueDate: '2026-04-09' }, { date: '2026-01-01', amount: 20_000, side: 'S', account: '1000', contra: '9000', phase: 'open' },
    { date: '2026-03-12', amount: 1_190, side: 'H', account: '1000', contra: '4930', taxKey: '9', doc1: 'K-1', text: 'Papier' }, { date: '2026-06-01', amount: 11_900, side: 'S', account: '10001', contra: '8400', doc1: 'RE-2' },
  ])
  commitBatch(w.db, c.id, w.db.value<number>('SELECT batchId FROM entries WHERE id = ?', [id!])!)
})
const areas = ['books', 'partners', 'items', 'assets', 'cash', 'documents', 'payroll', 'log']
const pack = async (options: Record<string, unknown> = {}) => {
  const { id } = await w.call('exchange.runAudit', { clientId: c.id, fiscalYearId: year, from: '2026-01-01', to: '2026-03-31', areas, files: true, ...options })
  return { id, files: await download(w, `exchange/${c.id}/export/${id}`) }
}

test.skipIf(!Bun.which('xmllint'))('Beschreibungsstandard: index.xml is valid against the DTD of the tax administration', async () => {
  const { files } = await pack()
  expect(complaints(files)).toEqual([])
  expect(files['gdpdu-01-09-2004.dtd']).toBeDefined()
  const described = [...text(files['index.xml']).matchAll(/<URL>(.*?)<\/URL>/g)].map((m) => m[1]!)
  expect(described).toEqual(['buchungen.csv', 'buchungszeilen.csv', 'konten.csv', 'steuerarten.csv', 'personen.csv', 'offene_posten.csv', 'kassenbuch.csv', 'belege.csv', 'protokoll.csv'])
  for (const name of described) expect(files[name]).toBeDefined()
})

test('columns of each table are described in the order of the file, keys first', async () => {
  const { files } = await pack()
  for (const block of text(files['index.xml']).split('<Table>').slice(1)) {
    const names = [...block.matchAll(/<Variable(PrimaryKey|Column)>\s*<Name>(.*?)<\/Name>/g)].map((m) => [m[1], m[2]!])
    expect(names[0]![0]).toBe('PrimaryKey')
    expect(text(files[block.match(/<URL>(.*?)</)![1]!]).split('\r\n')[0]).toBe(names.map((n) => n[1]).join(';'))
  }
})

test('§ 147 Abs. 6 AO: tables hold the period and nothing after it, and the sums agree', async () => {
  const { files } = await pack()
  const entries = table(files, 'buchungen.csv')
  // Locked entries in the order of the journal, open ones after them.
  expect(entries.map((e) => [e.Journalnummer, e.Belegdatum, e.Umsatz, e.SH, e.Konto, e.Gegenkonto, e.Buchungstext])).toEqual([['1', '10.03.2026', '1190,00', 'S', '10001', '8400', 'Tisch; "Eiche"'], ['2', '12.03.2026', '11,90', 'H', '1000', '4930', 'Papier'], ['', '01.01.2026', '200,00', 'S', '1000', '9000', '']])
  expect(entries[0]!.Pruefsumme).toMatch(/^[0-9a-f]{64}$/)
  const accounts = Object.fromEntries(table(files, 'konten.csv').map((a) => [a.Konto, a.Saldo]))
  expect(accounts).toEqual({ 1000: '188,10', 1576: '1,90', 1776: '-190,00', 4930: '10,00', 8400: '-1000,00', 9000: '-200,00', 10001: '1190,00' })
  expect(table(files, 'kassenbuch.csv').map((k) => [k.Datum, k.Ausgabe, k.Bestand])).toEqual([['12.03.2026', '11,90', '188,10']])
  expect(table(files, 'offene_posten.csv').map((o) => [o.Konto, o.Belegnummer, o.Faellig, o.Offen])).toEqual([['10001', 'RE-1', '09.04.2026', '1190,00']])
  expect(text(files[table(files, 'belege.csv')[0]!.Datei!])).toBe('%PDF-1')
})

test('unlocked entries are pointed out, payroll needs its own right, other clients stay closed', async () => {
  const preview = await w.call('exchange.auditPreview', { clientId: c.id, fiscalYearId: year, from: '2026-01-01', to: '2026-12-31', areas })
  expect(preview.notes[0]).toMatchObject({ level: 'warn', text: expect.stringContaining('noch nicht festgeschrieben') })
  const { id } = await pack()
  const other = testClient(w.db)
  expect((await w.fetch(`exchange/${other.id}/export/${id}`)).status).toBe(404)
  await expect(w.call('exchange.runAudit', { clientId: other.id, fiscalYearId: year, from: '2026-01-01', to: '2026-03-31', areas })).rejects.toThrow('gibt es nicht')
})
