/**
 * Professional pension schemes: copies of the notices (§ 28a Abs. 10 SGB IV) and the pay of every month (Abs. 11), Gemeinsame Grundsätze § 28b SGB IV, Anlage 5 (DSBE).
 * Contribution by hand: pay up to the ceiling of the pension insurance (8,850.00 in 2027) times 9.3 %, twice (§ 168 Abs. 1 Nr. 1, § 172a SGB VI). Digits of the numbers are made up.
 */
import { beforeAll, expect, test } from 'bun:test'
import { newPartialRetirement } from '../../src/core/payroll/partialRetirementKinds.ts'
import type { EmployeeRecord, RecordInput } from '../../src/core/payroll/record.ts'
import type { DataRecord, FieldValues } from '../../src/core/payroll/recordFormat.ts'
import { latin1Bytes } from '../../src/core/payroll/recordFormat.ts'
import { readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { svLine } from '../../src/core/payroll/svRecords.ts'
import { getClient } from '../../src/server/access.ts'
import { addFiscalYear, saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { answerViews, importAnswers } from '../../src/server/modules/payroll/answers.ts'
import { listNotices, sendAgain, submitNotice } from '../../src/server/modules/payroll/notices.ts'
import { approveRun, lockRun } from '../../src/server/modules/payroll/run.ts'
import { changeEmployee, createEmployee, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { svGroups, type SvItem, svItems } from '../../src/server/modules/payroll/svFiles.ts'
import { type World, world } from '../helpers.ts'
import { answerFile } from './answerFiles.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const [stuttgart, munich] = ['67893089', '18284125']
const lawyer: Partial<RecordInput> = {
  svNumber: '15070685C108', birthDate: '1985-06-07', sex: 'w', activityKey: '713944411', start: '2027-01-01', street: 'Weg 1', zip: '70173', city: 'Stuttgart', personGroup: '101', contributionGroup: '1011', pensionFund: 372_00,
  pensionFundOffice: stuttgart, pensionFundNumber: '12345 0516',
}
function office(record: Partial<RecordInput> = {}, year = 2027) {
  const p = person(w.db, { record: { ...lawyer, ...record }, settings: { companyNumber: '12345671', since: `${year}-01` }, year })
  w.db.update('clients', p.client.id, { name: 'Kanzlei Muster', street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 1234', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  const client = () => getClient(w.db, p.client.id)
  const items = (created: string) => svItems(w.db, client(), created.slice(0, 7), created).filter((i) => i.about.what === 'scheme')
  const pay = (created: string) => items(created).filter((i) => i.procedure === 'schemePay')
  const notices = (created: string) => items(created).filter((i) => i.procedure === 'schemeNotices')
  let number = 0
  const send = (created: string): SvItem[] => {
    const ready = items(created)
    expect(ready.flatMap((i) => i.gaps)).toEqual([])
    for (const g of svGroups(w.db, client(), ready, created)) {
      expect(g.findings.filter((f) => f.code !== 'VOSZv44')).toEqual([])
      const fileId = w.db.insert('payFiles', { clientId: p.client.id, sender: '12345671', procedure: g.procedure, receiver: g.receiver, number: ++number, content: JSON.stringify(g.items), text: g.text, createdAt: created })
      const sendingId = w.db.insert('svSendings', { clientId: p.client.id, fileId, test: 0, server: 'other', name: 'X', request: 'r', state: 'accepted', createdAt: created })
      for (const { id, who, title, about } of g.items) w.db.insert('svSent', { clientId: p.client.id, sendingId, record: id, who, title, about: JSON.stringify(about) })
    }
    return ready
  }
  const change = (patch: Partial<EmployeeRecord>, from: string) => changeEmployee(w.db, p.client.id, p.employeeId, patch, { validFrom: from })
  /** Calculates a closed month once more, as somebody has to ask for. */
  const correct = (month: string) => void lockRun(w.db, client(), approveRun(w.db, client(), month, { userId: 1, correction: true }).id, 1, true)
  return { ...p, client, items, pay, notices, send, change, correct }
}
const v = (i: SvItem | undefined) => (i!.record as DataRecord).values as Record<string, any>
const sums = (i: SvItem | undefined) => ['abmo', 'svtg', 'lga', 'ega', 'egab', 'pb'].map((f) => v(i)[f])

test('every month the scheme gets days, pay and the whole contribution', () => {
  const p = office()
  p.lock('2027-01')
  p.lock('2027-02', [{ nr: '2000', amount: 6_000_00 }])
  const [january, february] = p.pay('2027-03-01T10:00:00')
  // 4,000.00 x 9.3 % = 372.00, twice.
  expect(sums(january)).toEqual(['202701', 30, 4_000_00, 0, 0, 744_00])
  // Until February the ceiling leaves 2 x 8,850.00 - 8,000.00 = 9,700.00 for the 6,000.00: 10,000.00 x 9.3 % = 930.00, twice.
  expect(sums(february)).toEqual(['202702', 30, 4_000_00, 6_000_00, 6_000_00, 1_860_00])
  expect(v(january)).toMatchObject({ vernr: '05', epnr: stuttgart, bbnrbv: stuttgart, bbnrvu: '12345671', mnrbv: '123450516', mevo: 'G', vemo: '202703', na1: 'Kanzlei Muster' })
  expect([january!.receiver, january!.title]).toEqual(['17625773', 'Beitragserhebung Januar 2027 (Rechtsanwälte: Baden-Württemberg)'])
})

test('pay above the ceiling is named in full, the contribution ends there; a part of a month has its days', () => {
  const p = office({ salary: 10_000_00, start: '2027-01-11' })
  p.lock('2027-01')
  p.lock('2027-02')
  const [january, february] = p.pay('2027-03-01T10:00:00')
  // From the 11th on 21 days: 8,850.00 x 21 / 30 = 6,195.00, times 9.3 % = 576.14 (576.135), twice.
  expect([v(january).svtg, v(january).pb]).toEqual([21, 1_152_28])
  // 8,850.00 x 9.3 % = 823.05, twice.
  expect(sums(february)).toEqual(['202702', 30, 10_000_00, 0, 0, 1_646_10])
})

/** 5,336.00 a month, as in the example of the ABV for short-time work (ABV-Information „Meldungen für Kurzarbeiter“, 1.2). */
test('short-time work: 80 % of the lost pay counts on top, the employer alone bears it (§ 163 Abs. 6, § 168 Abs. 1 Nr. 1a, § 172a SGB VI)', () => {
  const p = office({ salary: 5_336_00, pensionFund: 992_50 })
  // February 2027 has 20 days of 8 hours: 48 of 160 hours are lost.
  const { slip, line } = p.lock('2027-02', [{ nr: '6000', quantity: 48 }])
  // 5,336.00 x 112 / 160 = 3,735.20, lost 1,600.80, 80 % of it 1,280.64.
  // 3,735.20 x 9.3 % = 347.37 for each side, 1,280.64 x 18.6 % = 238.20 for the employer.
  expect([slip.sv.regular, line('9030')!.amount]).toEqual([3_735_20, 347_37 + 238_20])
  const [february] = p.pay('2027-03-01T10:00:00')
  expect([sums(february), v(february).lgaf, february!.gaps]).toEqual([['202702', 30, 3_735_20 + 1_280_64, 0, 0, 2 * 347_37 + 238_20], 0, []])
  // A whole month without work: nothing but assumed pay, 5,336.00 x 80 % x 18.6 % = 794.00.
  p.lock('2027-03', [{ nr: '6000', quantity: 184 }])
  const march = p.pay('2027-04-01T10:00:00').find((i) => i.about.month === '2027-03')
  expect([sums(march), v(march).lgaf]).toEqual([['202703', 30, 4_268_80, 0, 0, 794_00], 1])
  p.send('2027-04-01T10:00:00')
  expect(p.pay('2027-04-02T10:00:00')).toEqual([])
})
test('the assumed pay ends at the ceiling and leaves less room for one-time pay (§ 23a Abs. 3 SGB IV)', () => {
  const p = office({ salary: 9_600_00, pensionFund: 1_646_10 })
  const { line } = p.lock('2027-02', [{ nr: '6000', quantity: 80 }, { nr: '2000', amount: 10_000_00 }])
  // Half of the pay, 4,800.00; 80 % of what is lost below the ceiling of 8,850.00: 3,240.00. That leaves 810.00 for the bonus.
  const [february] = p.pay('2027-03-01T10:00:00')
  expect(sums(february)).toEqual(['202702', 30, 8_040_00, 10_000_00, 810_00, 2 * 521_73 + 602_64]) // 5,610.00 x 9.3 %, 3,240.00 x 18.6 %
  expect(line('9030')!.amount).toBe(521_73 + 602_64)
  // In March the ceiling of two months is 17,700.00, and 8,850.00 of it are used up: 9,600.00 fill the rest.
  const { slip } = p.lock('2027-03', [{ nr: '2000', amount: 5_000_00 }])
  // The unemployment insurance takes no assumed pay: 4,800.00 and the bonus of 810.00 leave 3,240.00 there.
  expect([slip.sv.once.rvAlv, slip.sv.once.alv]).toEqual([0, 3_240_00])
  expect(sums(p.pay('2027-04-01T10:00:00').find((i) => i.about.month === '2027-03'))).toEqual(['202703', 30, 9_600_00, 5_000_00, 0, 1_646_10])
})
test('partial retirement: the difference of § 163 Abs. 5 SGB VI counts on top, paid by the employer', () => {
  const agreement = { ...newPartialRetirement('2027-01-01', '2028-01-01', '2028-12-31', 40), security: 'Bürgschaft', shown: '2027-01-01', sickPension: true }
  const p = office({ birthDate: '1970-06-07', svNumber: null, start: '2020-01-01', salary: 6_000_00, pensionFund: 1_116_00, partialRetirement: agreement })
  const { slip, line } = p.lock('2027-01')
  // 3,000.00 and 80 % of it: 2,400.00. 3,000.00 x 9.3 % = 279.00 for each side, 2,400.00 x 18.6 % = 446.40.
  expect([line('9030')!.amount, slip.partialRetirement!.extraBase, slip.sv.lines.some((l) => l.branch === 'rv')]).toEqual([279_00 + 446_40, 0, false])
  const [january] = p.pay('2027-02-01T10:00:00')
  expect([sums(january), v(january).lgaf, january!.gaps]).toEqual([['202701', 30, 5_400_00, 0, 0, 558_00 + 446_40], 0, []])
})
test('a month with Krankengeld in partial retirement has assumed pay without a single day (ABV-Rundschreiben, 4.3.2.6)', () => {
  const agreement = { ...newPartialRetirement('2027-01-01', '2028-01-01', '2028-12-31', 40), security: 'Bürgschaft', shown: '2027-01-01', sickPension: true }
  const p = office({ birthDate: '1970-06-07', svNumber: null, start: '2020-01-01', salary: 6_000_00, pensionFund: 1_116_00, partialRetirement: agreement })
  // Six weeks of pay end on 14 February: March has nothing but Krankengeld.
  setAbsence(w.db, p.client().id, { employeeId: p.employeeId, kind: 'sick', start: '2027-01-04', end: '2027-04-30' })
  for (const month of ['2027-01', '2027-02']) p.lock(month)
  const { line } = p.lock('2027-03')
  expect(line('9030')!.amount).toBe(446_40)
  const [, february, march] = p.pay('2027-04-01T10:00:00')
  // Half of February: 1,500.00 paid, 80 % of it on top, and 2,400.00 x 14 / 30 for the Krankengeld.
  expect(sums(february)).toEqual(['202702', 14, 1_500_00 + 1_200_00 + 1_120_00, 0, 0, 2 * 139_50 + 431_52])
  expect([sums(march), v(march).lgaf, march!.gaps]).toEqual([['202703', 0, 2_400_00, 0, 0, 446_40], 1, []])
  for (const g of svGroups(w.db, p.client(), p.pay('2027-04-01T10:00:00'), '2027-04-01T10:00:00')) expect(g.findings.filter((f) => f.code !== 'VOSZv44')).toEqual([])
})

test('what is out is not open; a changed month goes out as a whole once more', () => {
  const p = office()
  p.lock('2027-01')
  const first = p.send('2027-01-28T10:00:00').find((i) => i.procedure === 'schemePay')
  expect(p.items('2027-01-29T10:00:00')).toEqual([])
  p.change({ salary: 4_500_00 }, '2027-01-01')
  // A change alone sends nothing, the month has to be calculated again.
  expect(p.pay('2027-02-20T10:00:00')).toEqual([])
  p.lock('2027-02')
  const [again, february] = p.pay('2027-03-01T10:00:00')
  expect(february!.about.month).toBe('2027-02')
  // 4,500.00 x 9.3 % = 418.50, twice.
  expect(sums(again)).toEqual(['202701', 30, 4_500_00, 0, 0, 837_00])
  expect([again!.title.includes('berichtigt'), again!.id === first!.id]).toEqual([true, false])
})

test('one-time pay of January that belongs to December changes December (§ 23a Abs. 4 SGB IV)', () => {
  const p = office({ start: '2026-01-01', salary: 5_000_00, pensionFund: 465_00 }, 2026)
  for (let m = 1; m <= 12; m++) p.lock(`2026-${String(m).padStart(2, '0')}`)
  expect(p.pay('2027-01-02T10:00:00')).toEqual([])
  addFiscalYear(w.db, p.client().id, '2027-01-01')
  // 11,000.00 are more than the 6,375.00 of the health insurance: the bonus counts for December.
  p.lock('2027-01', [{ nr: '2000', amount: 6_000_00 }])
  const [december, january, ...more] = p.pay('2027-01-28T10:00:00')
  expect(more).toEqual([])
  // 5,000.00 x 9.3 % = 465.00 and 6,000.00 x 9.3 % = 558.00, each twice.
  expect(sums(december)).toEqual(['202612', 30, 5_000_00, 6_000_00, 6_000_00, 2_046_00])
  expect(sums(january)).toEqual(['202701', 30, 5_000_00, 0, 0, 930_00])
})

test('a copy of every notice goes along, with the groups of the scheme and its number', () => {
  const p = office()
  p.lock('2027-01')
  const [notice, ...more] = p.notices('2027-01-28T10:00:00')
  expect(more).toEqual([])
  expect(v(notice)).toMatchObject({ vernr: '11', vf: 'DEUEV', epnr: stuttgart, bbnrkk: stuttgart, 'az-kk': '123450516', gd: '10', vsnr: '15070685C108' })
  expect((v(notice).DBME as FieldValues[])[0]).toMatchObject({ zrbg: '2027-01-01', bygr: '1011' })
  // The insurer has got its own already: the copy goes out all the same.
  const row = listNotices(w.db, p.client()).find((n) => n.reason === '10')!
  submitNotice(w.db, p.client(), row.id, { ticket: null, date: '2027-01-28', userId: 1 })
  expect(p.notices('2027-01-28T10:00:00').map((i) => i.id)).toEqual([notice!.id])
  p.send('2027-01-28T10:00:00')
  expect(p.notices('2027-01-29T10:00:00')).toEqual([])
  // Once more for the insurer is not once more for the scheme.
  sendAgain(w.db, p.client().id, row.id)
  expect(p.notices('2027-01-29T10:00:00')).toEqual([])
})

test('two jobs of one member are one report, two people with the same number stay two', () => {
  const p = office()
  const add = (record: Partial<RecordInput>) => createEmployee(w.db, p.client().id, { firstName: 'Kim', lastName: 'Muster', salary: 3_000_00, taxClass: 6, insurer: '67450665', ...lawyer, start: '2027-01-01', pensionFund: 558_00, ...record })
  add({})
  add({ birthDate: '1990-01-01', svNumber: null })
  p.lock('2027-01')
  // 4,000.00 x 9.3 % = 372.00 and 3,000.00 x 9.3 % = 279.00, each twice.
  expect(p.pay('2027-01-28T10:00:00').map(sums)).toEqual([['202701', 30, 7_000_00, 0, 0, 1_302_00], ['202701', 30, 3_000_00, 0, 0, 558_00]])
})

test('another employer has his part of the ceiling (§ 22 Abs. 2 SGB IV); without unemployment insurance the ceiling holds here', () => {
  const shared = office({ salary: 6_000_00, otherJobs: true, jobs: [{ employer: 'Andere GmbH', pay: 6_000_00, start: '2027-01-01' }] })
  shared.lock('2027-01')
  // Both have the same pay: half of 8,850.00 is 4,425.00, times 9.3 % = 411.53 (411.525), twice.
  expect(sums(shared.pay('2027-01-28T10:00:00')[0])).toEqual(['202701', 30, 6_000_00, 0, 0, 823_06])
  const alone = office({ salary: 10_000_00, contributionGroup: '1001' })
  alone.lock('2027-01')
  expect(sums(alone.pay('2027-01-28T10:00:00')[0])).toEqual(['202701', 30, 10_000_00, 0, 0, 1_646_10])
})

test('a record the office refuses waits again, under a new id', () => {
  const p = office()
  p.lock('2027-01')
  const sent = p.send('2027-01-28T10:00:00').find((i) => i.procedure === 'schemePay')!
  const back = `${svLine(sent.record as DataRecord)}DBFEDSBE182 Mitgliedsnummer nicht bekannt`
  expect(importAnswers(w.db, p.client(), readAnswers(latin1Bytes(answerFile('BVAGB', [back]))), 1)).toMatchObject({ added: 1 })
  const [answer] = answerViews(w.db, p.client()).filter((a) => a.state === 'open')
  expect([answer!.who, answer!.facts.at(-1)]).toEqual(['Kim Muster', ['DSBE182', 'Mitgliedsnummer nicht bekannt']])
  const [again] = p.items('2027-02-02T10:00:00')
  expect([again!.about.month, again!.id === sent.id]).toEqual(['2027-01', false])
})

test('a withdrawn notice is withdrawn there too, but only one the scheme has got', () => {
  const run = (copied: boolean) => {
    const p = office({ start: '2027-01-04' })
    p.lock('2027-01')
    const row = listNotices(w.db, p.client()).find((n) => n.reason === '10')!
    submitNotice(w.db, p.client(), row.id, { ticket: null, date: '2027-01-28', userId: 1 })
    const [out] = copied ? p.send('2027-01-28T10:00:00') : []
    p.change({ start: '2027-01-01' }, '2027-01-01')
    p.correct('2027-01')
    return { out, list: p.notices('2027-02-10T10:00:00').map((i) => [i.title.startsWith('Stornierung'), i.about.of ?? null, ((v(i).DBME ?? v(i).DBSO)?.[0] as FieldValues | undefined)?.zrbg ?? null]) }
  }
  const with_ = run(true)
  expect(with_.list.filter(([x]) => x).map(([, of]) => of)).toEqual([with_.out!.id])
  expect(with_.list.filter(([x]) => !x).map(([, , from]) => from)).toEqual(['2027-01-01'])
  expect(run(false).list.map(([x, , from]) => [x, from])).toEqual([[false, '2027-01-01']])
})

test('without a number yet: registration and pay go out with the sign of the scheme, a deregistration waits', () => {
  const p = office({ pensionFundNumber: null, end: '2027-02-28' })
  p.lock('2027-01')
  p.lock('2027-02')
  const list = p.items('2027-03-01T10:00:00')
  expect(list.filter((i) => i.procedure === 'schemePay').map((i) => [v(i).mnrbv, i.gaps])).toEqual([['?0513', []], ['?0513', []]])
  expect(list.filter((i) => i.procedure === 'schemeNotices').map((i) => [v(i).gd, i.gaps]).sort()).toEqual([['10', []], ['30', ['Mitgliedsnummer beim Versorgungswerk']]])
  // The number of another scheme.
  p.change({ pensionFundNumber: '12345 0526' }, '2027-02-01')
  expect(p.pay('2027-03-01T10:00:00')[0]!.gaps).toEqual(['Mitgliedsnummer passt nicht zum Versorgungswerk: Vor der letzten Ziffer steht darin die 051'])
})

test('nobody has said which scheme: one line asks for it, and nothing goes out before 2027', () => {
  const p = office({ pensionFundOffice: null })
  p.lock('2027-01')
  expect(p.items('2027-02-01T10:00:00').map((i) => [i.title, i.gaps])).toEqual([['Meldungen an das Versorgungswerk', ['Versorgungswerk (Mitarbeiter, Sozialversicherung)']]])
  expect(p.items('2026-12-30T10:00:00')).toEqual([])
})

test('another scheme after a correction: the first gets the month back with nothing in it', () => {
  const p = office()
  p.lock('2027-01')
  p.send('2027-01-28T10:00:00')
  p.change({ pensionFundOffice: munich, pensionFundNumber: '12345 0526' }, '2027-01-01')
  const list = p.pay('2027-02-10T10:00:00')
  expect(list.map((i) => [v(i).bbnrbv, v(i).epnr, v(i).mnrbv, ...sums(i)])).toEqual([
    [munich, munich, '123450526', '202701', 30, 4_000_00, 0, 0, 744_00],
    [stuttgart, stuttgart, '123450516', '202701', 0, 0, 0, 0, 0],
  ])
  p.send('2027-02-10T10:00:00')
  expect(p.pay('2027-02-11T10:00:00')).toEqual([])
  // And back again: both get what counts now.
  p.change({ pensionFundOffice: stuttgart, pensionFundNumber: '12345 0516' }, '2027-01-01')
  expect(p.pay('2027-02-12T10:00:00').map((i) => [v(i).bbnrbv, v(i).pb])).toEqual([[stuttgart, 744_00], [munich, 0]])
})
