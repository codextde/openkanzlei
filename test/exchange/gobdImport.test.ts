import { beforeEach, expect, test } from 'bun:test'
import { zipSync } from 'fflate'
import type { Client } from '../../src/server/module.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { commitBatch, post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { download, send, take, trial } from './help.ts'

let w: World
const yearOf = (c: Client) => w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ? ORDER BY start LIMIT 1', [c.id])!
const bytes = (t: string) => new TextEncoder().encode(t)
beforeEach(async () => {
  w = await world()
})
const kinds = async (c: Client, pack: string) => Object.fromEntries((await w.call('exchange.importPackage', { clientId: c.id, package: pack })).map((f: any) => [`${f.name}:${f.kind}`, f]))
const codes = (c: Client) => w.db.all('SELECT account, vatCode, SUM(debit - credit) AS b, SUM(vatBase) AS base FROM postings WHERE clientId = ? AND vatCode IS NOT NULL GROUP BY account, vatCode ORDER BY account, vatCode', [c.id])

test('the GoBD package of one client taken into another one gives the same books, partners and documents', async () => {
  const a = testClient(w.db)
  savePartner(w.db, a, { kind: 'customer', name: 'Kundin "Blau"', account: '10001', street: 'Weg 1', zip: '74523', city: 'Hall', iban: 'DE02120300000000202051', termDays: 14 })
  const documentId = saveDocument(w.db, { clientId: a.id, name: 'Rechnung 1.pdf', mime: 'application/pdf', bytes: bytes('%PDF-1'), kind: 'invoice_out', date: '2026-03-10', number: 'RE-1', title: 'Tisch' })
  const [id] = post(w.db, a.id, [
    { date: '2026-03-10', amount: 119_000, side: 'S', account: '10001', contra: '8400', doc1: 'RE-1', text: 'Tisch', documentId, dueDate: '2026-04-09' },
    { date: '2026-01-01', amount: 20_000, side: 'S', account: '1000', contra: '9000', phase: 'open' },
    { date: '2026-03-12', amount: 1_190, side: 'H', account: '1000', contra: '4930', taxKey: '9', doc1: 'K-1', text: 'Papier' },
    { date: '2026-03-13', amount: 5_950, side: 'S', account: '10001', contra: '8400', doc1: 'RE-2', reversal: true },
    { date: '2026-03-31', amount: 4_000, side: 'S', account: '4830', contra: '0410', phase: 'close', book: 'tax' },
  ])
  commitBatch(w.db, a.id, w.db.value<number>('SELECT batchId FROM entries WHERE id = ?', [id!])!)
  const made = await w.call('exchange.runAudit', { clientId: a.id, fiscalYearId: yearOf(a), from: '2026-01-01', to: '2026-12-31', areas: ['books', 'partners', 'items', 'cash', 'documents'], files: true })
  const files = await download(w, `exchange/${a.id}/export/${made.id}`)

  const b = testClient(w.db)
  const { package: pack } = await send(w, b.id, [{ name: 'GoBD.zip', bytes: zipSync(files) }])
  const list = await kinds(b, pack)
  expect(Object.keys(list)).toEqual(['konten.csv:csvAccounts', 'personen.csv:csvPartners', 'buchungen.csv:csvBookings', 'konten.csv:balances', 'GoBD.zip:documents', 'buchungszeilen.csv:unknown', 'kassenbuch.csv:unknown', 'offene_posten.csv:unknown', 'steuerarten.csv:unknown'])
  expect(list['buchungszeilen.csv:unknown'].info.why).toContain('schon in „Buchungen“')
  for (const f of Object.values(list)) if (f.kind !== 'unknown') await take(w, b.id, f.id)

  expect(await trial(w, b.id, yearOf(b))).toEqual(await trial(w, a.id, yearOf(a)))
  expect(codes(b)).toEqual(codes(a))
  const shape = (c: Client) => w.db.all('SELECT date, amount, side, account, contra, doc1, text, reversal, phase, book, dueDate, documentId IS NOT NULL AS filed FROM entries WHERE clientId = ? ORDER BY date, amount', [c.id])
  expect(shape(b)).toEqual(shape(a))
  expect(w.db.one('SELECT name, street, city, iban, termDays FROM partners WHERE clientId = ?', [b.id])).toEqual({ name: 'Kundin "Blau"', street: 'Weg 1', city: 'Hall', iban: 'DE02120300000000202051', termDays: 14 })
  expect(w.db.one('SELECT name, kind, number, date, status FROM documents WHERE clientId = ?', [b.id])).toEqual({ name: '1_Rechnung_1.pdf', kind: 'invoice_out', number: 'RE-1', date: '2026-03-10', status: 'booked' })
  expect(w.db.value("SELECT COUNT(*) FROM exchangeControls WHERE clientId = ?", [b.id])).toBe(1)
})

