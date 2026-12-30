/** Request for a sick note (eAU). Expected values: Verfahrensbeschreibung of 5 May 2026 for version 3 (3.1.1 to 3.1.2), Feldliste of 28 January 2026. */
import { beforeAll, expect, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import type { XmlFields } from '../../src/core/payroll/xmlSchema.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import type { Client } from '../../src/server/module.ts'
import { changeEmployee, removeAbsence, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { svGroups, svItems, writeSvFile } from '../../src/server/modules/payroll/svFiles.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const staff = (record: Partial<RecordInput> = {}) => {
  const p = person(w.db, { record: { svNumber: '15070685C108', birthDate: '1985-06-07', firstName: 'Karla', lastName: 'von der Heide', title: 'Dr.', ...record }, settings: { companyNumber: '12345671' } })
  w.db.update('clients', p.client.id, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  const client = w.db.one<Client>('SELECT * FROM clients WHERE id = ?', [p.client.id])!
  const sick = (start: string, end: string) => setAbsence(w.db, client.id, { employeeId: p.employeeId, kind: 'sick', start, end })
  const items = (month: string, day: string) => svItems(w.db, client, month, `${day}T10:00:00`).filter((i) => i.procedure === 'sickNote')
  const titles = (month: string, day: string) => items(month, day).map((i) => i.title)
  return { ...p, client, sick, items, titles }
}

test('asked for a day after the doctor had to see the person, and not for three days', () => {
  const p = staff()
  // Monday to Wednesday: no note is due (§ 5 Abs. 1 EFZG).
  p.sick('2026-02-02', '2026-02-04')
  // Monday to Friday: due on Thursday, the insurer has it on Friday.
  p.sick('2026-03-02', '2026-03-06')
  expect(p.titles('2026-02', '2026-02-20')).toEqual([])
  expect([p.titles('2026-03', '2026-03-05'), p.titles('2026-03', '2026-03-06')]).toEqual([[], ['Krank ab 02.03.2026']])
  // It goes on without a day of work: from the day after the end that is known, however short.
  p.sick('2026-03-07', '2026-03-09')
  expect(p.titles('2026-03', '2026-03-07')).toEqual(['Krank ab 02.03.2026', 'Krank ab 07.03.2026'])
})

test('no request without need: note is there, private insurance, sick pay of the insurer', async () => {
  const p = staff()
  const { id } = await w.call('hr.addAbsence', { clientId: p.client.id, employeeId: p.employeeId, kind: 'sick', start: '2026-03-02', end: '2026-03-13' })
  expect(p.titles('2026-03', '2026-03-20')).toHaveLength(1)
  await w.call('hr.changeAbsence', { clientId: p.client.id, id, certificate: 'received' })
  expect(p.titles('2026-03', '2026-03-20')).toEqual([])
  const rich = staff({ insurer: null, privateHealth: 600_00, contributionGroup: '0110', salary: 9_000_00 })
  rich.sick('2026-03-02', '2026-03-13')
  expect(rich.titles('2026-03', '2026-03-20')).toEqual([])
  const long = staff()
  long.sick('2026-03-02', '2026-04-12')
  long.sick('2026-04-13', '2026-04-30')
  expect([long.titles('2026-03', '2026-05-02'), long.titles('2026-04', '2026-05-02')]).toEqual([['Krank ab 02.03.2026'], []])
})

test('the file fits the schema; only the numbers of the ITSG are missing', () => {
  const p = staff()
  p.sick('2026-03-02', '2026-03-13')
  const created = '2026-03-20T10:00:00'
  const [g] = svGroups(w.db, p.client, svItems(w.db, p.client, '2026-03', created), created, { procedure: 'sickNote', receiver: '64672791' })
  expect(g!.findings).toEqual([])
  // Words before the name and titles stay away (3.1).
  for (const part of ['<n1:Verfahrensmerkmal>EAA<', '<n3:Vorname>Karla<', '<n3:Familienname>Heide<', '<n3:VSNR>15070685C108<', '<n2:Betriebsnummer_Verursacher>12345671<', '<n2:Abwesenheit_ab_AG>2026-03-02<', '<n3:Haus_Nr>5<']) expect(g!.text).toContain(part)
  expect(g!.text).not.toContain('Geburtsort')
  const unknown = staff({ svNumber: null, birthName: 'von Berg', birthPlace: 'Graz' })
  unknown.sick('2026-03-02', '2026-03-13')
  const other = svGroups(w.db, unknown.client, unknown.items('2026-03', '2026-03-20'), created)[0]!
  expect(other.findings).toEqual([])
  expect(other.text).toContain('<n3:Geburtsname>Berg<')
  const nobody = staff({ svNumber: null, birthPlace: null })
  nobody.sick('2026-03-02', '2026-03-13')
  expect(nobody.items('2026-03', '2026-03-20')[0]!.gaps).toEqual(['Versicherungsnummer oder Geburtsort'])
})

test('a request about an illness that is gone or began on another day is withdrawn, once (3.1.3)', () => {
  const p = staff()
  const id = p.sick('2026-03-02', '2026-03-13')
  const write = () => writeSvFile(w.db, p.client, '2026-03', { procedure: 'sickNote', receiver: '64672791' }, 1)
  write()
  const first = p.items('2026-03', '2026-03-20')[0]!
  removeAbsence(w.db, p.client.id, { id })
  // The person has another name by now: the withdrawal keeps the one of the request.
  changeEmployee(w.db, p.client.id, p.employeeId, { lastName: 'Sommer' }, { validFrom: '2026-01-01', userId: 1 })
  const later = p.sick('2026-03-03', '2026-03-13')
  const list = p.items('2026-03', '2026-03-20')
  expect(list.map((i) => i.title)).toEqual(['Abruf zurückziehen, krank ab 02.03.2026', 'Krank ab 03.03.2026'])
  expect(((list[0]!.record as XmlFields).Anforderung_eAU_AG as XmlFields).Art_der_Meldung).toEqual({ Stornierung: { Datensatz_ID_Ursprungsmeldung: first.id, Angaben_zur_Identifikation: { VSNR: '15070685C108' }, Familienname: 'Heide', Vorname: 'Karla', Geburtsdatum: '1985-06-07' } })
  // Whatever month is open: it has to go out at once.
  expect(p.titles('2026-05', '2026-05-20')).toEqual(['Abruf zurückziehen, krank ab 02.03.2026'])
  expect(svGroups(w.db, p.client, list, '2026-03-20T10:00:00')[0]!.findings).toEqual([])
  write()
  expect(p.titles('2026-03', '2026-03-20')).toEqual(['Krank ab 03.03.2026'])
  // Back to the first day: an id that was sent may not be used again.
  removeAbsence(w.db, p.client.id, { id: later })
  p.sick('2026-03-02', '2026-03-13')
  const again = p.items('2026-03', '2026-03-20')
  expect(again.map((i) => i.title)).toEqual(['Abruf zurückziehen, krank ab 03.03.2026', 'Krank ab 02.03.2026'])
  expect(again[1]!.id).not.toBe(first.id)
})

test('after the last word of the insurer nothing is withdrawn; an interim one leaves it open', () => {
  const answered = (mark: string) => {
    const p = staff()
    const id = p.sick('2026-03-02', '2026-03-13')
    writeSvFile(w.db, p.client, '2026-03', { procedure: 'sickNote', receiver: '64672791' }, 1)
    const [asked] = p.items('2026-03', '2026-03-20')
    w.db.insert('payAnswers', { clientId: p.client.id, key: `a${mark}`, kind: 'sickNote', employeeId: p.employeeId, reference: asked!.id, data: JSON.stringify({ kind: 'sickNote', mark, of: null, asked: null, from: null, to: null, expected: false, found: null, workAccident: false, otherAccident: false, created: '2026-03-20', sender: '64672791', person: { number: null, svNumber: null, firstName: null, lastName: null, birthDate: null } }), createdAt: '2026-03-21T08:00:00Z' })
    return { ...p, id, asked: asked! }
  }
  const last = answered('2')
  removeAbsence(w.db, last.client.id, { id: last.id })
  expect(last.titles('2026-03', '2026-03-25')).toEqual([])
  const open = answered('4')
  // Two weeks after "no note here" the employer may ask again, with a new id (3.2.2.5.4).
  expect(open.items('2026-03', '2026-04-02').map((i) => i.id)).toEqual([open.asked.id])
  expect(open.items('2026-03', '2026-04-03').map((i) => i.id)).not.toEqual([open.asked.id])
  removeAbsence(w.db, open.client.id, { id: open.id })
  expect(open.titles('2026-03', '2026-03-25')).toEqual(['Abruf zurückziehen, krank ab 02.03.2026'])
})
