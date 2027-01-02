import { beforeAll, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { today, year as yearOf } from '../../src/core/dates.ts'
import { sellerHead } from '../../src/core/tax/reliefs/platform.ts'
import type { Client } from '../../src/server/module.ts'
import { saveShareholder } from '../../src/server/modules/closing/shareholders.ts'
import { reliefSchema } from '../../src/server/modules/reliefs/schema.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let firm: Client
let other: Client
const c = () => ({ clientId: firm.id })
beforeAll(async () => {
  w = await world()
  firm = testClient(w.db, { name: 'Marktplatz Nord GmbH', legalForm: 'gmbh', fiscalYearStart: '2025-01-01', state: 'SH', city: 'Kiel', zip: '24103', street: 'Kai 1', taxNumber: '21/815/08150' })
  other = testClient(w.db, { name: 'Andere GmbH', fiscalYearStart: '2025-01-01' })
})

const list = (...lines: Record<string, string>[]) => [sellerHead, ...lines.map((l) => sellerHead.map((h) => l[h] ?? ''))].map((r) => r.join(';')).join('\r\n')
const mia = { Anbieternummer: '77', Art: 'Person', Vorname: 'Mia', Name: 'Beispiel', Geburtsdatum: '04.05.1990', 'Steuer-ID oder Steuernummer': '86095742719', Ort: 'Kiel', Tätigkeit: 'Waren', 'Vergütung 1. Quartal': '2.100,00', 'Geschäfte 1. Quartal': '4' }
const small = { ...mia, Anbieternummer: '78', Vorname: 'Tom', 'Vergütung 1. Quartal': '80,00' }
const read = (text: string, year = '2025', id = firm.id) => {
  const body = new FormData()
  body.set('file', new File([text], 'anbieter.csv'))
  body.set('year', year)
  return w.fetch(`reliefs/${id}/platform-sellers`, { method: 'POST', body })
}
const report = (year = 2025) => w.call('reliefs.dutyReport', { ...c(), kind: 'platform', year, id: null })

test('PStTG: Liste einlesen, Datei erstellen, Ergänzung und Berichtigung nacheinander', async () => {
  expect(await (await read(list(mia, small))).json()).toEqual({ count: 2 })
  const first = await report()
  expect(first).toMatchObject({ next: 'first', data: { operator: { name: 'Marktplatz Nord GmbH', taxNumber: '2121081508150' } } })
  await expect(w.call('reliefs.makeDutyFile', { ...c(), kind: 'platform', id: first.id })).rejects.toThrow('Name der Plattform')
  await w.call('reliefs.saveDutyReport', { ...c(), kind: 'platform', year: 2025, id: first.id, version: first.version, data: { ...first.data, operator: { ...first.data.operator, names: ['nord.example'] } } })
  const { id } = await w.call('reliefs.makeDutyFile', { ...c(), kind: 'platform', id: first.id })
  const xml = await (await w.fetch(`reliefs/${firm.id}/duty-files/${id}`)).text()
  // Tom hat weniger als 30 Verkäufe und unter 2.000 €
  expect(xml.match(/<dpi:ReportableSeller>/g)).toHaveLength(1)
  expect((await report()).next).toBeNull()
  await read(list({ ...mia, Ort: 'Plön' }, { ...small, 'Geschäfte 1. Quartal': '30' }))
  expect(await report()).toMatchObject({ next: 'correction', data: { operator: { names: ['nord.example'] } } })
  await w.call('reliefs.makeDutyFile', { ...c(), kind: 'platform', id: first.id })
  expect((await report()).next).toBe('more')
  await w.call('reliefs.makeDutyFile', { ...c(), kind: 'platform', id: first.id })
  expect((await report()).files.map((f: { name: string }) => f.name)).toEqual(['Plattformen 2025 3 Ergänzung.xml', 'Plattformen 2025 2 Berichtigung.xml', 'Plattformen 2025 1.xml'])
  const sheet = await w.fetch(`reliefs/${firm.id}/duty-sheets/platform/2025/sheet.pdf`)
  expect(sheet.headers.get('content-type')).toContain('pdf')
})
test('PStTG: vor Ablauf des Jahres gibt es keine Datei, eine falsche Liste ändert nichts', async () => {
  const year = yearOf(today()) + 1
  await read(list(mia), String(year))
  const r = await report(year)
  await w.call('reliefs.saveDutyReport', { ...c(), kind: 'platform', year, id: r.id, version: r.version, data: { ...r.data, operator: { ...r.data.operator, names: ['nord.example'] } } })
  await expect(w.call('reliefs.makeDutyFile', { ...c(), kind: 'platform', id: r.id })).rejects.toThrow('erst ab dem')
  expect((await read('Name;Ort\r\na;b')).status).toBe(400)
  expect((await report()).data.sellers).toHaveLength(2)
})
test('§ 1 Abs. 1 Nr. 2 PStTG: Drittstaaten erst ab 2027, das nächste Jahr übernimmt sie, frühere Meldungen bleiben lesbar', async () => {
  const save = async (year: number, agreement: object) => { const r = await report(year); return w.call('reliefs.saveDutyReport', { ...c(), kind: 'platform', year, id: r.id, version: r.version, data: { ...r.data, agreement } }) }
  const listed = { date: '2027-05-04', states: ['GB', 'CA'] }
  await expect(save(2026, listed)).rejects.toThrow('ab 2027')
  await expect(save(2098, { date: null, states: ['FR'] })).rejects.toThrow('gehört zur EU')
  await save(2098, listed)
  expect((await report(2099)).data).toMatchObject({ agreement: listed, sellers: [] })
  const old = await report(2025)
  const { agreement: _, ...before } = old.data
  w.db.update('dutyReports', old.id, { data: JSON.stringify(before) })
  expect((await report(2025)).data).toEqual({ ...before, agreement: { date: null, states: [] } })
})
test('Transparenzregister: Gesellschafter aus den Stammdaten, das Blatt nennt nur die Berechtigten', async () => {
  const base = { firstName: null, role: 'shareholder' as const, person: 'natural' as const, manager: false, numerator: 1, denominator: 1, nominal: null, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null }
  saveShareholder(w.db, firm, { ...base, firstName: 'Ada', name: 'Muster', numerator: 3, denominator: 5, manager: true, city: 'Kiel' })
  saveShareholder(w.db, firm, { ...base, name: 'Holding GmbH', person: 'corporation', numerator: 2, denominator: 5 })
  const r = await w.call('reliefs.dutyReport', { ...c(), kind: 'owners', year: 0, id: null })
  expect(r.data).toMatchObject({ persons: [{ first: 'Ada', name: 'Muster', capital: 60, manager: true, city: 'Kiel' }], holders: [{ name: 'Holding GmbH', capital: 40, by: '' }] })
  await w.call('reliefs.saveDutyReport', { ...c(), kind: 'owners', year: 0, id: null, version: 0, data: r.data })
  expect((await w.fetch(`reliefs/${firm.id}/duty-sheets/owners/2026/sheet.pdf`)).status).toBe(200)
})
test('§ 138 Abs. 2 AO: ohne Eintrag kein Blatt, ein anderer Mandant sieht nichts', async () => {
  expect((await w.fetch(`reliefs/${firm.id}/duty-sheets/foreign/2026/sheet.pdf`)).status).toBe(404)
  const item = { id: 'a', kind: 'business', event: 'start', date: '2026-02-01', name: 'Werkstatt Aarhus', legalForm: '', street: '', zip: '', city: 'Aarhus', country: 'DK', taxNumber: '', activity: 'Reparatur', share: 0, indirect: 0, before: 0, cost: 0, listed: false }
  await w.call('reliefs.saveDutyReport', { ...c(), kind: 'foreign', year: 2026, id: null, version: 0, data: { other: 0, items: [item] } })
  expect((await w.fetch(`reliefs/${firm.id}/duty-sheets/foreign/2026/sheet.pdf`)).status).toBe(200)
  expect((await w.call('reliefs.dutyReport', { clientId: other.id, kind: 'foreign', year: 2026, id: null })).data.items).toEqual([])
})

test('die neue Tabelle der Meldungen behält Berichte und Dateien', () => {
  const db = new Database(':memory:')
  db.run('PRAGMA foreign_keys = ON')
  db.run('CREATE TABLE clients (id INTEGER PRIMARY KEY)')
  db.run('CREATE TABLE entries (id INTEGER PRIMARY KEY)')
  db.run('INSERT INTO clients VALUES (1)')
  const last = reliefSchema.findIndex((s) => s.includes('dutyReportsNew'))
  for (const s of reliefSchema.slice(0, last)) db.exec(s)
  db.run("INSERT INTO dutyReports (id, clientId, year, kind, data, updatedAt) VALUES (7, 1, 2025, 'cbcr', '{}', 'x')")
  db.run("INSERT INTO dutyFiles (clientId, reportId, seq, name, content, createdAt) VALUES (1, 7, 1, 'a.xml', '<a/>', 'x')")
  db.exec(reliefSchema[last]!)
  expect(db.query('SELECT id, kind FROM dutyReports').all()).toEqual([{ id: 7, kind: 'cbcr' }])
  expect(db.query('SELECT name FROM dutyFiles').all()).toEqual([{ name: 'a.xml' }])
  expect(db.query("SELECT sql FROM sqlite_master WHERE name = 'dutyFiles'").get()).toMatchObject({ sql: expect.stringContaining('REFERENCES "dutyReports"') })
  db.run('DELETE FROM dutyReports')
  expect(db.query('SELECT COUNT(*) AS n FROM dutyFiles').get()).toEqual({ n: 0 })
})
