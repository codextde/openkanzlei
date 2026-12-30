/** Certificates for a sick child and for the Mutterschaftsgeld: Verfahrensbeschreibung EEL 13.4, 3.9 and 3.11; § 45 SGB V, § 616 BGB, §§ 20, 21 MuSchG. */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import { changeEmployee } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { eelPerson, only } from './eel.ts'

let w: World
beforeAll(async () => {
  setSystemTime(new Date('2026-07-01T09:00:00Z'))
  w = await world()
})
afterAll(() => void setSystemTime())
const make = (...a: Parameters<typeof eelPerson> extends [World, ...infer R] ? R : never) => eelPerson(w, ...a)

describe('02 Kinderkrankengeld', () => {
  test('days the firm pays in full: the pay goes on, and the certificate is due all the same (reason 4)', async () => {
    const p = make({ parent: true })
    for (const m of ['2026-01', '2026-02']) p.lock(m)
    p.absence('childSick', '2026-03-02', '2026-03-04', { paidUntil: '2026-03-04' })
    expect(p.lock('2026-03').slip.sv.regular).toBe(3_000_00)
    expect((await p.page()).suggestions).toMatchObject([{ kind: 'childSick', start: '2026-03-02' }])
    const s = await p.sheet('childSick', '2026-03-02', '2026-03-04', { workedFirstDay: false, paidLeave: '4', paidDaysYear: 0 })
    expect(s.gaps).toEqual([])
    expect((await p.group('2026-03'))!.findings).toEqual([])
    expect(only((await p.written('2026-03'))[0]!, 'DBFR')).toMatchObject({ keinefreist: '4', tage: '03', begrzfreist: '03', 'bezfreist-vom': '20260302', 'bezfreist-bis': '20260304', freistbrutto: '00000000' })
  })
  test('paid for the first two of five days: those are named, the pay of the other three is lost', async () => {
    const p = make({ parent: true })
    for (const m of ['2026-01', '2026-02']) p.lock(m)
    p.absence('childSick', '2026-03-02', '2026-03-06', { paidUntil: '2026-03-03' })
    p.lock('2026-03')
    const s = await p.sheet('childSick', '2026-03-02', '2026-03-06', { workedFirstDay: false, paidLeave: '0', paidDaysYear: 0 })
    // March 2026 has 22 working days: 3,000 × 3 / 22.
    expect([s.gaps, s.value('Bezahlte Arbeitstage im Zeitraum'), s.value('Ausgefallenes Brutto')]).toEqual([[], '2', '409,09 €'])
  })
  test('a first day that was worked and paid is no day off', async () => {
    const p = make({ parent: true })
    for (const m of ['2026-01', '2026-02']) p.lock(m)
    p.absence('childSick', '2026-03-02', '2026-03-04')
    p.lock('2026-03')
    const days = async (workedFirstDay: boolean) => (await p.sheet('childSick', '2026-03-02', '2026-03-04', { workedFirstDay, paidLeave: '3', paidDaysYear: 0 })).value('Arbeitstage')
    expect([await days(false), await days(true)]).toEqual(['3', '2'])
  })
  test('paid days before in the year: from the absences of the same child, otherwise somebody has to say it', async () => {
    const p = make({ parent: true })
    p.absence('childSick', '2026-01-12', '2026-01-13', { paidUntil: '2026-01-13', sameRef: 'child:1' })
    p.absence('childSick', '2026-02-09', '2026-02-09', { paidUntil: '2026-02-09', sameRef: 'child:2' })
    p.absence('childSick', '2026-03-02', '2026-03-04', { sameRef: 'child:1' })
    for (const m of ['2026-01', '2026-02', '2026-03']) p.lock(m)
    const s = await p.sheet('childSick', '2026-03-02', '2026-03-04', { workedFirstDay: false, paidLeave: '3' })
    expect([s.gaps, s.value('Bezahlte Tage vorher im Kalenderjahr')]).toEqual([[], '2'])
    const other = make({ parent: true })
    other.absence('childSick', '2026-03-02', '2026-03-04')
    for (const m of ['2026-01', '2026-02', '2026-03']) other.lock(m)
    expect((await other.sheet('childSick', '2026-03-02', '2026-03-04', { workedFirstDay: false, paidLeave: '3' })).gaps).toEqual(['Bezahlte Tage für dieses Kind vorher im Jahr, auch eine 0'])
  })
  test('the end of the job only when it lies in the time off', async () => {
    const end = async (day: string) => {
      const p = make({ parent: true, end: day, endReason: 'employee', endGiven: '2026-02-01' })
      p.absence('childSick', '2026-03-30', '2026-03-31')
      for (const m of ['2026-01', '2026-02', '2026-03']) p.lock(m)
      return (await p.sheet('childSick', '2026-03-30', '2026-03-31', { workedFirstDay: false, paidLeave: '3', paidDaysYear: 0 })).value('Beschäftigung endet zum')
    }
    expect([await end('2026-06-30'), await end('2026-03-31')]).toEqual([undefined, '31.03.2026'])
  })
  test('a child hurt on the way to school: Kinderverletztengeld, also for a minijob, then from the accident insurance itself (§ 45 Abs. 4 SGB VII)', async () => {
    const p = make({ salary: 500_00, kind: 'minijob', personGroup: '109', contributionGroup: '6100', taxMode: 'flat2' })
    for (const m of ['2026-01', '2026-02']) p.lock(m)
    p.absence('childSick', '2026-03-02', '2026-03-04', { cause: 'accident' })
    p.lock('2026-03')
    expect((await p.page()).suggestions).toMatchObject([{ kind: 'childInjury', start: '2026-03-02' }])
    await p.sheet('childInjury', '2026-03-02', '2026-03-04', { workedFirstDay: false, paidLeave: '3', paidDaysYear: 0, direct: false, accident: '2026-03-02', fileNumber: 'A 1', institution: '120390887' })
    // The file goes to the office of her insurer, the record names the accident insurance (2.2.2.3).
    expect(await p.group('2026-03')).toMatchObject({ receiver: '64672791', findings: [] })
    expect((await p.written('2026-03'))[0]).toMatchObject({ abgabegrund: '23', empfaengernummer: '22672327' })
  })
  test('73 answers the question for the days off and names it (3.1.18)', async () => {
    const p = make({ parent: true })
    p.absence('childSick', '2026-03-02', '2026-03-04')
    p.lock('2026-03')
    await p.sheet('childDays', '2026-03-01', '2026-03-31', { days: null, reference: 'a3bb189e-8bf9-4c4a-9c1d-3d1f4c3b2a10' })
    expect((await p.group('2026-03'))!.findings).toEqual([])
    const [v] = await p.written('2026-03')
    expect([v!.abgabegrund, only(v!, 'DBFR').tage, only(v!, 'DBFR').keinefreist, only(v!, 'DBID')['referenz-id']]).toEqual(['73', '03', '5', 'a3bb189e-8bf9-4c4a-9c1d-3d1f4c3b2a10'])
  })
})

