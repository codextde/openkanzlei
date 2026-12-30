/** Which settled months a certificate for sick pay names, and what it says about them: Verfahrensbeschreibung EEL 13.4, 3.4 to 3.8 (§ 107 SGB IV); § 3 EFZG. */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import { zTimeCredit } from '../../src/core/payroll/record.ts'
import { saveCase } from '../../src/server/modules/payroll/shortTime.ts'
import { type World, world } from '../helpers.ts'
import { eelPerson, only } from './eel.ts'

let w: World
beforeAll(async () => {
  setSystemTime(new Date('2026-07-01T09:00:00Z'))
  w = await world()
})
afterAll(() => void setSystemTime())
const make = (...a: Parameters<typeof eelPerson> extends [World, ...infer R] ? R : never) => eelPerson(w, ...a)
const fixed = { workedFirstDay: false, payType: '2' }
const hourly = { workedFirstDay: false, payType: '1' }

describe('the first four weeks of a job (§ 3 Abs. 3 EFZG)', () => {
  test('nobody pays: the certificate is due at once, the last paid day is the one before the illness', async () => {
    const p = make({ start: '2026-02-01' })
    p.absence('sick', '2026-02-16', '2026-02-24')
    expect((await p.page()).suggestions).toMatchObject([{ kind: 'sick', start: '2026-02-16', reason: 'Krank seit 16.02.2026, Entgelt bis 15.02.2026' }])
    expect((await p.sheet('sick', '2026-02-16', '2026-02-24', fixed)).gaps).toEqual(['Abgerechneter Monat vor diesem Tag'])
    // February has 20 working days, 1 to 15 February ten of them: 3,000 × 10 / 20.
    p.lock('2026-02')
    const s = (await p.page()).rows[0]
    const [begin, end, gross] = ['Beginn', 'Ende', 'Laufendes SV-Brutto'].map((label) => s.tables[0].rows.find(([l]: string[]) => l === label)[1])
    expect([begin, end, gross]).toEqual(['01.02.2026', '15.02.2026', '1.500,00 €'])
    expect(s.fields).toContainEqual(['Entgelt fortgezahlt bis', '15.02.2026'])
    expect((await p.group('2026-02'))!.findings).toEqual([])
  })
  test('ill beyond the four weeks: pay from the 29th day, but the certificate names the last paid day before', async () => {
    const p = make({ start: '2026-02-02' })
    p.lock('2026-02')
    p.absence('sick', '2026-02-16', '2026-05-31')
    expect((await p.sheet('sick', '2026-02-16', '2026-05-31', fixed)).value('Entgelt fortgezahlt bis')).toBe('15.02.2026')
  })
  test('ill on the first day of the job: only when the insurer asks (3.5.3)', async () => {
    const p = make({ start: '2026-02-02' })
    p.absence('sick', '2026-02-02', '2026-02-20')
    expect((await p.page()).suggestions).toEqual([])
  })
})

