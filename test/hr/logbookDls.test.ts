/** DLS-Fahrtenbuch 2027.1 of the Bundeszentralamt für Steuern: groups, fields and values of one year. */
import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { unzipSync } from 'fflate'
import { logbookTables, noPapers, readPapers } from '../../src/core/hr/logbookDls.ts'
import { addDrive, saveVehicle } from '../../src/server/modules/hr/drives.ts'
import { createEmployee } from '../../src/server/modules/payroll/service.ts'
import { columns } from '../../src/server/modules/system/importRules.ts'
import { testClient, world } from '../helpers.ts'

afterEach(() => void setSystemTime())

test('groups and fields in the order of the description', () => {
  const tables = logbookTables(2027, { taxNumber: null, name: 'Test', street: null, zip: null, city: null }, [], '1')
  expect(tables.map((t) => [t.name, t.columns.length])).toEqual([['FB_Programminfo', 10], ['FB_Firmenstammdaten', 7], ['FB_Fahrerstammdaten', 20], ['FB_Fahrzeugstammdaten', 18], ['FB_Bewegungsdaten', 36], ['FB_Fahrzeugkosten', 14], ['FB_Tankdaten', 13]])
})

test('nothing that a table program would run as a formula gets into the book', async () => {
  const w = await world()
  const c = testClient(w.db)
  const car = { plate: 'SHA-F 1', name: 'Kombi', employeeId: null, startKm: 1_000, startDate: '2026-01-01', archived: false }
  const vehicleId = saveVehicle(w.db, c.id, car)
  const drive = { day: '2026-01-05', startKm: 1_000, endKm: 1_060, kind: 'business' as const, origin: 'Büro', destination: 'Ulm', purpose: 'Angebot', partner: 'Muster GmbH', detour: null }
  for (const text of ['=HYPERLINK("http://example.org/?"&A1;"Muster")', '+49 731 1', '-1', '@SUM(A1)', '＝1+1', ' =1']) {
    expect(() => addDrive(w.db, c.id, vehicleId, { ...drive, partner: text }, { user: null })).toThrow('nicht mit =, +, - oder @ beginnen')
    expect(() => saveVehicle(w.db, c.id, { ...car, name: text }, vehicleId)).toThrow('nicht mit =, +, - oder @ beginnen')
  }
  expect(() => saveVehicle(w.db, c.id, { ...car, papers: { ...noPapers, holder: '=1' } }, vehicleId)).toThrow('nicht mit =, +, - oder @ beginnen')
  addDrive(w.db, c.id, vehicleId, { ...drive, purpose: 'Messe - Aufbau' }, { user: null })
})

test('papers that cannot be read do not hide the cars', async () => {
  expect(readPapers('kein JSON')).toBeNull()
  expect(readPapers('[1]')).toBeNull()
  expect(readPapers(JSON.stringify({ vin: 'WVWZZZ1KZ6W000001', firstDate: '2026-13-40', bought: '9', range: 'weit', co2: 120, other: 1 }))).toEqual({ ...noPapers, vin: 'WVWZZZ1KZ6W000001', co2: 120 })
  const w = await world()
  const c = testClient(w.db)
  const id = saveVehicle(w.db, c.id, { plate: 'SHA-F 2', name: null, employeeId: null, startKm: 0, startDate: '2026-01-01', archived: false })
  w.db.update('hrVehicles', id, { papers: '{kaputt' })
  expect((await w.call('hr.vehicles', { clientId: c.id })).map((v: { papers: unknown }) => v.papers)).toEqual([null])
  // Read from another installation, only what has the right shape comes along.
  const rule = columns['hrVehicles.papers'] as (v: unknown, a: never) => unknown
  expect([rule('{kaputt', null as never), rule(null, null as never), JSON.parse(String(rule('{"co2":95,"vin":7}', null as never)))]).toEqual([null, null, { ...noPapers, co2: 95 }])
})

test('a year with a corrected drive as files', async () => {
  const w = await world()
  setSystemTime(new Date('2027-01-31T10:00:00Z'))
  const c = testClient(w.db, { state: 'BW', fiscalYearStart: '2027-01-01' })
  const employeeId = createEmployee(w.db, c.id, { firstName: 'Kim', lastName: 'Muster', birthDate: '1988-04-02', start: '2024-01-01', salary: 4_000_00, taxClass: 1, insurer: '67450665', sex: 'x', street: 'Weg 1', zip: '74523', city: 'Schwäbisch Hall' }, { number: 7 })
  const vehicleId = saveVehicle(w.db, c.id, { plate: 'SHA-KM 1', name: 'Kombi', employeeId, startKm: 1_000, startDate: '2027-01-01', archived: false, papers: { ...noPapers, vin: 'WVWZZZ1KZ6W000001', listPrice: 41_500_00, bought: '2' } })
  const user = { id: 1, name: 'Test' } as never
  const wrong = addDrive(w.db, c.id, vehicleId, { day: '2027-01-04', startKm: 1_000, endKm: 1_060, kind: 'business', origin: 'Büro', destination: 'Ulm', purpose: 'Angebot', partner: 'Muster GmbH', detour: null }, { user, corrects: null, reason: null, cancelled: false })
  addDrive(w.db, c.id, vehicleId, { day: '2027-01-04', startKm: 1_000, endKm: 1_050, kind: 'business', origin: 'Büro', destination: 'Ulm', purpose: 'Angebot', partner: 'Muster GmbH', detour: 'Umleitung' }, { user, corrects: wrong, reason: 'Zahlendreher', cancelled: false })
  setSystemTime()
  const got = await w.fetch(`hr/logbook-dls/${c.id}?year=2027`)
  expect(got.status).toBe(200)
  const files = unzipSync(new Uint8Array(await got.arrayBuffer()))
  const read = (name: string) => {
    const [head, ...rows] = new TextDecoder().decode(files[name]!).trim().split('\r\n').map((l) => l.split(';'))
    return rows.map((r) => Object.fromEntries(head!.map((h, i) => [h, r[i]])))
  }
  expect(Object.keys(files).sort()).toEqual(['fb_bewegungsdaten.csv', 'fb_fahrerstammdaten.csv', 'fb_fahrzeugkosten.csv', 'fb_fahrzeugstammdaten.csv', 'fb_firmenstammdaten.csv', 'fb_programminfo.csv', 'fb_tankdaten.csv', 'gdpdu-01-09-2004.dtd', 'index.xml'])
  expect(read('fb_fahrzeugstammdaten.csv')).toMatchObject([{ FB_Fahrer_ID: '"7"', FB_FIN: '"WVWZZZ1KZ6W000001"', FB_Fzg_KZ: '"SHA-KM 1"', FB_Ansch_Art: '2', FB_BLP: '41500,00' }])
  const drives = read('fb_bewegungsdaten.csv')
  expect(drives).toHaveLength(1)
  expect(drives[0]).toMatchObject({ FB_Start_Dat: '04.01.2027', FB_Art_Fahrt: '1', FB_Start_km: '1000,000', FB_Ziel_km: '1050,000', FB_Fahrt_km: '50,000', FB_GeschP: '"Muster GmbH"', FB_Bermerkung: '"Umleitung"' })
  expect(drives[0]!.FB_Aend_Dat).toMatch(/^\d\d\.\d\d\.\d{4}$/)
  expect(new TextDecoder().decode(files['index.xml']!)).toContain('<Name>FB_Bewegungsdaten</Name>')
  expect((await w.fetch(`hr/logbook-dls/${c.id}?year=2026`)).status).toBe(400)
})
