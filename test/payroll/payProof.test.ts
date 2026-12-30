/** Lohnnachweis for the accident insurance: Verfahrensbeschreibung der DGUV 2.4, chapter 3 and Anlagen 2 and 3. Sums by hand. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { today } from '../../src/core/dates.ts'
import { isFirmNumber } from '../../src/core/payroll/checks.ts'
import { roundedPart } from '../../src/core/payroll/accident.ts'
import type { FieldValues } from '../../src/core/payroll/recordFormat.ts'
import { checkSvFile, svFile } from '../../src/core/payroll/svRecords.ts'
import { getClient } from '../../src/server/access.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { storeProofData } from '../../src/server/modules/payroll/accidentLog.ts'
import { accidentProofs } from '../../src/server/modules/payroll/accidentProof.ts'
import { refreshNotices } from '../../src/server/modules/payroll/notices.ts'
import { createEmployee, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
// 12345678901: 1x4+2x9+3x4+4x9+5x4+6x9+7x4+8x9+9x4+0x9+1x4 = 284, rest 4, check digit 6.
const unit = '123456789016001'

test('check digit of the Unternehmensnummer', () => {
  expect([unit, '123456789012001', '123456789016000', '12345678901600'].map(isFirmNumber)).toEqual([true, false, false, false])
})
test('pay is rounded for each person, hours are rounded up', () => {
  expect(roundedPart(8_000_48, 160.1)).toEqual({ pay: 8_000_00, hours: 161 })
  // 0.1 + 0.2 + 0.7 is a little more than 1 for a computer.
  expect(roundedPart(1_00, 0.1 + 0.2 + 0.7).hours).toBe(1)
  expect(roundedPart(0, 12)).toEqual({ pay: 0, hours: 0 })
})

const bg = (caps?: { year: number; amount: number }[]) => ({ name: 'VBG', member: '', pin: '12345', classes: [{ nr: '100', name: 'Büro', rate: 0 }, { nr: '200', name: 'Montage', rate: 0 }, { nr: '300', name: 'Lager', rate: 0 }], ...(caps ? { caps } : {}) })
/** Two months: November 2026 has 21 weekdays, December 23, of which the 25th is a holiday. */
const firm = (caps?: { year: number; amount: number }[], office = '15250094') => {
  const start = '2026-11-01'
  const p = person(w.db, { record: { start, hazardClass: '100', salary: 4_000_24 }, settings: { companyNumber: '12345671', bg: bg(caps) } })
  const add = (record: object) => createEmployee(w.db, p.client.id, { firstName: 'Ida', lastName: 'Zwei', birthDate: '1990-01-01', start, taxClass: 1, insurer: '67450665', sex: 'w', ...record } as Parameters<typeof createEmployee>[2])
  add({ salary: 3_000_30, week: [7.7, 7.7, 7.7, 7.7, 7.7, 0, 0], hazardClass: '100' })
  add({ firstName: 'Olaf', salary: 60_000_00, hazardClass: '200' })
  setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'vacation', start: '2026-11-02', end: '2026-11-02' })
  saveClientSetting(w.db, p.client.id, 'svFiles', { accident: { office, firm: unit, institution: '' }, bank: { iban: '', bic: '', holder: '' } })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  w.db.update('clients', p.client.id, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  for (const month of ['2026-11', '2026-12']) p.lock(month)
  return { ...p, client: getClient(w.db, p.client.id) }
}

describe('sums of the year', () => {
  test('by class, also a class without anybody', () => {
    const p = firm([{ year: 2025, amount: 96_000_00 }])
    const proof = accidentProofs(w.db, p.client, 2026)[0]!
    // The DGUV lists 120,000 for the VBG in 2026; what is typed for it does not count.
    // 43 days: 42 x 8 = 336 with a day of leave, 43 x 7.7 = 331.1 rounded up; 43 x 8 = 344.
    expect(proof.rows.map(({ nr, people, hours, pay }) => [nr, people, hours, pay])).toEqual([['100', 2, 668, 14_001_00], ['200', 1, 344, 120_000_00], ['300', 0, 0, 0]])
    expect([proof.from, proof.to, proof.needsCap]).toEqual(['2026-11-01', '2026-12-31', false])
    // The yearly notice names the same pay.
    refreshNotices(w.db, p.client)
    const pays = w.db.all<{ data: string }>("SELECT data FROM payNotices WHERE clientId = ? AND reason = '92' ORDER BY employeeId", [p.client.id]).map((r) => (JSON.parse(r.data) as { pay: number }).pay)
    expect(pays).toEqual([8_000, 6_001, 120_000])
  })
  test('above twice the Bezugsgröße (94,920 in 2026) the limit of the statutes has to be known', async () => {
    const p = firm(undefined, '')
    expect(accidentProofs(w.db, p.client, 2026)[0]).toMatchObject({ cap: null, needsCap: true })
    const { waiting } = await w.call('payroll.svFiles', { clientId: p.client.id, month: '2027-01' })
    expect(waiting.find((x: { title: string }) => x.title.startsWith('Lohnnachweis'))?.gaps).toEqual(['Betriebsnummer der Unfallversicherung', 'Höchstjahresarbeitsverdienst 2026', 'Antwort der Unfallversicherung auf die Stammdatenabfrage 2026'])
  })
})

