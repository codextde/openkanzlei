/** § 95b SGB IV: rates and receiving offices come from the Stammdatendatei der Sozialversicherung (§ 98a SGB IV). The file here is made up, in the form of version 3.0. */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import { readMasterFile } from '../../src/core/payroll/masterFile.ts'
import { insurerName, insurerRates, receivingOffice, successorOf, useInsurers } from '../../src/core/payroll/params.ts'
import { pensionSupplement } from '../../src/core/payroll/pension.ts'
import { applyMasterFile, loadMasterFile, refreshMasterFile } from '../../src/server/modules/payroll/masterData.ts'
import { person as user } from '../admin/actors.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

const rate = (ab: string, satz: string) => `<Kibs letzte_aenderung="2026-01-01"><Beitragssatz>${satz}</Beitragssatz><Ag_Gueltig_Ab>${ab}</Ag_Gueltig_Ab><Zs_Gueltig_Ab>${ab}</Zs_Gueltig_Ab></Kibs>`
const levies = (ab: string, u1: string) => `<Ume gueltig_ab="${ab}"><Umlage id="U1_1"><Erstattungssatz>70.00</Erstattungssatz><Umlagesatz>${u1}</Umlagesatz></Umlage><Umlage id="U2_1"><Erstattungssatz>100.00</Erstattungssatz><Umlagesatz>0.44</Umlagesatz></Umlage></Ume>`
const insurer = (id: string, name: string, own = '', art = '14', attributes = '') =>
  `<Einzugsstelle bbnr="${id}" kassenart="${art}" ${attributes}><Adressdaten><Kurzbezeichnung>${name}</Kurzbezeichnung><DFUE gueltig_ab="1900-01-01"><Davbn bbnr="11111111" /></DFUE><DFUE gueltig_ab="2026-01-01"><Davbn bbnr="64672791" /></DFUE></Adressdaten><Abrechnungsdaten>${own}</Abrechnungsdaten></Einzugsstelle>`
const law = `<Beitragssaetze_Sv gueltig_ab="2026-01-01"><Kv_Allgemein>14.60</Kv_Allgemein><Kv_Dzban>2.90</Kv_Dzban><Pv_Basisbeitragssatz>3.70</Pv_Basisbeitragssatz><Pv_Zuschlag>0.60</Pv_Zuschlag><Rv_Allgemein>18.60</Rv_Allgemein><Alv>2.60</Alv><Insolvenzgeldumlage>0.15</Insolvenzgeldumlage></Beitragssaetze_Sv>
  <Rechengroessen gueltig_ab="2026-01-01"><Beitragsbemessungsgrenzen><Kv_Pv>5812.50</Kv_Pv><Rv_Alv>8450.00</Rv_Alv></Beitragsbemessungsgrenzen><Bezugsgroesse>3955.00</Bezugsgroesse><Mini_Midi_Jobs><Geringfuegigkeitsgrenze>603.00</Geringfuegigkeitsgrenze><Faktor_F>0.6619</Faktor_F></Mini_Midi_Jobs></Rechengroessen>`
/** AOK Baden-Württemberg with 3.49 instead of 2.99 % from July 2026, and an insurer that became part of it. */
const file = (created = '2026-12-30', aok = rate('2026-01-01', '2.99') + rate('2026-07-01', '3.49')) => `<?xml version="1.0" encoding="ISO-8859-1"?><Stammdatendatei versionsnummer="3.0.0" xmlns="urn:x"><Steuerungsdaten><Datum_Erstellung>${created}T10:00:00</Datum_Erstellung></Steuerungsdaten>${law}
  ${insurer('67450665', 'AOK BW', aok + levies('2026-01-01', '2.80'))}${insurer('99999901', 'Alte Kasse', rate('2026-01-01', '4.00'), '15', 'gueltig_bis="2026-06-30" nachfolge_bn="67450665"')}${insurer('99999902', 'Lange vorbei', '', '15', 'gueltig_bis="2010-06-30" nachfolge_bn="67450665"')}
  ${insurer('47069693', 'SVLFG', '', '20')}${Array.from({ length: 20 }, (_, i) => insurer(`880000${String(i).padStart(2, '0')}`, `Kasse ${i}`, rate('2026-01-01', '2.50'), '15')).join('')}</Stammdatendatei>`
