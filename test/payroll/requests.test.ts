/**
 * Certificates for insurers and offices. Rules and examples: Verfahrensbeschreibung EEL (§ 107 SGB IV) 13.4 of 24 November 2026 and
 * its examples of 24 November 2025; joint principles on several jobs of 12 November 2014, no. 13; § 11b and § 12 Abs. 5 DEÜV;
 * Verfahrensbeschreibung A1 (§ 106 SGB IV) 2.1 of 15 January 2026.
 */
import { beforeAll, describe, expect, test } from 'bun:test'
import { insurerRates } from '../../src/core/payroll/params.ts'
import type { RequestKindName } from '../../src/core/payroll/requestKinds.ts'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { listNotices, refreshNotices } from '../../src/server/modules/payroll/notices.ts'
import type { Request } from '../../src/server/modules/payroll/requests.ts'
import { addMovement, changeEmployee, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const make = (record: Partial<RecordInput>, settings = {}) => {
  const p = person(w.db, { record, settings: { partial: 'calendar', companyNumber: '15519997', ...settings } })
  const sheet = async (kind: RequestKindName, start: string, end: string, data: Record<string, string | number | boolean | null> = {}) => {
    const id = await w.call('payroll.saveRequest', { clientId: p.client.id, employeeId: p.employeeId, kind, start, end, data })
    const row = (await w.call('payroll.requests', { clientId: p.client.id })).rows.find((r: Request) => r.id === id)! as Request
    const cells = (label: string) => row.tables.flatMap((t) => t.rows.filter(([l]) => l === label).flatMap(([, ...v]) => v))
    return { ...row, id, value: (label: string) => row.fields.find(([l]) => l === label)?.[1], cells }
  }
  return { ...p, sheet }
}
const sick = (p: ReturnType<typeof make>, start: string, end: string) => setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start, end })