describe('the month to certify (3.5.3)', () => {
  test('the last one settled before the illness began, or the one the user picks', async () => {
    const p = make()
    p.lock('2026-01')
    p.lock('2026-02')
    p.absence('sick', '2026-03-02', '2026-05-31')
    p.closed('2026-01', '2026-01-28')
    p.closed('2026-02', '2026-03-10')
    expect((await p.sheet('sick', '2026-03-02', '2026-05-31', fixed)).cells('Beginn')).toEqual(['01.01.2026'])
    expect((await p.sheet('sick', '2026-03-02', '2026-05-31', { ...fixed, base: '2026-02-01' })).cells('Beginn')).toEqual(['01.02.2026'])
    p.closed('2026-02', '2026-02-26')
    expect((await p.sheet('sick', '2026-03-02', '2026-05-31', fixed)).cells('Beginn')).toEqual(['01.02.2026'])
    // None was settled in time: the last one, and a word about it.
    p.closed('2026-01', '2026-04-01')
    p.closed('2026-02', '2026-04-02')
    const late = await p.sheet('sick', '2026-03-02', '2026-05-31', fixed)
    expect([late.cells('Beginn')[0], late.warnings.join()]).toEqual(['01.02.2026', expect.stringContaining('noch kein Monat abgeschlossen')])
  })
  test('after a change of program the missing pay is typed in, without it nothing goes out', async () => {
    const p = make({ start: '2015-01-01' })
    p.lock('2026-04', [{ nr: '2000', amount: 500_00 }])
    p.absence('sick', '2026-05-04', '2026-08-31')
    const without = await p.sheet('sick', '2026-05-04', '2026-08-31', fixed)
    expect(without.gaps).toEqual(['Angaben aus dem früheren Lohnprogramm: Hier beginnt die Abrechnung erst mit 04/2026'])
    const typed = { earlier: true, earlierOnceKv: 1_000_00, earlierOnceRv: 1_200_00, earlierOnceAlv: 1_200_00, earlierConverted: 0 }
    const s = await p.sheet('sick', '2026-05-04', '2026-08-31', { ...fixed, ...typed })
    expect([s.gaps, s.value('Einmalzahlungen in zwölf Monaten, Krankenversicherung'), s.value('Einmalzahlungen in zwölf Monaten, Rentenversicherung')]).toEqual([[], '1.500,00 €', '1.700,00 €'])
    // Pay that differs from month to month needs all three periods.
    const three = { ...fixed, payType: '3', ...typed }
    expect((await p.sheet('sick', '2026-05-04', '2026-08-31', three)).gaps.join()).toContain('Zeiträume vor dem 01.04.2026')
    const earlierPay = [{ from: '2026-02-01', to: '2026-02-28', gross: 2_800_00, net: 1_900_00 }, { from: '2026-03-01', to: '2026-03-31', gross: 2_900_00, net: 1_950_00 }]
    const all = await p.sheet('sick', '2026-05-04', '2026-08-31', { ...three, earlierPay })
    expect([all.gaps, all.cells('Beginn'), all.cells('Laufendes SV-Brutto')]).toEqual([[], ['01.04.2026', '01.03.2026', '01.02.2026'], ['3.000,00 €', '2.900,00 €', '2.800,00 €']])
  })
  test('after a parental leave like in a new job; during it and on the day after, the month before', async () => {
    const p = make()
    p.lock('2026-01')
    p.absence('parental', '2026-02-01', '2026-04-30')
    for (const m of ['2026-02', '2026-03', '2026-04']) p.lock(m)
    p.absence('sick', '2026-05-20', '2026-08-31')
    const s = await p.sheet('sick', '2026-05-20', '2026-08-31', fixed)
    expect([s.cells('Beginn'), s.gaps]).toEqual([[], ['Abgerechneter Monat seit dem 01.05.2026']])
    const other = make()
    other.lock('2026-01')
    other.absence('parental', '2026-02-01', '2026-04-30')
    for (const m of ['2026-02', '2026-03', '2026-04']) other.lock(m)
    other.absence('sick', '2026-05-01', '2026-08-31')
    expect((await other.sheet('sick', '2026-05-01', '2026-08-31', fixed)).cells('Beginn')).toEqual(['01.01.2026'])
  })
})