const column = (name: string, type: string, key = false) => `<${key ? 'VariablePrimaryKey' : 'VariableColumn'}><Name>${name}</Name>${type === 'date' ? '<Date><Format>YYYYMMDD</Format></Date>' : type === 'number' ? '<Numeric><Accuracy>2</Accuracy></Numeric>' : '<AlphaNumeric/>'}</${key ? 'VariablePrimaryKey' : 'VariableColumn'}>`
const table = (url: string, name: string, columns: string) => `<Table><URL>${url}</URL><Name>${name}</Name><Validity><Range><From>01.01.2026</From><To>31.12.2026</To></Range></Validity><DecimalSymbol>.</DecimalSymbol><DigitGroupingSymbol>,</DigitGroupingSymbol><VariableLength><ColumnDelimiter>|</ColumnDelimiter>${columns}</VariableLength></Table>`
const index = (...tables: string[]) => `<?xml version="1.0" encoding="UTF-8"?><DataSet><Version>1.0</Version><DataSupplier><Name>Altprogramm</Name><Location>Ulm</Location><Comment/></DataSupplier><Media><Name>1</Name>${tables.join('')}</Media></DataSet>`
/** Six-digit accounts, one row per account, no headings, tax on its own row. */
const foreign = () => zipSync({
  'daten/index.xml': bytes(index(
    table('konto.txt', 'Sachkonten', column('Kontonummer', 'text', true) + column('Bezeichnung', 'text') + column('Anfangssaldo', 'number') + column('Endsaldo', 'number')),
    table('buch.txt', 'Kontobuchungen', column('Satz', 'number', true) + column('Belegdatum', 'date') + column('Buchungsnummer', 'number') + column('Beleg', 'text') + column('Konto', 'text') + column('Soll', 'number') + column('Haben', 'number') + column('Buchungstext', 'text')),
  )),
  'daten/konto.txt': bytes('120000|Hausbank|1000.00|1949.45\r\n080000|Kapital|-1000.00|-1000.00\r\n840000|Erlöse 19%|0.00|-1000.00\r\n177600|USt|0.00|-190.00\r\n1000100|Kundin Rot|0.00|0.00\r\n493000|Büro|0.00|100.00\r\n157600|VSt|0.00|19.00\r\n480000|Reparatur|0.00|121.55\r\n'),
  'daten/buch.txt': bytes([
    '1|20260401|1|RE-1|1000100|1190.00|0.00|Tisch', '2|20260401|1|RE-1|840000|0.00|1000.00|Tisch', '3|20260401|1|RE-1|177600|0.00|190.00|Tisch',
    '4|20260410|2|RE-1|120000|1190.00|0.00|Zahlung', '5|20260410|2|RE-1|1000100|0.00|1190.00|Zahlung',
    '6|20260411|3|ER-9|493000|100.00|0.00|Papier', '7|20260411|3|ER-9|480000|121.55|0.00|Leiter', '8|20260411|3|ER-9|157600|19.00|0.00|Papier', '9|20260411|3|ER-9|120000|0.00|240.55|Papier und Leiter',
  ].join('\r\n')),
})

test('a foreign set with one row per account becomes bookings with their tax, in our account length', async () => {
  const c = testClient(w.db)
  const { package: pack } = await send(w, c.id, [{ name: 'betriebspruefung.zip', bytes: foreign() }])
  const list = await kinds(c, pack)
  expect(Object.keys(list)).toEqual(['konto.txt:csvAccounts', 'buch.txt:csvBookings', 'konto.txt:balances'])
  const book = list['buch.txt:csvBookings']
  const check = (await w.call('exchange.importCheck', { clientId: c.id, id: book.id })).bookings
  expect(check).toMatchObject({ layout: 'lines', problems: [], rows: 9 })
  await take(w, c.id, book.id)
  expect(await trial(w, c.id, yearOf(c))).toEqual({ 1200: 94_945, 1576: 1_900, 1776: -19_000, 4800: 12_155, 4930: 10_000, 8400: -100_000 })
  expect(codes(c)).toEqual([
    { account: '1576', vatCode: 'VST19', b: 1_900, base: 0 }, { account: '1776', vatCode: 'UST19', b: -19_000, base: 0 },
    { account: '4930', vatCode: 'VST19', b: 10_000, base: expect.anything() }, { account: '8400', vatCode: 'UST19', b: -100_000, base: 100_000 },
  ])
  // The balances at the start come from the list of accounts.
  await take(w, c.id, list['konto.txt:balances'].id, { purpose: 'opening', date: '2026-01-01' })
  expect(await trial(w, c.id, yearOf(c))).toMatchObject({ '0800': -100_000, 1200: 194_945 })
})