describe('01 Krankengeld', () => {
  test('example 3.1: 2,000 a month, sick from 3 May, one-time pay of 2,000', async () => {
    const p = make({ salary: 2_000_00, start: '2026-02-01' })
    p.lock('2026-02', [{ nr: '2000', amount: 2_000_00 }])
    p.lock('2026-03')
    const { slip } = p.lock('2026-04')
    sick(p, '2026-05-03', '2026-08-31')
    const s = await p.sheet('sick', '2026-05-03', '2026-08-31', { workedFirstDay: false, payType: '2' })
    expect(s.value('Entgelt fortgezahlt bis')).toBe('13.06.2026')
    expect([s.cells('Beginn')[0], s.cells('Ende')[0]]).toEqual(['01.04.2026', '30.04.2026'])
    expect(s.cells('Laufendes SV-Brutto')).toEqual(['2.000,00 €'])
    expect(slip.net).toBeLessThan(1_600_00)
    expect(s.cells('Netto daraus')).toEqual([euro(slip.net)])
    for (const branch of ['Krankenversicherung', 'Rentenversicherung', 'Arbeitslosenversicherung']) expect(s.value(`Einmalzahlungen in zwölf Monaten, ${branch}`)).toBe('2.000,00 €')
    expect(s.gaps).toEqual([])
  })
  test('conversion and one-time pay do not count: gross and net as without them, and the converted pay apart', async () => {
    const plain = make({ salary: 3_000_00 }).lock('2026-04').slip
    const p = make({ salary: 3_000_00 })
    await w.call('payroll.savePlan', { clientId: p.client.id, row: { employeeId: p.employeeId, kind: 'insurance', provider: 'Muster Leben', contract: '1', employee: 100_00, employer: 15_00, start: '2026-03-01', end: null, iban: null, bic: null } })
    p.lock('2026-03')
    p.lock('2026-04', [{ nr: '2000', amount: 500_00 }])
    sick(p, '2026-05-03', '2026-08-31')
    const s = await p.sheet('sick', '2026-05-03', '2026-08-31', { payType: '2' })
    expect(s.cells('Laufendes SV-Brutto')).toEqual(['3.000,00 €'])
    expect(s.cells('Netto daraus')).toEqual([euro(plain.net)])
    expect(s.value('Beitragsfrei umgewandelt in zwölf Monaten')).toBe('200,00 €')
  })
  test('Übergangsbereich: net with ordinary contributions (3.5.6)', async () => {
    const p = make({ salary: 1_200_00 })
    const { slip } = p.lock('2026-04')
    expect(slip.sv.midijob).toBe(true)
    sick(p, '2026-05-03', '2026-08-31')
    const s = await p.sheet('sick', '2026-05-03', '2026-08-31', { payType: '2' })
    // KV 7.3, half the additional rate, RV 9.3, ALV 1.3, PV 1.8 + 0.6 without children; no wage tax.
    const extra = insurerRates('67450665', '2026-04-30')!.supplement
    expect(slip.tax.regular.wage).toBe(0)
    expect(s.cells('Netto daraus')).toEqual([euro(1_200_00 - 87_60 - Math.round(1_200 * extra / 2) - 111_60 - 15_60 - 28_80)])
  })
  test('hourly pay: hours of the month, weekly hours and overtime of three months', async () => {
    const p = make({ payKind: 'hourly', salary: 20_00, week: [8, 8, 8, 8, 8, 0, 0] })
    for (const [month, over] of [['2026-02', 4], ['2026-03', 0], ['2026-04', 6]] as const) p.lock(month, [{ nr: '1010', quantity: 160 }, ...(over ? [{ nr: '1100', quantity: over }] : [])])
    sick(p, '2026-05-04', '2026-08-31')
    const s = await p.sheet('sick', '2026-05-04', '2026-08-31', { payType: '1' })
    expect(s.cells('Bezahlte Stunden')[0]).toBe('166')
    expect(s.cells('Davon Mehrarbeit')).toEqual(['6', '0', '4'])
    expect(s.value('Wöchentliche Arbeitszeit')).toBe('40 Stunden')
    // Pay is reported for the last month only.
    expect(s.cells('Laufendes SV-Brutto')).toEqual(['3.320,00 €'])
  })
  test('pay above the agreed salary in all three months: agreed pay and three periods', async () => {
    const p = make({ salary: 3_000_00 })
    for (const month of ['2026-02', '2026-03', '2026-04']) p.lock(month, [{ nr: '1100', amount: 200_00 }])
    sick(p, '2026-05-04', '2026-08-31')
    const s = await p.sheet('sick', '2026-05-04', '2026-08-31', { payType: '2' })
    expect(s.value('Vereinbartes Brutto im Monat')).toBe('3.000,00 €')
    expect(s.cells('Laufendes SV-Brutto')).toEqual(['3.200,00 €', '3.200,00 €', '3.200,00 €'])
  })
  test('a month fully without pay is skipped (3.2.1.4), and without a settled month something is missing', async () => {
    const p = make({ salary: 3_000_00 })
    setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'unpaid', start: '2026-04-01', end: '2026-04-30' })
    p.lock('2026-03')
    p.lock('2026-04')
    sick(p, '2026-05-04', '2026-08-31')
    expect((await p.sheet('sick', '2026-05-04', '2026-08-31', { payType: '2' })).cells('Beginn')[0]).toBe('01.03.2026')
    const fresh = make({ salary: 3_000_00 })
    sick(fresh, '2026-05-04', '2026-08-31')
    expect((await fresh.sheet('sick', '2026-05-04', '2026-08-31', { payType: '2' })).gaps.join()).toContain('Abgerechneter Monat')
  })
})

describe('02 Kinderkrankengeld', () => {
  const child = (p: ReturnType<typeof make>, start: string, end: string) => setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'childSick', start, end })
  test('example 4.1: 3,000 a month, three days in June', async () => {
    const [full, less] = [make({ salary: 3_000_00 }).lock('2026-06').slip.net, make({ salary: 2_700_00 }).lock('2026-06').slip.net]
    const p = make({ salary: 3_000_00, parent: true, children: [{ name: 'A', birthDate: '2018-01-01' }, { name: 'B', birthDate: '2020-01-01' }] })
    child(p, '2026-06-01', '2026-06-03')
    p.lock('2026-06')
    const s = await p.sheet('childSick', '2026-06-01', '2026-06-03', { workedFirstDay: false, paidLeave: '3', paidDaysYear: 0 })
    expect(s.value('Arbeitstage')).toBe('3')
    expect(s.value('Ausgefallenes Brutto')).toBe('300,00 €')
    expect(s.value('Kinder unter 25')).toBe('2')
    expect(s.value('Einmalzahlungen in zwölf Monaten')).toBe('Nein')
    // Same person without children: net of 3,000 less net of 2,700.
    const plain = make({ salary: 3_000_00 })
    child(plain, '2026-06-01', '2026-06-03')
    plain.lock('2026-06')
    expect((await plain.sheet('childSick', '2026-06-01', '2026-06-03', { paidLeave: '3' })).value('Ausgefallenes Netto')).toBe(euro(full - less))
  })
  test('two times in one month: the loss is shared by calendar days (4 and 5 of 9)', async () => {
    const p = make({ salary: 3_000_00 })
    child(p, '2026-06-01', '2026-06-04')
    child(p, '2026-06-15', '2026-06-19')
    p.lock('2026-06')
    expect((await p.sheet('childSick', '2026-06-01', '2026-06-04', { paidLeave: '3' })).value('Ausgefallenes Brutto')).toBe('400,00 €')
    expect((await p.sheet('childSick', '2026-06-15', '2026-06-19', { paidLeave: '3' })).value('Ausgefallenes Brutto')).toBe('500,00 €')
  })
})