const zip = (xml: string) => zipSync({ 'ESDD0-GES.XML': strToU8(xml, true) })

let w: World
beforeEach(async () => void (w = await world()))
afterEach(() => useInsurers())

test('rates by day, receiving office, values of the law beside those of the program', () => {
  const f = readMasterFile(file())
  expect(f).toMatchObject({ created: '2026-12-30', older: ['Beitragssatz der Pflegeversicherung 2026'] })
  expect(f.insurers.some((k) => k.betriebsnummer === '99999902')).toBe(false)
  useInsurers(f.insurers)
  expect(['2026-06-30', '2026-07-01', '2027-01-01'].map((day) => insurerRates('67450665', day)!.supplement)).toEqual([2.99, 3.49, 3.49])
  expect(insurerRates('67450665', '2026-07-01')).toMatchObject({ name: 'AOK Baden-Württemberg', u1: [{ satz: 2.8, erstattung: 70 }], u2: 0.44 })
  expect(receivingOffice('67450665')).toBe('64672791')
})
test('an insurer that was taken over: its own rates until then, those of the successor afterwards', () => {
  useInsurers(readMasterFile(file()).insurers)
  expect([insurerRates('99999901', '2026-06-01')!.supplement, insurerRates('99999901', '2026-07-01')!.supplement]).toEqual([4, 3.49])
  expect([successorOf('99999901', '2026-06-30'), successorOf('99999901', '2026-07-01')]).toEqual(['99999901', '67450665'])
})
test('agricultural funds: the average additional rate, from its first day on', () => {
  expect(insurerName('47069693')).toContain('SVLFG')
  // 2.5 % in 2025 and 2.9 % since 2026; other insurers follow two months later (§ 248 Satz 3 SGB V).
  expect([pensionSupplement('47069693', '2025-12'), pensionSupplement('47069693', '2026-01')]).toEqual([2.5, 2.9])
})
test('a new rate for a closed month is offered for a new calculation, and nothing else happens', async () => {
  const p = person(w.db)
  const { slip } = p.lock('2026-07')
  await loadMasterFile(w.db, zip(file()))
  expect(insurerRates('67450665', '2026-07-01')!.supplement).toBe(3.49)
  const month = await w.call('payroll.month', { clientId: p.client.id, month: '2026-08' })
  expect([month.updated, month.rows[0].corrections]).toEqual([true, []])
  // 4,000.00 × 0.5 %, half for each side.
  const extra = (s: typeof slip) => s.sv.lines.find((l) => l.branch === 'kvZusatz')!.arbeitnehmer
  expect(extra(slip)).toBe(59_80)
  expect((await w.call('payroll.recheck', { clientId: p.client.id, from: '2026-01' })).people[0].months).toMatchObject([{ month: '2026-07', social: 10_00 }])
})
test('the same or an older file, a foreign file, no connection', async () => {
  await loadMasterFile(w.db, zip(file('2026-12-30', rate('2025-01-01', '2.60') + rate('2026-01-01', '2.99'))))
  await expect(loadMasterFile(w.db, zip(file('2026-12-29')))).rejects.toThrow('älter')
  await expect(loadMasterFile(w.db, zip('<x/>'))).rejects.toThrow('nicht die Stammdatendatei')
  await expect(loadMasterFile(w.db, strToU8('kein zip'))).rejects.toThrow('nicht öffnen')
  await expect(loadMasterFile(w.db, zip(file('2026-12-30', '<Kibs><Beitragssatz>viel</Beitragssatz><Ag_Gueltig_Ab>2026-01-01</Ag_Gueltig_Ab></Kibs>')))).rejects.toThrow('keine Zahl')
  await expect(refreshMasterFile(w.db, async () => new Response('', { status: 503 }))).rejects.toThrow('nicht erreichbar')
  await refreshMasterFile(w.db, async () => new Response(zip(file()) as BodyInit))
  expect(await w.call('payroll.masterFile', {})).toMatchObject({ created: '2026-12-30', due: false })
  // With the next start the rates of the installation are used again.
  useInsurers()
  applyMasterFile(w.db)
  expect(insurerRates('67450665', '2026-07-01')!.supplement).toBe(3.49)
})

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')
test('a file by hand: only an administrator, after seeing what it changes', async () => {
  const azubi = await user(w, { email: 'azubi@x.example', kind: 'staff', role: 'staff', allClients: true, perms: { lohn: 'commit' } })
  const input = { zip: base64(zip(file())) }
  await expect(azubi.call('payroll.previewMasterFile', input)).rejects.toThrow()
  await expect(azubi.call('payroll.loadMasterFile', input)).rejects.toThrow()
  expect(insurerRates('67450665', '2026-07-01')!.supplement).toBe(2.99)
  const { created, changes } = await w.call('payroll.previewMasterFile', input)
  expect(created).toBe('2026-12-30')
  expect(changes).toContainEqual({ id: '67450665', name: 'AOK Baden-Württemberg', from: '2026-07', label: 'Zusatzbeitrag', before: '2,99 %', after: '3,49 %' })
  // Nothing is stored before somebody says so.
  expect([insurerRates('67450665', '2026-07-01')!.supplement, (await w.call('payroll.masterFile', {})).checkedAt]).toEqual([2.99, null])
  await w.call('payroll.loadMasterFile', input)
  expect(insurerRates('67450665', '2026-07-01')!.supplement).toBe(3.49)
  expect(w.db.one("SELECT data FROM auditLog WHERE entity = 'payrollMasterFile'")).toMatchObject({ data: expect.stringContaining('"created":"2026-12-30"') })
})
test('another office for the files of an insurer is a change too', async () => {
  const input = { zip: base64(zip(file('2026-12-30', rate('2026-01-01', '2.99')).replaceAll('bbnr="64672791"', 'bbnr="22222222"'))) }
  expect((await w.call('payroll.previewMasterFile', input)).changes).toContainEqual({ id: '67450665', name: 'AOK Baden-Württemberg', from: null, label: 'Annahmestelle', before: '64672791', after: '22222222' })
})
test('a day in the future, the same insurer twice, far too much: refused, and a stored one of the future blocks nothing', async () => {
  await expect(loadMasterFile(w.db, zip(file('9999-12-31')))).rejects.toThrow('Datum in der Zukunft')
  const twice = file().replace('</Stammdatendatei>', `${insurer('67450665', 'AOK BW', rate('2026-01-01', '99.9'))}</Stammdatendatei>`)
  await expect(loadMasterFile(w.db, zip(twice))).rejects.toThrow('mehrmals')
  await expect(loadMasterFile(w.db, zip(file().replace('</Stammdatendatei>', `${'<a/>'.repeat(1_100_000)}</Stammdatendatei>`)))).rejects.toThrow('zu groß')
  await expect(loadMasterFile(w.db, zip(file('2026-12-30', levies('2026-02-01', '1').repeat(40_000))))).rejects.toThrow('zu groß')
  expect(w.db.value("SELECT 1 FROM settings WHERE key = 'payroll.masterFile'")).toBeNull()
  w.db.insert('settings', { key: 'payroll.masterFile', value: JSON.stringify({ ...readMasterFile(file('9999-12-31')), checkedAt: '2026-12-30' }) })
  await loadMasterFile(w.db, zip(file()))
  expect((await w.call('payroll.masterFile', {})).created).toBe('2026-12-30')
}, 60_000)
test('it is read beside the server: others go on working', async () => {
  let [worst, last] = [0, performance.now()]
  const timer = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now }, 5)
  await expect(loadMasterFile(w.db, zip(file().replace('</Stammdatendatei>', `${'<a/>'.repeat(900_000)}</Stammdatendatei>`)))).resolves.toBe('2026-12-30')
  clearInterval(timer)
  expect(worst).toBeLessThan(600)
}, 60_000)
