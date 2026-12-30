/**
 * Certificates for the Bundesagentur für Arbeit. Expected values: Verfahrensbeschreibung BEA of 01.09.2026 (ASCII 4.6), examples of the
 * sections DBEN, DBFZ, DBKE, DBNE and DBNB; § 312 and § 313 SGB III; § 150 Abs. 3 SGB III.
 */
import { beforeAll, describe, expect, test } from 'bun:test'
import { type AgencyMonth, gapsOf, payPeriods, reported } from '../../src/core/payroll/agencyPay.ts'
import type { FieldValues } from '../../src/core/payroll/recordFormat.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { checkSvFile } from '../../src/core/payroll/svRecords.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { weeksOf } from '../../src/server/modules/payroll/requestAgency.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { addDays, type IsoDate, weekday } from '../../src/core/dates.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

const workdays = (from: IsoDate, to: IsoDate) => {
  const list: IsoDate[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) if (weekday(d) < 6) list.push(d)
  return list
}
const month = (from: IsoDate, to: IsoDate, regular: number, paid: IsoDate[], settled = to): AgencyMonth => ({ month: from.slice(0, 7), from, to, pay: { regular, once: 0, other: null }, settled, paid })

describe('months with an interruption', () => {
  test('sick pay from 16 January: the first half counts only when it was settled by then', () => {
    const gaps = [{ kind: 1, start: '2025-01-16', end: '2025-01-31' }]
    const paid = workdays('2025-01-01', '2025-01-15')
    expect(payPeriods([month('2025-01-01', '2025-01-31', 1_500_00, paid)], gaps)).toEqual([])
    expect(payPeriods([month('2025-01-01', '2025-01-31', 1_500_00, paid, '2025-01-15')], gaps)).toMatchObject([{ from: '2025-01-01', to: '2025-01-15', regular: 1_500_00 }])
  })
  test('unpaid leave of up to a month does not split the month', () => {
    const paid = [...workdays('2025-01-01', '2025-01-15'), ...workdays('2025-01-21', '2025-01-31')]
    expect(payPeriods([month('2025-01-01', '2025-01-31', 2_600_00, paid)], [{ kind: 9, start: '2025-01-16', end: '2025-01-20' }])).toMatchObject([{ from: '2025-01-01', to: '2025-01-31', regular: 2_600_00 }])
  })
  test('unpaid leave from 16 January to 20 February ends the job on 15 February', () => {
    const all = payPeriods([month('2025-01-01', '2025-01-31', 1_500_00, workdays('2025-01-01', '2025-01-15')), month('2025-02-01', '2025-02-28', 900_00, workdays('2025-02-21', '2025-02-28'))], [{ kind: 9, start: '2025-01-16', end: '2025-02-20' }])
    expect(reported(all, '2025-06-30', false).map((p) => [p.from, p.to, p.regular])).toEqual([['2025-01-01', '2025-01-31', 1_500_00], ['2025-02-01', '2025-02-15', 0], ['2025-02-21', '2025-02-28', 900_00]])
  })
  test('fewer than 150 days with pay in a year: 24 months count (§ 150 Abs. 3 SGB III)', () => {
    const list = ['2024-09', '2024-10', '2025-08', '2025-09', '2025-10', '2025-11'].map((m) => month(`${m}-01`, addDays(`${m}-01`, 27), 1_000_00, workdays(`${m}-01`, addDays(`${m}-01`, 27))))
    const all = payPeriods(list, [])
    // Four months of 28 days are 112 days.
    expect(reported(all, '2025-12-31', false).length).toBe(6)
    // From January to November there would be 150 days and more.
    const more = payPeriods([...list, ...['2025-05', '2025-06'].map((m) => month(`${m}-01`, addDays(`${m}-01`, 27), 1_000_00, []))], [])
    expect(reported(more, '2025-12-31', false).length).toBe(6)
    expect(reported(more, '2025-12-31', true).length).toBe(8)
  })
  test('absences without pay follow each other without overlap', () => {
    const list = [{ id: 1, kind: 'sick', start: '2026-03-02', end: '2026-05-31' }, { id: 2, kind: 'vacation', start: '2026-07-01', end: '2026-07-10' }, { id: 3, kind: 'unpaid', start: '2026-05-20', end: '2026-06-03' }] as const
    expect(gapsOf([...list], new Map([[1, '2026-04-13']]), null)).toEqual([{ kind: 1, start: '2026-04-13', end: '2026-05-31' }, { kind: 9, start: '2026-06-01', end: '2026-06-03' }])
    expect(gapsOf([list[0]], new Map([[1, '2026-04-13']]), '2026-05-11')).toEqual([{ kind: 1, start: '2026-04-13', end: '2026-05-10' }, { kind: 11, start: '2026-05-11', end: null }])
  })
})
test('weeks of a month run from Monday to Sunday and end with the month', () => {
  expect(weeksOf('2022-06')[0]).toEqual({ from: '2022-06-01', to: '2022-06-05' })
  expect(weeksOf('2026-08').map((w) => w.from)).toEqual(['2026-08-01', '2026-08-03', '2026-08-10', '2026-08-17', '2026-08-24', '2026-08-31'])
})