describe('records', () => {
  test('the query in December, the proof in January, with the same Vorgangs-ID', async () => {
    const p = firm([{ year: 2026, amount: 96_000_00 }])
    const write = async (month: string, procedure: 'accidentQuery' | 'accidentProof') => {
      const id = await w.call('payroll.writeSvFile', { clientId: p.client.id, month, procedure, receiver: '95783331' })
      return w.db.value<string>('SELECT text FROM payFiles WHERE id = ?', [id])!.split('\n')
    }
    const query = await write('2026-12', 'accidentQuery')
    expect(query[0]!.slice(0, 9)).toBe('VOSZUNUVS')
    expect(query[1]!.slice(0, 9)).toBe('DSKOUVSDD')
    const q = (from: number, to: number) => query[2]!.slice(from - 1, to)
    expect(query[2]).toHaveLength(463)
    expect([q(1, 9), q(25, 32), q(40, 41), q(248, 248), q(281, 281), q(367, 381), q(382, 389), q(417, 421), q(422, 424), q(425, 428), q(429, 436), q(459, 463)])
      .toEqual(['DSASUVSDD', '95783331', '02', 'N', '1', unit, '15250094', '12345', '000', '2026', '12345671', 'NUV10'])

    storeProofData(w.db, getClient(w.db, p.client.id), { process: 'x', year: 2026, office: '15250094', firm: unit, from: '2020-01-01', until: null, ended: false, number: 7, measure: 1, classes: ['100', '200', '300'].map((nr) => ({ office: '15250094', nr, name: `Stelle ${nr}`, from: null, until: null })) })
    const proof = await write('2027-01', 'accidentProof')
    expect([proof[0]!.slice(0, 9), proof[1]!.slice(0, 9)]).toEqual(['VOSZUNUVL', 'DSKOUVELN'])
    const at = (from: number, to: number) => proof[2]!.slice(from - 1, to)
    expect(proof[2]).toHaveLength(494 + 3 * 59)
    expect(at(236, 267)).toBe(q(216, 247))
    expect([at(371, 401), at(402, 409), at(437, 448), at(479, 494)]).toEqual([`${unit}2026110120261231`, '15250094', '123450072026', 'NUV01   00000303'])
    // Class 100: 14,001 euros, 668 hours, 2 people.
    expect(at(495, 553)).toBe('15250094       100     000000000014001000000000000668000002')
    expect(at(613, 671)).toBe('15250094       300     000000000000000000000000000000000000')
    expect(checkSvFile(proof.join('\n'), today()).findings.map((f) => f.field)).toEqual(['PROD-ID', 'MOD-ID'])
  })
  test('breaches carry the published error numbers', () => {
    const values: FieldValues = {
      vf: 'UVELN', absn: '12345671', epnr: '95783331', vernrln: '02', nevernr: '4', ed: '20270131120000000000', mmfu: 'N', 'ds-id': 'a', 'vo-id': 'b', kennzst: 'N', mmueb: '1', unrs: unit, bbnruv: '15250094', pin: '12345', jahr: '2026',
      bbnrlb: '12345671', bbnras: '12345671', lfdnr: '1', zrvon: '2026-01-01', zrbis: '2026-12-31', mdgrund: 'UV01', anzvers: 1, list: [{ bbnrgt: '15250094', gtst: '100', uvegsumm: 1, arbstdsumm: 1, anzversgtst: 1 }],
    }
    const sender = { companyNumber: '12345671', name: 'Kanzlei', zip: '10115', city: 'Berlin', street: 'Weg', houseNumber: '1', contact: { sex: 'W' as const, name: 'Eva', phone: '030 1', fax: '', email: 'e@example.de' } }
    const codes = (change: FieldValues) => checkSvFile(svFile({ procedure: 'accidentProof', receiver: '95783331', number: 1, created: '2027-01-31T12:00:00', sender }, [{ name: 'DSLN', values: { ...values, ...change } }]), '2027-01-31')
      .findings.filter((f) => !/-ID$/.test(f.field)).map((f) => f.code)
    expect(codes({})).toEqual([])
    expect(codes({ unrs: '123456789012001' })).toEqual(['DSLN215'])
    expect(codes({ pin: '99' })).toEqual(['DSLN221'])
    expect(codes({ jahr: '2028' })).toEqual(['DSLN232', 'DSLN205', 'DSLN208'])
    expect(codes({ bbnruv: '12345671' })).toEqual(['DSLN201', 'DSLN271'])
    expect(codes({ mdgrund: 'UV10' })).toEqual(['DSLN250'])
    expect(codes({ list: [] })).toEqual(['DSLN268'])
    expect(codes({ uvgrund: 'A09' })).toEqual(['DSLN202', 'DSLN285'])
  })
})
