/** Request for a sick note (eAU). Expected values: Verfahrensbeschreibung of 5 May 2026 for version 3 (3.1.1 to 3.1.2), Feldliste of 28 January 2026. */
import { beforeAll, expect, setSystemTime, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { askAgainFrom, isKept } from '../../src/core/payroll/sickNote.ts'
import { checkXmlFile } from '../../src/core/payroll/svXml.ts'
import { withApproval } from '../../src/core/payroll/transport/procedures.ts'
import type { XmlFields } from '../../src/core/payroll/xmlSchema.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import type { Client } from '../../src/server/module.ts'
import { answerViews, decideAnswer } from '../../src/server/modules/payroll/answers.ts'
import { changeEmployee, removeAbsence, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { svGroups, svItems, writeSvFile } from '../../src/server/modules/payroll/svFiles.ts'
import { askAgain, sentElsewhere, sentRows } from '../../src/server/modules/payroll/transport/send.ts'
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
  const handIn = (month: string) => sentElsewhere(w.db, client, writeSvFile(w.db, client, month, { procedure: 'sickNote', receiver: '64672791' }, 1), 1)
  return { ...p, client, sick, items, titles, handIn }
}

/** An answer of the insurer or the pension insurance, as it is stored. */
const stored = (p: { client: Client; employeeId: number }, reference: string | null, created: string, data: Record<string, unknown>) =>
  w.db.insert('payAnswers', { clientId: p.client.id, key: `${String(data.kind)}:${reference}${created}`, kind: String(data.kind), employeeId: p.employeeId, reference, data: JSON.stringify({ ...data, created, sender: '64672791', person: { number: null, svNumber: null, firstName: null, lastName: null, birthDate: null } }), createdAt: `${created}T08:00:00Z` })
const noNumber = (p: { client: Client; employeeId: number }, result: 'none' | 'several') => stored(p, null, '2026-03-10', { kind: 'number', result })
const note = (p: { client: Client; employeeId: number }, reference: string, created: string, mark: string, from: string | null = null, to: string | null = null) =>
  stored(p, reference, created, { kind: 'sickNote', mark, of: null, asked: from, from, to, expected: false, found: null, workAccident: false, otherAccident: false })

test('asked for a day after the doctor had to see the person, and not for three days', () => {
  const p = staff()
  // Monday to Wednesday: no note is due (§ 5 Abs. 1 EFZG).
  p.sick('2026-02-02', '2026-02-04')
  // Monday to Friday: due on Thursday, the insurer has it on Friday.
  p.sick('2026-03-02', '2026-03-06')
  expect(p.titles('2026-02', '2026-02-20')).toEqual([])
  expect([p.titles('2026-03', '2026-03-05'), p.titles('2026-03', '2026-03-06')]).toEqual([[], ['Krank ab 02.03.2026']])
  // It goes on without a day of work: from the day after the end that is known, however short, again a day after the doctor.
  p.sick('2026-03-07', '2026-03-09')
  expect([p.titles('2026-03', '2026-03-07'), p.titles('2026-03', '2026-03-08')]).toEqual([['Krank ab 02.03.2026'], ['Krank ab 02.03.2026', 'Krank ab 07.03.2026']])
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
  expect(checkXmlFile('sickNote', withApproval(g!.text, { product: '7654321', modification: '12345678' }), true)).toEqual([])
  // Words before the name and titles stay away (3.1).
  for (const part of ['<n1:Verfahrensmerkmal>EAA<', '<n3:Vorname>Karla<', '<n3:Familienname>Heide<', '<n3:VSNR>15070685C108<', '<n2:Betriebsnummer_Verursacher>12345671<', '<n2:Abwesenheit_ab_AG>2026-03-02<', '<n3:Haus_Nr>5<']) expect(g!.text).toContain(part)
  expect(g!.text).not.toContain('Geburtsort')
  const unknown = staff({ svNumber: null, birthName: 'von Berg', birthPlace: 'Graz' })
  unknown.sick('2026-03-02', '2026-03-13')
  // Only after the query for the number has found nobody (§ 109 SGB IV).
  expect(unknown.items('2026-03', '2026-03-20')[0]!.gaps).toEqual(['Versicherungsnummer, sie wird vorher bei der Rentenversicherung abgefragt'])
  noNumber(unknown, 'none')
  const other = svGroups(w.db, unknown.client, unknown.items('2026-03', '2026-03-20'), created)[0]!
  expect(other.findings).toEqual([])
  expect(other.text).toContain('<n3:Geburtsname>Berg<')
  const nobody = staff({ svNumber: null, birthPlace: null })
  nobody.sick('2026-03-02', '2026-03-13')
  noNumber(nobody, 'several')
  expect(nobody.items('2026-03', '2026-03-20')[0]!.gaps).toEqual(['Geburtsort'])
})

test('a request about an illness that is gone or began on another day is withdrawn, once (3.1.3)', () => {
  const p = staff()
  const id = p.sick('2026-03-02', '2026-03-13')
  const first = p.items('2026-03', '2026-03-20')[0]!
  p.handIn('2026-03')
  expect(p.titles('2026-03', '2026-03-20')).toEqual([])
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
  p.handIn('2026-03')
  expect(p.titles('2026-03', '2026-03-20')).toEqual([])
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
    const [asked] = p.items('2026-03', '2026-03-20')
    p.handIn('2026-03')
    note(p, asked!.id, '2026-03-20', mark)
    return { ...p, id }
  }
  const last = answered('2')
  removeAbsence(w.db, last.client.id, { id: last.id })
  expect(last.titles('2026-03', '2026-03-25')).toEqual([])
  const open = answered('4')
  removeAbsence(w.db, open.client.id, { id: open.id })
  expect(open.titles('2026-03', '2026-03-25')).toEqual(['Abruf zurückziehen, krank ab 02.03.2026'])
})