test('an archive medium: the list names the files, whatever they are', async () => {
  const c = testClient(w.db)
  const zip = zipSync({
    'Archiv/index.csv': bytes('Datei;Bezeichnung;Dokumentdatum;Nummer;Geschäftspartner;Betrag\n2025\\0001.pdf;Mietvertrag Halle;01.02.2025;V-7;Immo Süd GmbH;\n2025\\0002.docx;Protokoll Gesellschafter;15.03.2025;;;\n2025\\0003.pdf;Rechnung Strom;02.04.2025;4711;Stadtwerke;1.190,00\n2025\\fehlt.pdf;Fehlt;02.04.2025;;;\n'),
    'Archiv/2025/0001.pdf': bytes('%PDF-a'), 'Archiv/2025/0002.docx': bytes('PK-doc'), 'Archiv/2025/0003.pdf': bytes('%PDF-c'), 'Archiv/2025/nicht-genannt.pdf': bytes('%PDF-d'),
  })
  const { package: pack } = await send(w, c.id, [{ name: 'archiv.zip', bytes: zip }])
  const list = await kinds(c, pack)
  expect(Object.keys(list)).toEqual(['archiv.zip:documents'])
  const id = list['archiv.zip:documents'].id
  const check = (await w.call('exchange.importCheck', { clientId: c.id, id })).master
  expect(check.counts).toMatchObject({ new: 4 })
  expect(check.notes.join(' ')).toContain('1 Datei')
  const done = await take(w, c.id, id)
  expect(done.result).toMatchObject({ saved: 4 })
  expect(w.db.all('SELECT name, title, number, date, partnerName, amount FROM documents WHERE clientId = ? ORDER BY name', [c.id])).toEqual([
    { name: '0001.pdf', title: 'Mietvertrag Halle', number: 'V-7', date: '2025-02-01', partnerName: 'Immo Süd GmbH', amount: null },
    { name: '0002.docx', title: 'Protokoll Gesellschafter', number: null, date: '2025-03-15', partnerName: null, amount: null },
    { name: '0003.pdf', title: 'Rechnung Strom', number: '4711', date: '2025-04-02', partnerName: 'Stadtwerke', amount: 119_000 },
    { name: 'nicht-genannt.pdf', title: null, number: null, date: null, partnerName: null, amount: null },
  ])
})

test('customers and suppliers from any table; the kind of a table can be changed by hand', async () => {
  const c = testClient(w.db)
  const { ids } = await send(w, c.id, [{ name: 'kunden.csv', bytes: 'Kundennummer;Firma;Straße;PLZ;Ort;Land;USt-IdNr.\n10010;Holz AG;Ring 3;89073;Ulm;Deutschland;DE123456788\n70001;Bois SARL;Rue 1;67000;Straßburg;FR;\n' }])
  const file = async () => (await w.call('exchange.importCheck', { clientId: c.id, id: ids[0] }))
  expect((await file()).file.kind).toBe('csvPartners')
  await w.call('exchange.saveImport', { clientId: c.id, id: ids[0], kind: 'csvAccounts', options: { mapping: null } })
  expect((await file()).file.kind).toBe('csvAccounts')
  await w.call('exchange.saveImport', { clientId: c.id, id: ids[0], kind: 'csvPartners', options: {} })
  await take(w, c.id, ids[0]!)
  expect(w.db.all('SELECT account, kind, name, city, country FROM partners WHERE clientId = ? ORDER BY account', [c.id])).toEqual([{ account: '10010', kind: 'customer', name: 'Holz AG', city: 'Ulm', country: 'DE' }, { account: '70001', kind: 'supplier', name: 'Bois SARL', city: 'Straßburg', country: 'FR' }])
})

test('an index that names a missing table or a broken one is told, not swallowed', async () => {
  const c = testClient(w.db)
  const { package: pack } = await send(w, c.id, [{ name: 'x.zip', bytes: zipSync({ 'index.xml': bytes(index(table('da.txt', 'Da', column('Datum', 'date') + column('Betrag', 'number') + column('Konto', 'text') + column('Gegenkonto', 'text')), table('weg.txt', 'Weg', column('A', 'text')))), 'da.txt': bytes('20260401|1.00|1200|1000') }) }])
  const list = await kinds(c, pack)
  expect(list['weg.txt:unknown'].info.why).toContain('fehlt im Archiv')
  expect(list['da.txt:csvBookings'].info.columns).toEqual(['Datum', 'Betrag', 'Konto', 'Gegenkonto'])
})