describe('short-time work', () => {
  const approval = { kind: 'normal' as const, department: null, companyNumber: '99000014', kugNumber: 'K12345678', caseNumber: 'AA-1', agency: 'Agentur für Arbeit Musterstadt', council: false, start: '2026-02-01', end: '2026-12-31', note: null }
  const short = [{ nr: '6000', quantity: 40 }]
  test('ill in a month with it: the last month without, and the two before that as they were (3.5.3)', async () => {
    const p = make()
    saveCase(w.db, p.client.id, null, approval, 1)
    p.lock('2026-01')
    p.lock('2026-02')
    p.lock('2026-03', short)
    p.lock('2026-04')
    p.absence('sick', '2026-05-11', '2026-08-31')
    p.lock('2026-05', short)
    const s = await p.sheet('sick', '2026-05-11', '2026-08-31', { ...fixed, payType: '3' })
    expect(s.cells('Beginn')).toEqual(['01.04.2026', '01.03.2026', '01.02.2026'])
    // From the first month in which she had the money, to the end of the approval (3.4.11, 3.4.12).
    expect([s.value('Kurzarbeit von'), s.value('Kurzarbeit bis')]).toEqual(['01.03.2026', '31.12.2026'])
  })
  test('Qualifizierungsgeld counts like short-time work: mark 4, to the end of the training, without the block for Transfer-Kurzarbeit (3.4.10)', async () => {
    const p = make()
    p.lock('2026-01')
    p.lock('2026-02')
    await w.call('payroll.changePerson', { clientId: p.client.id, id: p.employeeId, validFrom: '2026-03-01', patch: { qualification: { name: 'Mechatronik', start: '2026-03-01', end: '2026-09-30', customer: null, hours: 480, target: 4_000_00, actual: 2_000_00 } } })
    p.lock('2026-03')
    p.lock('2026-04')
    p.absence('sick', '2026-05-11', '2026-08-31')
    p.lock('2026-05')
    const s = await p.sheet('sick', '2026-05-11', '2026-08-31', fixed)
    expect(s.cells('Beginn')).toEqual(['01.02.2026'])
    expect([s.value('Kurzarbeit von'), s.value('Kurzarbeit bis')]).toEqual(['01.03.2026', '30.09.2026'])
    const [r] = await p.written('2026-05')
    expect(only(r!, 'DBAL')).toMatchObject({ 'mm-kug': '4', 'kug-beginn': '20260301', 'kug-ende': '20260930' })
    expect(r!.DBTK).toEqual([])
  })
  test('ill in a month without it: the time ends with the last month that had it', async () => {
    const p = make()
    saveCase(w.db, p.client.id, null, approval, 1)
    p.lock('2026-01')
    p.lock('2026-02')
    p.lock('2026-03', short)
    p.lock('2026-04', short)
    p.absence('sick', '2026-05-11', '2026-08-31')
    p.lock('2026-05')
    const s = await p.sheet('sick', '2026-05-11', '2026-08-31', fixed)
    expect([s.value('Kurzarbeit von'), s.value('Kurzarbeit bis')]).toEqual(['01.03.2026', '30.04.2026'])
  })
  test('the approval of another department does not count', async () => {
    const p = make({ department: 'Lager' })
    saveCase(w.db, p.client.id, null, { ...approval, department: 'Lager', end: '2026-06-30' }, 1)
    saveCase(w.db, p.client.id, null, { ...approval, department: 'Büro', start: '2026-03-01' }, 1)
    p.lock('2026-01')
    p.lock('2026-02')
    p.lock('2026-03', short)
    p.absence('sick', '2026-04-13', '2026-08-31')
    p.lock('2026-04', short)
    expect((await p.sheet('sick', '2026-04-13', '2026-08-31', fixed)).value('Kurzarbeit bis')).toBe('30.06.2026')
  })
  test('Übergangsgeld: a fixed salary from before the short-time work, hourly pay as it was (3.5.3)', async () => {
    const rehab = async (payType: string) => {
      const p = make({ insurer: '67450665' })
      saveCase(w.db, p.client.id, null, approval, 1)
      p.lock('2026-02', [])
      p.lock('2026-03', short)
      return (await p.sheet('retrainingAccident', '2026-04-13', '2026-08-31', { workedFirstDay: false, payType, accident: '2026-01-05', fileNumber: 'A 1', institution: '120390887' })).cells('Beginn')
    }
    expect([await rehab('2'), await rehab('1')]).toEqual([['01.02.2026'], ['01.03.2026']])
  })
})

