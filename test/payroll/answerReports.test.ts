/** Answers about the reports themselves: a number given for a registration (DSME that comes back, GemRS Meldeverfahren 3.1), reminders of the insurer (DSKK 04 and 05), classes of the accident insurance (DSSD, Verfahrensbeschreibung der DGUV 2.4, Anlage 4). */
import { beforeAll, expect, test } from 'bun:test'
import { type FieldValues, latin1Bytes } from '../../src/core/payroll/recordFormat.ts'
import { readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { svLine } from '../../src/core/payroll/svRecords.ts'
import { getClient } from '../../src/server/access.ts'
import { addFiscalYear, saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { contentOf, proofRows, refreshProofs } from '../../src/server/modules/payroll/accidentLog.ts'
import { answerViews, decideAnswer, importAnswers } from '../../src/server/modules/payroll/answers.ts'
import { listNotices, refreshNotices, submitNotice } from '../../src/server/modules/payroll/notices.ts'
import { changeEmployee, employee } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { answerFile, frame, name } from './answerFiles.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const [unit, office, number] = ['123456789016001', '15250094', '15070685C108']
function firm(record: Parameters<typeof person>[1] extends infer O ? NonNullable<O extends { record?: infer R } ? R : never> : never = {}) {
  const p = person(w.db, {
    record: { firstName: 'Karla', lastName: 'Heide', birthDate: '1985-06-07', sex: 'w', svNumber: number, street: 'Weg 1', zip: '89073', city: 'Ulm', activityKey: '333222211', hazardClass: '100', ...record },
    settings: { companyNumber: '12345671', since: '2026-01', bg: { name: 'VBG', member: '1', pin: '12345', classes: [{ nr: '100', name: '', rate: 1 }] } },
  })
  addFiscalYear(w.db, p.client.id, '2027-01-01')
  saveClientSetting(w.db, p.client.id, 'svFiles', { accident: { office, firm: unit, institution: '' }, bank: { iban: '', bic: '', holder: '' } })
  const client = () => getClient(w.db, p.client.id)
  const read = (mark: string, line: string) => importAnswers(w.db, client(), readAnswers(latin1Bytes(answerFile(mark, [line]))), 1)
  const open = () => answerViews(w.db, client()).filter((a) => a.state === 'open')
  const take = (key: string) => decideAnswer(w.db, client(), open()[0]!.id, key, 1)
  const notices = (...reasons: string[]) => (refreshNotices(w.db, client()), listNotices(w.db, client()).filter((n) => reasons.includes(n.reason)).sort((a, b) => a.id - b.id))
  const year = () => Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`).forEach((m) => p.lock(m))
  return { ...p, client, read, open, take, notices, year }
}
const people = { DBNA: [name('Heide', 'Karla')] }
const dskk = (gd: number, blocks: FieldValues) => svLine({ name: 'DSKK', values: { ...frame('DEUEV'), vsnr: number, bbnrag: '12345671', gd, 'ds-id': `kk${gd}`, ...people, ...blocks } })

test('a registration without a number comes back with the new one', () => {
  const p = firm({ svNumber: null, birthPlace: 'Ulm', birthCountry: 'DE' })
  const line = svLine({ name: 'DSME', values: { ...frame('RVSNR'), vernr: 11, fekz: 0, fean: 0, vsnr: number, bbnrvu: '12345671', 'az-vu': '1', bbnrkk: '67450665', persgr: '101', gd: 10, sasc: '000', kennzkv: 0, habbnr: '12345671', 'ds-id': 'kv1', DBME: [{ kennzst: 'N', zrbg: '2026-01-01', zltg: 0, wg: 'E', eg: 0, bygr: '1111', ttsc: '333222211' }], ...people } })
  expect(p.read('KVDEU', line)).toMatchObject({ added: 1, silent: 0 })
  expect(p.open()[0]).toMatchObject({ who: 'Karla Heide', title: 'Versicherungsnummer', employeeId: p.employeeId })
  p.take('number')
  expect(employee(w.db, p.client().id, p.employeeId).svNumber).toBe(number)
})

test('the insurer misses the yearly notice: it goes out once more', () => {
  const p = firm()
  p.read('KKSAG', dskk(5, { DBAM: [{ afkj: '2026' }] }))
  expect(p.open()[0]).toMatchObject({ title: 'Jahresmeldung angefordert', options: [], hint: expect.stringContaining('gibt es hier keine Jahresmeldung') })
  p.year()
  const [own] = p.notices('50')
  expect(p.open()[0]!.hint).toContain('liegt unter Meldungen bereit')
  submitNotice(w.db, p.client(), own!.id, { ticket: 'A1', date: '2027-01-20', userId: 1 })
  expect(p.open()[0]!.options).toEqual([{ key: 'again', label: 'Noch einmal melden' }])
  p.take('again')
  expect(p.notices('50').map((n) => [n.id, n.state, n.ticket])).toEqual([[own!.id, 'open', null]])
})

test('not a member there: with the right insurer the registration is withdrawn and made anew', () => {
  const p = firm({ start: '2026-03-01' })
  const [own] = p.notices('10')
  submitNotice(w.db, p.client(), own!.id, { ticket: 'A1', date: '2026-03-10', userId: 1 })
  p.read('KKSAG', dskk(4, { DBMB: [{ kennzst: 'N', mgst: 'N', zrbm: '2026-03-01' }] }))
  expect(p.open()[0]!.hint).toContain('gültig ab dem 01.03.2026')
  changeEmployee(w.db, p.client().id, p.employeeId, { insurer: '15027365' }, { validFrom: '2026-03-01' })
  expect(p.notices('10').map((n) => [n.state, n.cancels === null, n.fields.find(([k]) => k === 'Einzugsstelle')![1].slice(-9)])).toEqual([['replaced', true, '67450665)'], ['open', false, '67450665)'], ['open', true, '15027365)']])
})

test('the accident insurance answers with the classes of the year', () => {
  const p = firm()
  p.year()
  const { vernr: _, ...head } = frame('UVSDD')
  const classes = [{ bbnrgt: office, gtst: '0100', gtstname: 'Verwaltung', gtstvon: '20260101', gtstbis: '20261231' }, { bbnrgt: office, gtst: '0200', gtstname: 'Montage', gtstvon: '20260101', gtstbis: '20261231' }]
  const line = (unrs: string) => svLine({ name: 'DSSD', values: { ...head, vernrsd: 2, 'ds-id': 'uv1', 'vo-id': 'p1', 'end-zust': 'N', unrs, unrsvon: '20260101', unrsbis: '20261231', bbnrlb: '12345671', bbnras: '12345671', lfdnr: 4, bbnruv: office, jahr: '2026', beitrag: '1', anzgtst: 2, list: classes } })
  expect(p.read('UVTUN', line(unit))).toMatchObject({ added: 1, breaches: [] })
  const [view] = p.open()
  expect(view).toMatchObject({ title: 'Stammdaten der Unfallversicherung 2026', personal: false, options: [{ key: 'accident', label: 'Übernehmen' }] })
  expect(view!.facts).toContainEqual(['Gefahrtarifstelle 0200', 'Montage'])
  p.take('accident')
  refreshProofs(w.db, p.client())
  const [proof, query] = proofRows(w.db, p.client().id)
  expect([query!.state, contentOf(proof!).rows.map((r) => [r.nr, r.people, r.pay]), contentOf(proof!).gaps]).toEqual(['submitted', [['0100', 1, 48_000_00], ['0200', 0, 0]], []])
  // For a number that is not here nothing can be taken over.
  p.read('UVTUN', line('123456789016002'))
  expect(p.open()[0]).toMatchObject({ options: [], hint: expect.stringContaining('ist hier nicht eingetragen') })
})