describe('03 Mutterschaftsgeld', () => {
  test('hired seven weeks before: months that do not exist carry a filler (3.11.13)', async () => {
    const p = make({ start: '2026-03-02', salary: 300_00 })
    p.lock('2026-03')
    p.absence('maternity', '2026-04-20', '2026-08-01')
    const s = await p.sheet('maternity', '2026-04-20', '2026-08-01', { payType: '2' })
    expect([s.gaps, (await p.group('2026-04'))!.findings]).toEqual([[], []])
    expect(only((await p.written('2026-04'))[0]!, 'DBMU')).toMatchObject({ 'ae-ueber': 'N', 'beginn-1': '20260302', 'ende-1': '20260331', 'beginn-2': '99999999', 'ende-2': '99999999', 'beginn-3': '99999999' })
  })
  test('a fixed salary below the limit has no weekly hours beside it (3.11.12)', async () => {
    const p = make({ salary: 300_00 })
    for (const m of ['2026-01', '2026-02', '2026-03']) p.lock(m)
    p.absence('maternity', '2026-04-20', '2026-08-01')
    const s = await p.sheet('maternity', '2026-04-20', '2026-08-01', { payType: '2' })
    expect([s.value('Wöchentliche Arbeitszeit'), (await p.group('2026-04'))!.findings]).toEqual([undefined, []])
  })
  test('the job ends around the protection: the pay as for sick pay goes with it (3.11.5)', async () => {
    const p = make({ end: '2026-07-31', endReason: 'employee', endGiven: '2026-03-10' })
    for (const m of ['2026-01', '2026-02', '2026-03']) p.lock(m)
    p.absence('maternity', '2026-04-20', '2026-08-01')
    await p.sheet('maternity', '2026-04-20', '2026-08-01', { payType: '2', endGiven: '2026-03-10' })
    expect((await p.group('2026-04'))!.findings).toEqual([])
    const [v] = await p.written('2026-04')
    expect(only(v!, 'DBMU')).toMatchObject({ 'ende-bv-zum': '20260731', 'ende-bv-am': '20260310', 'bv-gekuend': '02' })
    expect(only(v!, 'DBAE')).toMatchObject({ 'eaz-beginn-1': '20260301', 'brutto-1': '00300000' })
  })
  test('who works on into the protection has a later last day; pay that goes on is named (3.11.3, 3.11.7)', async () => {
    const p = make()
    for (const m of ['2026-01', '2026-02', '2026-03']) p.lock(m)
    p.absence('maternity', '2026-04-27', '2026-08-01')
    const s = await p.sheet('maternity', '2026-04-20', '2026-08-01', { payType: '2' })
    expect(s.value('Letzter Tag mit Entgelt vor der Entbindung')).toBe('26.04.2026')
    const own = await p.sheet('maternity', '2026-04-20', '2026-08-01', { payType: '2', lastDay: '2026-04-30', duringNet: 180_00, duringUntil: null })
    expect([own.value('Letzter Tag mit Entgelt vor der Entbindung'), own.value('Beitragspflichtiges Netto im Monat während des Mutterschaftsgelds')]).toEqual(['30.04.2026', '180,00 €'])
    expect((await p.group('2026-04'))!.findings).toEqual([])
  })
  test('months in an earlier parental leave give way to those before the birth, when these brought more (§ 21 Abs. 2 Nr. 3 MuSchG)', async () => {
    // Three months before the leave with 380 €, then part-time work in it with 200 €.
    const p = make({ salary: 380_00 })
    for (const m of ['2026-01', '2026-02', '2026-03']) p.lock(m)
    w.db.insert('hrAbsences', { clientId: p.client.id, employeeId: p.employeeId, kind: 'parental', start: '2026-04-01', end: '2026-09-30', days: 0, status: 'approved', createdAt: '2026-03-01T08:00:00Z' })
    changeEmployee(w.db, p.client.id, p.employeeId, { salary: 200_00 }, { validFrom: '2026-04-01' })
    for (const m of ['2026-04', '2026-05', '2026-06']) p.lock(m)
    p.absence('maternity', '2026-07-20', '2026-11-01')
    const s = await p.sheet('maternity', '2026-07-20', '2026-11-01', { payType: '2' })
    expect(s.cells('Beginn')).toEqual(['01.03.2026', '01.02.2026', '01.01.2026'])
  })
})