test('asked once more: five days without an answer, 14 after "not here" and "passed on", 28 after "still checking"; never by itself and with a new id', () => {
  expect([askAgainFrom('2026-03-20', undefined), ...['4', '9', '7', '2', '1'].map((mark) => askAgainFrom('2026-03-20', { mark, created: '2026-03-21' }))]).toEqual(['2026-03-25', '2026-04-04', '2026-04-04', '2026-04-18', null, '2026-03-21'])
  setSystemTime(new Date('2026-03-20T10:00:00'))
  const sent = () => {
    const p = staff()
    p.sick('2026-03-02', '2026-03-13')
    const [asked] = p.items('2026-03', '2026-03-20')
    p.handIn('2026-03')
    const sending = w.db.value<number>('SELECT MAX(id) FROM svSendings WHERE clientId = ?', [p.client.id])!
    return { ...p, id: asked!.id, again: () => askAgain(w.db, p.client, sending, sentRows(w.db, p.client.id, sending).map((r) => r.id), 1) }
  }
  const [silent, waiting, done] = [sent(), sent(), sent()]
  note(waiting, waiting.id, '2026-03-21', '9')
  note(done, done.id, '2026-03-21', '2', '2026-03-02', '2026-03-13')
  setSystemTime(new Date('2026-03-24T10:00:00'))
  expect(silent.again).toThrow('erst ab dem 25.03.2026 erlaubt')
  setSystemTime(new Date('2026-04-04T10:00:00'))
  // Weeks later the program has asked for nothing by itself (3.2.2.5).
  expect([silent, waiting, done].map((p) => p.titles('2026-03', '2026-04-04'))).toEqual([[], [], []])
  expect(done.again).toThrow('schon geantwortet')
  silent.again()
  expect(silent.items('2026-03', '2026-04-04').map((i) => i.id === silent.id)).toEqual([false])
  const view = answerViews(w.db, waiting.client)[0]!
  expect(view.options.map((o) => o.label)).toEqual(['Erneut abrufen'])
  decideAnswer(w.db, waiting.client, view.id, 'again', 1)
  expect(waiting.items('2026-03', '2026-04-04').map((i) => [i.title, i.id === waiting.id])).toEqual([['Krank ab 02.03.2026', false]])
  setSystemTime()
})

test('ill for longer than the note says: the next request begins the day after it (3.1.2)', async () => {
  setSystemTime(new Date('2026-03-12T10:00:00'))
  const p = staff()
  const { id } = await w.call('hr.addAbsence', { clientId: p.client.id, employeeId: p.employeeId, kind: 'sick', start: '2026-03-02', end: '2026-03-10' })
  const [asked] = p.items('2026-03', '2026-03-12')
  p.handIn('2026-03')
  note(p, asked!.id, '2026-03-12', '2', '2026-03-02', '2026-03-13')
  const answer = answerViews(w.db, p.client)[0]!
  decideAnswer(w.db, p.client, answer.id, 'end', 1)
  expect(p.titles('2026-03', '2026-03-20')).toEqual([])
  await w.call('hr.changeAbsence', { clientId: p.client.id, id, end: '2026-03-27' })
  expect([p.titles('2026-03', '2026-03-14'), p.titles('2026-03', '2026-03-15')]).toEqual([[], ['Krank ab 14.03.2026']])
  setSystemTime(new Date('2026-03-16T10:00:00'))
  const [next] = p.items('2026-03', '2026-03-16')
  p.handIn('2026-03')
  expect(p.titles('2026-03', '2026-03-16')).toEqual([])
  note(p, next!.id, '2026-03-17', '2', '2026-03-14', '2026-03-27')
  const second = answerViews(w.db, p.client).find((a) => a.state === 'open')!
  expect([second.hint, second.options.map((o) => o.key)]).toEqual([null, ['received']])
  decideAnswer(w.db, p.client, second.id, 'received', 1)
  expect(p.titles('2026-03', '2026-03-29')).toEqual([])
  setSystemTime()
})

test('no request for somebody who has not said to be ill, nor for illnesses of long ago', async () => {
  const p = staff()
  await w.call('hr.addAbsence', { clientId: p.client.id, employeeId: p.employeeId, kind: 'sick', start: '2026-03-02', end: '2026-03-13', data: { reported: false } })
  expect(p.titles('2026-03', '2026-03-20')).toEqual([])
  // The insurers have the notes since October 2021, for four years after the year of the illness.
  expect([isKept('2021-09-30', '2021-12-01'), isKept('2021-10-04', '2025-12-31'), isKept('2021-10-04', '2026-01-01')]).toEqual([false, true, false])
})