describe('what the periods say', () => {
  test('hourly pay without weekly hours: the hours worked in each of three months (3.6.3)', async () => {
    const p = make({ start: '2026-02-01', payKind: 'hourly', salary: 20_00, week: [0, 0, 0, 0, 0, 0, 0] })
    for (const m of ['2026-02', '2026-03', '2026-04']) p.lock(m, [{ nr: '1010', quantity: 60 }])
    p.absence('sick', '2026-05-04', '2026-08-31')
    const s = await p.sheet('sick', '2026-05-04', '2026-08-31', hourly)
    expect([s.value('Wöchentliche Arbeitszeit'), s.cells('Bezahlte Stunden')]).toEqual(['nicht vereinbart', ['60', '60', '60']])
    const [v] = await p.written('2026-05')
    expect(only(v!, 'DBZA')).toMatchObject({ 'reg-az': '0000', 'azbeginn-2': '20260301', 'azende-3': '20260228', 'mazr-1': '06000', 'mazr-3': '06000' })
  })
  test('overtime counts when there was some in all three periods (3.6.3)', async () => {
    const p = make({ start: '2026-02-01', payKind: 'hourly', salary: 20_00, week: [8, 8, 8, 8, 8, 0, 0] })
    for (const [m, extra] of [['2026-02', 4], ['2026-03', 0], ['2026-04', 6]] as const) p.lock(m, [{ nr: '1010', quantity: 160 }, ...(extra ? [{ nr: '1100', quantity: extra }] : [])])
    p.absence('sick', '2026-05-04', '2026-08-31')
    await p.sheet('sick', '2026-05-04', '2026-08-31', hourly)
    const [v] = await p.written('2026-05')
    expect(only(v!, 'DBZA')).toMatchObject({ 'anzahl-std': '16600', 'reg-az': '4000', 'mazr-1': '00000', 'azbeginn-2': '00000000' })
  })
  test('a Übergangsgeld names the last period only (3.5.11)', async () => {
    const p = make()
    for (const m of ['2026-01', '2026-02', '2026-03']) p.lock(m)
    p.absence('sick', '2026-04-13', '2026-05-03', { cause: 'cure' })
    const three = { workedFirstDay: false, payType: '3' }
    expect([(await p.sheet('rehab', '2026-04-13', '2026-05-03', three)).cells('Beginn'), (await p.sheet('sick', '2026-04-13', '2026-05-03', three)).cells('Beginn')]).toEqual([['01.03.2026'], ['01.03.2026', '01.02.2026', '01.01.2026']])
  })
  test('a time credit is a working-time model with a Wertguthaben (3.4.9)', async () => {
    const p = make({ timeCredit: zTimeCredit.parse({ start: '2026-01-01', saving: 100_00 }) })
    p.lock('2026-03')
    p.absence('sick', '2026-04-13', '2026-08-31')
    expect((await p.sheet('sick', '2026-04-13', '2026-08-31', fixed)).value('Arbeitszeitmodell mit Wertguthaben')).toBe('Ja')
  })
  test('a dismissal the authority has allowed has a reason of its own (3.4.6)', async () => {
    const p = make({ end: '2026-09-30', endReason: 'employer', endGiven: '2026-06-15' })
    p.lock('2026-03')
    p.absence('sick', '2026-04-13', '2026-08-31')
    const reason = async (permitted: boolean) => (await p.sheet('sick', '2026-04-13', '2026-08-31', { ...fixed, endGiven: '2026-06-15', permitted })).value('Grund des Endes')
    expect([await reason(false), await reason(true)]).toEqual(['01 Kündigung des Arbeitgebers', '06 zulässige Auflösung'])
  })
  test('the scaffolding trade of Berlin adds its wage compensation (3.4.14 to 3.4.17)', async () => {
    const p = make({ start: '2026-03-01' })
    p.lock('2026-03')
    p.absence('sick', '2026-04-13', '2026-08-31')
    await p.sheet('sick', '2026-04-13', '2026-08-31', { ...fixed, scaffolding: true, lagFrom1: '2025-12-24', lagTo1: '2026-01-02', lagFrom2: null, lagTo2: null })
    expect(only((await p.written('2026-05'))[0]!, 'DBAL')).toMatchObject({ 'lag-beginn-1': '20251224', 'lag-ende-1': '20260102', 'lag-beginn-2': '00000000' })
  })
})