describe('03 Mutterschaftsgeld', () => {
  test('net above 390 in every month: only the statement', async () => {
    const p = make({ salary: 2_000_00, sex: 'w' })
    for (const month of ['2026-04', '2026-05', '2026-06']) p.lock(month)
    setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'maternity', start: '2026-07-10', end: '2026-10-16' })
    const s = await p.sheet('maternity', '2026-07-10', '2026-10-16', { payType: '2' })
    expect(s.value('Netto in drei Monaten regelmäßig über 390 €')).toBe('Ja')
    expect(s.tables).toEqual([])
  })
  test('a small job: the three months with days and net', async () => {
    const p = make({ salary: 380_00, sex: 'w', kind: 'minijob', personGroup: '109', contributionGroup: '6500', taxMode: 'flat2' })
    for (const month of ['2026-04', '2026-05', '2026-06']) p.lock(month)
    const s = await p.sheet('maternity', '2026-07-10', '2026-10-16', { payType: '2' })
    expect(s.value('Netto in drei Monaten regelmäßig über 390 €')).toBe('Nein')
    expect(s.cells('Netto')).toEqual(['380,00 €', '380,00 €', '380,00 €'])
  })
})

test('58 GKV-Monatsmeldung: every month the insurer asked for, up to the ceilings, corrected when the pay changes (GemRS 1.1.5, § 11b DEÜV)', async () => {
  const p = make({ salary: 6_500_00, otherJobs: true, jobs: [{ employer: 'Andere GmbH', pay: 3_000_00, start: '2024-01-01' }] })
  expect(p.lock('2026-07').slip.sv.counted.kv).toBeLessThan(5_812_50)
  await w.call('payroll.saveRequest', { clientId: p.client.id, employeeId: p.employeeId, kind: 'multi', start: '2026-07-01', end: '2026-08-31', data: { asked: '2026-09-01' } })
  const months = () => (refreshNotices(w.db, p.client), listNotices(w.db, p.client).filter((n) => n.reason === '58').sort((a, b) => a.id - b.id))
  const value = (n: { fields: [string, string][] }, label: string) => n.fields.find(([k]) => k === label)?.[1]
  // August is not paid yet. Six weeks after the request: 13 October.
  const [july] = months()
  expect([months().length, july!.start, july!.due]).toEqual([1, '2026-07-01', '2026-10-13'])
  expect(['SV-Tage', 'Laufendes Entgelt, Kranken- und Pflegeversicherung', 'Laufendes Entgelt, Rentenversicherung', 'Einmalzahlung'].map((k) => value(july!, k))).toEqual(['30', '5.812,50 €', '6.500,00 €', '0,00 €'])
  // The certificates do not list it any more.
  expect((await w.call('payroll.requests', { clientId: p.client.id })).rows).toEqual([])
  w.db.update('payNotices', july!.id, { state: 'submitted', submittedAt: '2026-09-10' })
  p.lock('2026-08', [{ nr: '2030', amount: 1_000_00 }])
  expect(months().map((n) => [n.state, value(n, 'Einmalzahlung')])).toEqual([['submitted', '0,00 €'], ['open', '1.000,00 €']])
  await expect(w.call('payroll.removeAsked', { clientId: p.client.id, noticeId: months()[1]!.id })).rejects.toThrow('schon abgegeben')
  changeEmployee(w.db, p.client.id, p.employeeId, { salary: 7_000_00 }, { validFrom: '2026-07-01' })
  p.lock('2026-09')
  expect(months().filter((n) => n.start === '2026-07-01').map((n) => [n.state, n.cancels !== null, value(n, 'Laufendes Entgelt, Rentenversicherung')])).toEqual([['replaced', false, '6.500,00 €'], ['open', true, '6.500,00 €'], ['open', false, '7.000,00 €']])
})

