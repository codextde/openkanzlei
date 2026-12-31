/** Claims for Kurzarbeitergeld as records of the procedure KEA. Fields: Datensatzbeschreibung KEA 1.0.1, schemas 1.0.2 of the Bundesagentur für Arbeit; amounts: see shortTime.test.ts. */
import { beforeAll, expect, test } from 'bun:test'
import { newConstruction, noConstruction } from '../../src/core/payroll/constructionRates.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { firstAnswers } from '../../src/core/payroll/requestKinds.ts'
import { checkXmlFile } from '../../src/core/payroll/svXml.ts'
import { withApproval } from '../../src/core/payroll/transport/procedures.ts'
import type { XmlFields } from '../../src/core/payroll/xmlSchema.ts'
import type { Client } from '../../src/server/module.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { addMovement, changeEmployee, createEmployee, removeMovement, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { requestsPage } from '../../src/server/modules/payroll/requests.ts'
import type { PayrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { type CaseInput, claims, saveCase, submitClaim } from '../../src/server/modules/payroll/shortTime.ts'
import { svGroups, svItems, writeSvFile } from '../../src/server/modules/payroll/svFiles.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const created = '2026-03-10T10:00:00'
const approval = (own: Partial<CaseInput> = {}): CaseInput => ({ kind: 'normal', department: null, companyNumber: '12345671', kugNumber: 'K12345678', caseNumber: 'AA-1', agency: null, council: false, start: '2026-02-01', end: '2026-04-30', note: null, ...own })
const firm = (record: Partial<RecordInput>, settings: Partial<PayrollSettings> = {}, sender = '') => {
  const p = person(w.db, { record: { svNumber: '15070685C108', birthDate: '1985-06-07', firstName: 'Karla', lastName: 'von der Heide', sex: 'w', activityKey: '333222211', ...record }, settings: { companyNumber: '12345671', ...settings } })
  w.db.update('clients', p.client.id, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart', iban: 'DE02 1203 0000 0000 2020 51' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender, contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  const client = () => w.db.one<Client>('SELECT * FROM clients WHERE id = ?', [p.client.id])!
  const items = (month = '2026-02') => svItems(w.db, client(), month, created).filter((i) => i.procedure === 'shortTime')
  const file = () => svGroups(w.db, client(), items(), created)[0]!
  return { ...p, client, items, file }
}
const has = (text: string, ...parts: string[]) => parts.forEach((part) => expect(text).toContain(part))

test('a month of Kurzarbeitergeld: amounts, hours and people', () => {
  const p = firm({ salary: 2_500_00, taxClass: 3, childAllowance: 1 })
  const id = saveCase(w.db, p.client().id, null, approval(), 1)
  // Hired in the month, not on short time: only counted (Kug/Neueinstellungen).
  createEmployee(w.db, p.client().id, { firstName: 'Udo', lastName: 'Neu', birthDate: '1990-01-05', sex: 'm', start: '2026-02-16', salary: 3_000_00, taxClass: 1, insurer: '67450665', activityKey: '321012111' })
  expect(p.items()).toEqual([])
  p.lock('2026-02', [{ nr: '6000', quantity: 80 }])
  expect(p.items().map((i) => [i.title, i.receiver, i.gaps])).toEqual([['Kurzarbeitergeld Februar 2026', '76665732', []]])
  const { text, findings, receiverName, declarations } = p.file()
  expect([findings, receiverName]).toEqual([[], 'Bundesagentur für Arbeit'])
  expect(declarations!.length).toBeGreaterThan(4)
  // Kug table 2026, tax class III with a child: 1,340.00 less 675.36 for 80 hours.
  has(text, 'Verfahrensmerkmal>KUG<', '<n2:KugAntraege KugVersion="1.0.2">', '<n4:Kug KugVersion="1.0.2">', 'Kug_Nr_TKug_Nr>K12345678<', 'Abrechnungsmonat>2<', 'Abrechnungsjahr>2026<', 'Arbeitsausfallnummer>AA-1<', 'IBAN>DE02120300000000202051<',
    'Anzahl_Maennlich>0<', 'Anzahl_Weiblich>1<', 'Anzahl_Gesamt>2<', 'Nachname>Heide<', 'Vorsatzwort>von der<', 'Versicherungsnummer>15070685C108<', 'Ausfallstunden>80<', 'Stunden_Insgesamt>80<', 'Entgelt_Soll>2500.00<', 'Entgelt_Ist>1250.00<',
    'Leistungssatz>1<', 'Leistungssatz_Soll_Entgelt>1340.00<', 'Leistungssatz_Ist_Entgelt>675.36<', 'Durchschnittliche_Leistung>8.31<', 'Auszuzahlendes_Kug>664.64<', 'Taetigkeitsschluessel>32101<', 'Anzahl>1<', 'Erklaerungen zu Kug aus Abschnitt 4.4')
  for (const none of ['Krankenstunden', 'Kuendigung_am', 'Statuskennzeichen', 'BevollmaechtigterDritter', 'IV_Faktor']) expect(text).not.toContain(none)
  expect(writeSvFile(w.db, p.client(), '2026-02', { procedure: 'shortTime', receiver: '76665732' }, 1)).toBeGreaterThan(0)
  submitClaim(w.db, p.client(), id, '2026-02', '2026-03-10', 1)
  expect(p.items()).toEqual([])
})

test('a quarantine in a month with short-time work: its first day in the month', () => {
  const p = firm({ salary: 2_500_00, taxClass: 3, childAllowance: 1 })
  saveCase(w.db, p.client().id, null, approval(), 1)
  setAbsence(w.db, p.client().id, { employeeId: p.employeeId, kind: 'quarantine', start: '2026-01-28', end: '2026-02-05' })
  p.lock('2026-02', [{ nr: '6000', quantity: 40 }])
  const { text, findings } = p.file()
  expect(findings).toEqual([])
  has(text, 'Quarantaene_ab>2026-02-01<')
})

test('seasonal short-time work: Wintergeld and the refund of contributions', () => {
  const p = firm({ salary: 2_400_00, insurer: '15027365', construction: newConstruction() }, { construction: { ...noConstruction, fund: 'bau', account: '0815' } })
  saveCase(w.db, p.client().id, null, approval({ kind: 'seasonal', caseNumber: null, end: null }), 1)
  p.lock('2026-02', [{ nr: '6001', quantity: 80 }, { nr: '1530', quantity: 80 }, { nr: '1531', quantity: 12.5 }])
  const { text, findings } = p.file()
  expect(findings).toEqual([])
  expect(checkXmlFile('shortTime', withApproval(text, { product: '7654321', modification: '12345678' }), true)).toEqual([])
  has(text, 'Umlage_Kontonummer>0815<', 'Geleistete_Stunden_MWG>80<', 'Betrag_MWG>80.00<', 'Ausfallstunden_ZWG>12.5<', 'Ausfallstunden_ZWG_Betrag>31.25<', 'Zusatzbeitrag>2.69<', 'SV_Erstattung_Umlage_Arbeitnehmer>', 'zu S-Kug aus Abschnitt 4.4', '<n4:SKug>')
  expect(text).not.toContain('Anzahl_Gesamt')
})

test('what the claim lacks: numbers of the notice, and the day a job was ended', () => {
  const p = firm({ taxClass: 1 }, {}, '99000014')
  saveCase(w.db, p.client().id, null, approval({ kugNumber: null, caseNumber: null }), 1)
  changeEmployee(w.db, p.client().id, p.employeeId, { end: '2026-04-30', endReason: 'employer', activityKey: null }, { validFrom: '2026-02-01', userId: 1 })
  p.lock('2026-02', [{ nr: '6000', quantity: 40 }])
  expect(p.items()[0]!.gaps).toEqual(['Kug-Nummer', 'Arbeitsausfall-Nummer', 'Tätigkeitsschlüssel von Karla von der Heide', 'Tag der Kündigung von Karla von der Heide'])
  changeEmployee(w.db, p.client().id, p.employeeId, { endGiven: '2026-02-12' }, { validFrom: '2026-02-01', userId: 1 })
  expect(p.items()[0]!.gaps).not.toContain('Tag der Kündigung von Karla von der Heide')
  expect(JSON.stringify(p.items()[0]!.record)).toContain('"Kuendigung_am":"2026-02-12"')
  // The tax firm sends for its client.
  expect(JSON.stringify(p.items()[0]!.record)).toContain('"BevollmaechtigterDritter":{"Betriebsnummer":"99000014"')
  // The certificates start with the same day.
  const { people } = requestsPage(w.db, p.client())
  const first = (kind: 'work' | 'sick') => firstAnswers(kind, people.find((e) => e.id === p.employeeId)!, {})
  expect([first('work').givenOn, first('sick').endGiven]).toEqual(['2026-02-12', '2026-02-12'])
})

test('a corrected claim lists everybody again and marks who has changed (Grundsätze KEA 4.3)', () => {
  const p = firm({ salary: 2_500_00, taxClass: 3, childAllowance: 1 })
  const { id: clientId } = p.client()
  const add = (firstName: string, svNumber: string) => createEmployee(w.db, clientId, { firstName, lastName: 'Kurz', birthDate: '1985-06-07', sex: 'm', start: '2024-01-01', salary: 2_500_00, taxClass: 3, childAllowance: 1, insurer: '67450665', svNumber, activityKey: '333222211' })
  const [same, less] = [add('Udo', '15070685K101'), add('Olaf', '15070685K102')]
  const id = saveCase(w.db, clientId, null, approval(), 1)
  for (const employeeId of [same, less]) addMovement(w.db, clientId, { employeeId, month: '2026-02', nr: '6000', quantity: 80 })
  p.lock('2026-02', [{ nr: '6000', quantity: 80 }])
  submitClaim(w.db, p.client(), id, '2026-02', '2026-03-10', 1)
  expect(p.items()).toEqual([])
  // Olaf had 40 lost hours only, Karla none at all.
  for (const [employeeId, quantity] of [[less, 40], [p.employeeId, 0]] as const) {
    removeMovement(w.db, clientId, { id: w.db.value<number>("SELECT id FROM payMovements WHERE employeeId = ? AND month = '2026-02' AND nr = '6000'", [employeeId])! })
    if (quantity) addMovement(w.db, clientId, { employeeId, month: '2026-02', nr: '6000', quantity })
  }
  p.lock('2026-03')
  const items = p.items()
  expect(items.map((i) => [i.title, i.gaps])).toEqual([['Kurzarbeitergeld Februar 2026, Korrektur', []]])
  const { findings } = p.file()
  expect(findings).toEqual([])
  const kug = ((items[0]!.record as XmlFields).Antrag as XmlFields).Kug as Record<string, any>
  expect(kug.Leistungsantrag.Antrag.Korrektur).toBe(true)
  const list = kug.AbrechnungslisteKKug.Abrechnung.AbrechnungsEintrag as Record<string, any>[]
  // Whoever drops out stays on the list with zero.
  expect(list.map((e) => [e.Vorname, e.Korrektur, e.Ausfallstunden, e.Auszuzahlendes_Kug])).toEqual([['Olaf', true, '40', list[0]!.Auszuzahlendes_Kug], ['Udo', false, '80', '664.64'], ['Karla', true, '80', '0.00']])
  // The next correction is measured by the last one: nothing is left to do.
  submitClaim(w.db, p.client(), id, '2026-02', '2026-04-10', 1)
  expect(p.items()).toEqual([])
})

test('the same sum, but other people: also a correction; an old claim without its list is a gap', () => {
  const p = firm({ salary: 2_500_00, taxClass: 3, childAllowance: 1 })
  const id = saveCase(w.db, p.client().id, null, approval(), 1)
  p.lock('2026-02', [{ nr: '6000', quantity: 80 }])
  submitClaim(w.db, p.client(), id, '2026-02', '2026-03-10', 1)
  changeEmployee(w.db, p.client().id, p.employeeId, { lastName: 'Heide' }, { validFrom: '2026-02-01', userId: 1 })
  expect(p.items()).toEqual([]) // the word before the name does not count
  changeEmployee(w.db, p.client().id, p.employeeId, { firstName: 'Carla' }, { validFrom: '2026-02-01', userId: 1 })
  expect(p.items().map((i) => i.gaps)).toEqual([[]])
  expect(claims(w.db, p.client(), '2026-02', '2026-02')[0]!.warnings.join(' ')).toContain('Angaben zu Beschäftigten')
  w.db.run('UPDATE payShortTimeClaims SET list = NULL, amount = 1 WHERE caseId = ?', [id])
  expect(p.items()[0]!.gaps).toEqual(['Liste des abgegebenen Antrags, die Korrektur geht nur über die Agentur für Arbeit'])
})

test('a transfer company: its own number and list, who came later, and no word about the staff (AbrechnungslisteTKug)', () => {
  const transfer = { start: '2026-02-09', end: '2027-01-31', registered: '2026-01-20', profiled: '2026-01-22', holidays: 'full' as const }
  const p = firm({ salary: 2_500_00, taxClass: 3, childAllowance: 1, transfer })
  const id = saveCase(w.db, p.client().id, null, approval({ kind: 'transfer', department: 'beE Musterwerk', kugNumber: '123456', caseNumber: null, start: '2026-02-01', end: '2027-01-31' }), 1)
  p.lock('2026-02')
  expect(p.items().map((i) => [i.title, i.who, i.gaps])).toEqual([['Transfer-Kurzarbeitergeld Februar 2026', 'beE Musterwerk', []]])
  const { text, findings, declarations } = p.file()
  expect(findings).toEqual([])
  expect(checkXmlFile('shortTime', withApproval(text, { product: '7654321', modification: '12345678' }), true)).toEqual([])
  // The change is after the first of four weeks: 15 of 20 working days are lost.
  has(text, 'Kug_Nr_TKug_Nr>TK-123456<', '<n4:TKug>', 'AbrechnungslisteTKug>', 'Spaeterer_Eintritt_am>2026-02-09<', 'Ausfallstunden>120<', 'Entgelt_Soll>2500.00<', 'Entgelt_Ist>625.00<', 'Leistungssatz_Soll_Entgelt>1340.00<', 'Erklaerungen zu TKug aus Abschnitt 4.4', 'Korrektur>false<')
  for (const none of ['Arbeitsausfallnummer', 'Anzahl_Gesamt', 'Abteilung', 'Eintrittsdatum_am', 'Neueinstellung', 'Vorzeitiger_Austritt_am']) expect(text).not.toContain(none)
  expect(declarations!.join()).toContain('Betriebsänderung')
  submitClaim(w.db, p.client(), id, '2026-02', '2026-03-10', 1)
  // Only the name, the number, pay, hours and the benefit ask for a corrected claim.
  changeEmployee(w.db, p.client().id, p.employeeId, { activityKey: '714022112' }, { validFrom: '2026-02-01', userId: 1 })
  expect(p.items()).toEqual([])
  changeEmployee(w.db, p.client().id, p.employeeId, { firstName: 'Carla' }, { validFrom: '2026-02-01', userId: 1 })
  const corrected = p.file()
  expect(corrected.findings).toEqual([])
  has(corrected.text, 'Vorname>Carla<', 'Korrektur>true<')
})
test('without a number for the transfer company nothing goes out', () => {
  const p = firm({ transfer: { start: '2026-02-01', end: '2027-01-31', registered: null, profiled: null, holidays: 'full' } })
  saveCase(w.db, p.client().id, null, approval({ kind: 'transfer', kugNumber: null, caseNumber: null, end: '2027-01-31' }), 1)
  p.lock('2026-02')
  expect(p.items()[0]!.gaps).toEqual(['Nummer für das Transfer-Kurzarbeitergeld (TK-)'])
})
