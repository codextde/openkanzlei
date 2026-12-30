import { beforeEach, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { templates } from '../../src/server/modules/booking/templates.ts'
import { testClient, type World, world } from '../helpers.ts'
import { download, send, take, text, withNumbers } from './help.ts'

let w: World
let c: Client
beforeEach(async () => {
  w = await world()
  w.db.run(`INSERT INTO settings (key, value) VALUES ('firm', '{"name":"Testkanzlei","consultantNumber":1001}') ON CONFLICT DO UPDATE SET value = excluded.value`)
  c = withNumbers(w, testClient(w.db))
})
const head = (category: number, name: string, length = 4) => `"EXTF";700;${category};"${name}";2;20261201090000000;;"OK";"Alt";"";1001;1;20260101;${length};;;"";"";;;;"";;"";;;"03";;;"";""`
const list = () => templates(w.db, c).map((t) => [t.name, t.entry])

test('posting texts: the columns are found by their headings, because no description of category 67 is public', async () => {
  const { ids } = await send(w, c.id, [{ name: 'EXTF_Buchungstextkonstanten.csv', bytes: `${head(67, 'Buchungstextkonstanten')}\r\nNummer;Buchungstext;SprachId\r\n1;"Miete Büro";"de-DE"\r\n12;"Telefon; Internet";"de-DE"\r\n13;"";"de-DE"\r\n` }])
  const check = await w.call('exchange.importCheck', { clientId: c.id, id: ids[0] })
  expect(check.file.kind).toBe('texts')
  expect(check.master.counts).toEqual({ new: 2, changed: 0, same: 0, skipped: 1 })
  await take(w, c.id, ids[0]!)
  expect(list()).toEqual([['1 Miete Büro', { text: 'Miete Büro' }], ['12 Telefon; Internet', { text: 'Telefon; Internet' }]])
  expect(templates(w.db, c).map((t) => t.code)).toEqual(['1', '12'])
  await w.call('exchange.undoImport', { clientId: c.id, id: ids[0] })
  expect(list()).toEqual([])
})

test('Textschlüssel bring their accounts, in the length of the client', async () => {
  const { ids } = await send(w, c.id, [{ name: 'ts.csv', bytes: `${head(44, 'Textschlüssel', 6)}\r\nTS-Nr.;Beschriftung;Ref.-TS;Konto Soll;Konto Haben;SprachId\r\n7;"Porto";7;491000;100000;"de-DE"\r\n8;"Nur Text";8;;;"de-DE"\r\n` }])
  await take(w, c.id, ids[0]!)
  expect(list()).toEqual([['7 Porto', { text: 'Porto', account: '4910', contra: '1000', side: 'S' }], ['8 Nur Text', { text: 'Nur Text' }]])
})

test('texts go out as a table with headings and come back the same', async () => {
  await w.call('booking.saveTemplate', { clientId: c.id, name: '5 Fracht', firmWide: false, entry: { text: 'Fracht; "Express"' } })
  await w.call('booking.saveTemplate', { clientId: c.id, name: 'Ohne Text', firmWide: false, entry: { contra: '4930' } })
  const year = w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])!
  const { id } = await w.call('exchange.runExport', { clientId: c.id, fiscalYearId: year, from: '2026-01-01', to: '2026-12-31', content: ['texts'] })
  const files = await download(w, `exchange/${c.id}/export/${id}`)
  expect(text(files['Buchungstexte.csv'])).toBe('Nummer;Buchungstext\r\n5;"Fracht; ""Express"""\r\n')
  const other = testClient(w.db)
  const { ids } = await send(w, other.id, [{ name: 'Buchungstexte.csv', bytes: files['Buchungstexte.csv']! }])
  await take(w, other.id, ids[0]!)
  expect(templates(w.db, other).map((t) => [t.name, t.entry])).toEqual([['5 Fracht; "Express"', { text: 'Fracht; "Express"' }]])
})