test('57 Gesonderte Meldung: pay so far, the yearly notice reports the rest (§ 194 SGB VI, § 12 Abs. 5 DEÜV)', async () => {
  const p = make({ salary: 4_000_00 }, { since: '2026-08' })
  for (const m of ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12']) p.lock(m)
  await w.call('payroll.saveRequest', { clientId: p.client.id, employeeId: p.employeeId, kind: 'pension', start: '2026-10-31', end: '2026-10-31', data: {} })
  refreshNotices(w.db, p.client)
  const pay = (reason: string) => listNotices(w.db, p.client).filter((n) => n.reason === reason).map((n) => [n.fields.find(([k]) => k === 'Zeitraum')?.[1], n.fields.find(([k]) => k === 'Beitragspflichtiges Bruttoentgelt')?.[1]])
  expect(pay('57')).toEqual([['01.01.2026 bis 31.10.2026', '12000 EUR']])
  expect(pay('50')).toEqual([['01.11.2026 bis 31.12.2026', '8000 EUR']])
  // Not needed after all: the yearly notice covers the whole time again.
  await w.call('payroll.removeAsked', { clientId: p.client.id, noticeId: listNotices(w.db, p.client).find((n) => n.reason === '57')!.id })
  refreshNotices(w.db, p.client)
  expect(pay('57')).toEqual([])
  expect(pay('50')).toEqual([['01.01.2026 bis 31.12.2026', '20000 EUR']])
})

test('pay data for Elterngeld: regular and one-time contributions apart', async () => {
  const p = make({ salary: 3_000_00 })
  p.lock('2026-04')
  p.lock('2026-05', [{ nr: '2000', amount: 1_000_00 }])
  const s = await p.sheet('parental', '2026-04-01', '2026-05-31')
  expect(s.cells('SV-Brutto laufend')).toEqual(['3.000,00 €', '3.000,00 €'])
  expect(s.cells('SV-Brutto einmalig')).toEqual(['0,00 €', '1.000,00 €'])
  expect(s.cells('Rentenversicherung laufend, Anteil Mitarbeiter')).toEqual(['279,00 €', '279,00 €'])
  expect(s.cells('Rentenversicherung einmalig, Anteil Mitarbeiter')).toEqual(['0,00 €', '93,00 €'])
})

describe('A1', () => {
  const home = { svNumber: '15070649C103', street: 'Lindenweg 4', zip: '70173', city: 'Stuttgart' }
  const data = { country: 'FR', activity: '26222', noFixed: false, place: 'Chantier Nord', zip: '69001', city: 'Lyon', earlier: false, leased: false, replaces: false, insuredBefore: true, bound: true, turnover: true, staff: true, legalForm: '1', sector: '6' }
  test('complete answers have no gaps, missing ones are named', async () => {
    const p = make(home)
    expect(await p.sheet('a1', '2027-01-04', '2027-03-31', data)).toMatchObject({ gaps: [], warnings: [] })
    expect((await p.sheet('a1', '2027-01-04', '2027-03-31', { ...data, city: '' })).gaps).toEqual(['Ort'])
  })
  test('what leads to a refusal is said before (reasons 11, 51 to 57)', async () => {
    const p = make({ ...home, nationality: 'TR' })
    const warnings = async (o: object, end = '2027-03-31') => (await p.sheet('a1', '2027-01-04', end, { ...data, ...o })).warnings.join(' ')
    expect(await warnings({}, '2029-01-04')).toContain('24 Monate')
    expect(await warnings({}, '2029-01-03')).not.toContain('24 Monate')
    expect(await warnings({ leased: true })).toContain('überlassen')
    expect(await warnings({ turnover: false })).toBe('')
    expect(await warnings({ turnover: false, staff: false })).toContain('25 %')
    expect(await warnings({ country: 'CH' })).toContain('Staatsangehörigkeit')
    expect(await warnings({ country: 'FR' })).toBe('')
  })
})

test('suggestions from absences, gone once the sheet exists; a submitted sheet keeps its figures', async () => {
  const p = make({ salary: 3_000_00, start: '2026-03-01' })
  p.lock('2026-03')
  p.lock('2026-04')
  sick(p, '2026-05-04', '2026-08-31')
  const list = () => w.call('payroll.requests', { clientId: p.client.id })
  expect((await list()).suggestions).toMatchObject([{ kind: 'sick', start: '2026-05-04' }])
  const s = await p.sheet('sick', '2026-05-04', '2026-08-31', { payType: '2', workedFirstDay: false })
  expect((await list()).suggestions).toEqual([])
  await w.call('payroll.submitRequests', { clientId: p.client.id, ids: [s.id], date: '2026-06-20', ticket: 'T1' })
  addMovement(w.db, p.client.id, { employeeId: p.employeeId, month: '2026-04', nr: '1100', amount: 500_00 })
  p.lock('2026-05')
  expect((await list()).rows.find((r: Request) => r.id === s.id)).toMatchObject({ state: 'submitted', ticket: 'T1', tables: s.tables })
  expect(w.call('payroll.removeRequest', { clientId: p.client.id, id: s.id })).rejects.toThrow()
})

const euro = (cents: number) => `${(cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })} €`