let w: World
beforeAll(async () => void (w = await world()))
const make = (record: Partial<RecordInput> = {}) => {
  const p = person(w.db, { record: { svNumber: '15070685C108', birthDate: '1985-06-07', sex: 'w', activityKey: '714022112', street: 'Hauptstr. 12 a', zip: '70173', city: 'Stuttgart', ...record }, settings: { companyNumber: '12345671', since: '2026-01' } })
  w.db.update('clients', p.client.id, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  /** Saves the certificate, writes the file and reads it back by its positions. */
  const written = async (kind: string, start: string, end: string, data: Record<string, string | number | boolean | null>) => {
    await w.call('payroll.saveRequest', { clientId: p.client.id, employeeId: p.employeeId, kind, start, end, data })
    const { groups, waiting } = await w.call('payroll.svFiles', { clientId: p.client.id, month: start.slice(0, 7) })
    expect(waiting.filter((x: { what: string }) => x.what.includes('BEA'))).toEqual([])
    expect(groups.find((g: { procedure: string }) => g.procedure === 'agency').findings).toEqual([])
    const id = await w.call('payroll.writeSvFile', { clientId: p.client.id, month: start.slice(0, 7), procedure: 'agency', receiver: '76665732' })
    const text = w.db.value<string>('SELECT text FROM payFiles WHERE id = ?', [id])!
    expect(text.slice(0, 9)).toBe('VOSZAGTBA')
    return checkSvFile(text, '2030-01-01').records.at(-2)!.values
  }
  return { ...p, written }
}
const only = (v: FieldValues, name: string) => (v[name] as FieldValues[])[0]!
const all = (v: FieldValues, name: string) => v[name] as FieldValues[]
const lock = (p: ReturnType<typeof make>, from: number, to: number) => {
  for (let m = from; m <= to; m++) p.lock(`2026-${String(m).padStart(2, '0')}`, m === 11 ? [{ nr: '2000', amount: 4_000_00 }] : [])
}

describe('Arbeitsbescheinigung', () => {
  const employer = { endedBy: '1', givenOn: '2026-10-28', delivered: '1', lawsuit: 'N', social: 'J', notice: 2, noticeUnit: '4', noticeTo: '3', limited: 'N', settled: true, written: true, offer: false, conduct: false }
  test('dismissed by the employer, with sick pay in spring and a severance pay', async () => {
    const p = make({ start: '2024-02-01', end: '2026-12-31', endReason: 'employer', childAllowance: 0.5 })
    setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2026-03-02', end: '2026-05-31' })
    lock(p, 1, 12)
    const v = await p.written('work', '2026-12-31', '2026-12-31', { ...employer, benefits: 'J', severance: 'J', severancePay: 6_000_00, paidOn: 'N', vacationPaid: 'N', earlyRetirement: 'N' })
    expect(v).toMatchObject({ ke: 'DSAB', bbnrvu: '12345671', avbeg: '20240201', mmsa: 'J', mmsb: '00' })
    // Six weeks from 2 March: pay until 12 April; that part of April was not settled when the sick pay began.
    expect(all(v, 'DBEN').map((x) => String(x.monatbeg).slice(4))).toEqual(['0101', '0201', '0301', '0601', '0701', '0801', '0901', '1001', '1101', '1201'])
    expect(all(v, 'DBEN').at(-2)).toMatchObject({ svbreglf: '0000400000', svbrege: '0000400000', fibr: '0000000000', fibgr: '0', mia: 'N' })
    expect(all(v, 'DBFZ')).toMatchObject([{ fehlbeg: '20260413', fehlart: '01', fehlend: '20260531' }])
    expect(only(v, 'DBSE')).toMatchObject({ stkl: '1', kindfrb: '005', aestedatbeg: '00000000' })
    expect(only(v, 'DBAZ')).toMatchObject({ azwoech: '4000', azvg: '0000', azaegr: '00' })
    // From 1 February 2024 to 31 December 2026: two full years.
    expect(only(v, 'DBKE')).toMatchObject({ avend: '20261231', bvend: '20261231', avbfr: 'N', avkueam: '20261028', avletztrl: '202612', avkuedu: '1', avkuesch: 'J', saw: 'J', kf: '002', kfze: '4', kfbz: '3', avenlz: 'J', abf: 'J', abfhoe: '0000600000', betzu: '02', avenuag: 'N' })
  })
  test('the last month was still open, less work since June, vacation paid out', async () => {
    const p = make({ start: '2026-01-01', end: '2026-10-31' })
    await w.call('payroll.changePerson', { clientId: p.client.id, id: p.employeeId, validFrom: '2026-06-01', patch: { week: [6, 6, 6, 6, 6, 0, 0], salary: 3_000_00, taxClass: 3 } })
    lock(p, 1, 9)
    p.lock('2026-10', [{ nr: '2060', amount: 700_00 }])
    const v = await p.written('work', '2026-10-31', '2026-10-31', { endedBy: '2', givenOn: '2026-09-30', notice: 4, noticeUnit: '3', noticeTo: '7', limited: 'N', settled: false, benefits: 'J', severance: 'N', paidOn: 'N', vacationPaid: 'J', vacationUntil: '2026-11-06', earlyRetirement: 'N' })
    expect(all(v, 'DBEN').length).toBe(9)
    expect(only(v, 'DBKE')).toMatchObject({ avletztrl: '202609', avkuedu: '2', avkuesch: '', avenuag: 'J', bvenur: '20261106' })
    // Full time to part time: key 5.
    expect(all(v, 'DBAZ')).toMatchObject([{ azwoech: '4000', azvg: '0000', azaegr: '00' }, { azwoech: '3000', azvg: '4000', azaegr: '05', azaebeg: '20260601' }])
    expect(all(v, 'DBSE')).toMatchObject([{ stkl: '1', aestedatbeg: '00000000' }, { stkl: '3', aestedatbeg: '20260601' }])
  })
  test('sick pay used up: the job goes on on paper, the certificate has no end date', async () => {
    const p = make({ start: '2024-02-01' })
    lock(p, 1, 1)
    setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2026-02-02', end: '2027-12-31' })
    lock(p, 2, 3)
    const v = await p.written('work', '2026-03-15', '2026-03-15', { exhausted: '2026-12-01', limited: 'N', benefits: 'N' })
    // Paid until 15 March, sick pay until 30 November, then nothing.
    expect(all(v, 'DBFZ')).toMatchObject([{ fehlbeg: '20260316', fehlart: '01', fehlend: '20261130' }, { fehlbeg: '20261201', fehlart: '11', fehlend: '00000000' }])
    expect(only(v, 'DBKE')).toMatchObject({ avend: '00000000', bvend: '20260315' })
    expect(all(v, 'DBEN').map((x) => x.monatbeg)).toEqual(['20260101', '20260201'])
  })
  test('between 603.01 and 2,000 euros: reduced base and the real pay beside it (key 1)', async () => {
    const p = make({ salary: 1_200_00, end: '2026-02-28' })
    const { slip } = p.lock('2026-01')
    p.lock('2026-02')
    const v = await p.written('work', '2026-02-28', '2026-02-28', { ...employer, givenOn: '2025-12-20', benefits: 'N' })
    const base = slip.sv.lines.find((l) => l.branch === 'alv')!.basis
    expect(base).toBeLessThan(1_200_00)
    expect(only(v, 'DBEN')).toMatchObject({ svbreglf: String(base).padStart(10, '0'), fibr: '0000120000', fibgr: '1' })
  })
})

describe('Nebeneinkommen', () => {
  test('a minijob: no gross pay, the net pay and the hours of each week', async () => {
    const p = make({ salary: 300_00, personGroup: '109', contributionGroup: '6100', week: [0, 0, 2, 2, 2, 0, 0], taxMode: 'flat2' })
    p.lock('2026-07')
    const v = await p.written('sideIncome', '2026-07-01', '2026-07-31', { same: true, low: false, voluntary: false, helper: false })
    // July 2026 begins on a Wednesday. 300.00 less 3.6 percent for the pension insurance.
    expect(only(v, 'DBNE')).toMatchObject({ monatbeg: '20260701', monatend: '20260731', svbreglf: '0000000000', nettolfd: '0000028920', azwoech: '0600', bvunfort: 'J', bvunfortu: 'N', mifa: 'N' })
    expect(only(v, 'DBNB')).toMatchObject({ stu1kw: '0600', stu2kw: '0600', stu5kw: '0600', stu6kw: '0000' })
    expect(only(v, 'DBSA')).toMatchObject({ bygra: '6100', persgra: '000', knapprv: '' })
  })
})
