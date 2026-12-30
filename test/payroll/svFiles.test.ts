/**
 * Files for the social security bodies from the data of a client. Expected values: Anlage 4 of the Grundsätze § 28b SGB IV (2027),
 * Verfahrensbeschreibung AAG 2.4 (5.2 to 5.4), Beitragsnachweis BW02 3.0.1, Verfahrensbeschreibung EEL 13.4.
 */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { checkSvFile, type SvProcedure } from '../../src/core/payroll/svRecords.ts'
import type { FieldValues } from '../../src/core/payroll/recordFormat.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { refreshNotices } from '../../src/server/modules/payroll/notices.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { splitName } from '../../src/core/payroll/svBuild.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
// 12345671: 1+4+3+8+5+3+7 = 31, check digit 1. 15070649C103 is the example of the Verordnung (§ 2 VKVV).
const make = (record: Partial<RecordInput> = {}, settings = {}) => {
  const p = person(w.db, { record: { svNumber: '15070685C108', birthDate: '1985-06-07', sex: 'w', activityKey: '714022112', street: 'Hauptstr. 12 a', zip: '70173', city: 'Stuttgart', hazardClass: '100', ...record }, settings: { companyNumber: '12345671', since: '2026-01', ...settings } })
  w.db.update('clients', p.client.id, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  saveClientSetting(w.db, p.client.id, 'svFiles', { accident: { office: '15250094', firm: '123456789016001', institution: '' }, bank: { iban: 'DE89370400440532013000', bic: '', holder: '' } })
  /** The Lohnnachweis, the data of the firm and the query for children have tests of their own. */
  const files = async (month: string) => {
    const all = await w.call('payroll.svFiles', { clientId: p.client.id, month })
    return { ...all, waiting: all.waiting.filter((i: { what: string }) => !/Unfallversicherung|Betriebsdaten|Kinderzahl/.test(i.what)) }
  }
  /** Writes the file and reads it back by its positions. */
  const written = async (month: string, procedure: SvProcedure, receiver: string) => {
    const id = await w.call('payroll.writeSvFile', { clientId: p.client.id, month, procedure, receiver })
    const text = w.db.value<string>('SELECT text FROM payFiles WHERE id = ?', [id])!
    return checkSvFile(text, '2030-01-01').records.filter((r) => !['VOSZ', 'DSKO', 'NCSZ'].includes(r.name)).map((r) => r.values)
  }
  return { ...p, files, written }
}
const only = (v: FieldValues, name: string) => (v[name] as FieldValues[])[0]!

describe('notices', () => {
  test('registration and yearly notices of an employee', async () => {
    const p = make({ start: '2026-01-15' }, { bg: { name: '', member: '', pin: '12345', classes: [] } })
    for (let m = 1; m <= 12; m++) p.lock(`2026-${String(m).padStart(2, '0')}`)
    refreshNotices(w.db, p.client)
    const { groups, waiting } = await p.files('2026-12')
    expect(waiting).toEqual([])
    const g = groups.find((x: { procedure: string }) => x.procedure === 'notices')!
    expect([g.receiver, g.findings]).toEqual(['64672791', []])
    const list = await p.written('2026-12', 'notices', '64672791')
    const [start, year, accident] = ['10', '50', '92'].map((gd) => list.find((v) => v.gd === gd)!)
    expect([start!.bbnrkk, start!.epnr, start!.persgr, start!.sasc]).toEqual(['67450665', '67450665', '101', '000'])
    expect(only(start!, 'DBME')).toMatchObject({ zrbg: '20260115', zren: '00000000', eg: '000000', bygr: '1111', ttsc: '714022112', kennzmidi: '', kennzsan: 'N' })
    expect(only(start!, 'DBAN')).toMatchObject({ plz: '70173', ort: 'Stuttgart', str: 'Hauptstr.', nr: '12a', ldkz: '' })
    // 4,000 a month, January from the 15th: 12 of 21 workdays, the first day in the job is a Thursday (15 to 30 January).
    const january = Math.round((4_000_00 * 12) / 22)
    expect(Number(only(year!, 'DBME').eg)).toBe(Math.floor((january + 11 * 4_000_00) / 100 + 0.5))
    expect(only(year!, 'DBME')).toMatchObject({ zrbg: '20260115', zren: '20261231', wg: 'E', kennzmidi: '0' })
    expect(only(accident!, 'DBME')).toMatchObject({ zrbg: '20260101', zren: '20261231', bygr: '0000', eg: '000000' })
    expect((only(accident!, 'DBUV').list as FieldValues[])[0]).toMatchObject({ bbnruv: '15250094', unrs: '123456789016001', bbnrgt: '15250094', gtst: '100', uveg: only(year!, 'DBME').eg })
  })
  test('without an insurance number the notice asks for one: birth data are needed', async () => {
    const p = make({ svNumber: null, start: '2026-02-01', birthName: 'von der Heide', birthPlace: 'Graz' })
    refreshNotices(w.db, p.client)
    expect((await p.files('2026-02')).waiting.map((x: { gaps: string[] }) => x.gaps)).toEqual([['Geburtsland'], ['Geburtsland']])
    const born = make({ svNumber: null, start: '2026-02-01', birthName: 'von der Heide', birthPlace: 'Graz', birthCountry: 'AT', birthDate: '1990-05-01' })
    refreshNotices(w.db, born.client)
    // Key of the Federal Statistical Office for Austria: 151.
    expect(only((await born.written('2026-02', 'notices', '64672791'))[0]!, 'DBGB')).toMatchObject({ gbna: 'Heide', gbvosa: 'von der', gbdt: '19900501', ge: 'W', gbot: 'Graz', gbld: '151' })
    // The insurance number can be asked for on its own (§ 28a Abs. 3a SGB IV).
    expect((await born.written('2026-02', 'numberQuery', '66667777'))[0]).toMatchObject({ ke: 'DSVV', epnr: '66667777', kennzrm: '0', bbnrvu: '12345671' })
    expect(splitName('von der Heide')).toEqual({ name: 'Heide', prefix: 'von der' })
    expect(splitName('Vonderheide')).toEqual({ name: 'Vonderheide', prefix: '' })
  })
})

test('statement of a month: sums of the groups, rates with the additional rate', async () => {
  const p = make()
  const { slip } = p.lock('2026-03')
  const [v] = await p.written('2026-03', 'statement', '64672791')
  expect(v).toMatchObject({ epnr: '67450665', habbnr: '12345671', zrbeg: '20260301', zrend: '20260331', wg: 'E' })
  // Pension 18.6 % and unemployment 2.6 % of 4,000; general rate 14.6 plus 2.99.
  expect([Number(v!.rvbeitr1), Number(v!.avbeitr1), Number(v!.beitrsa), Number(v!.beitrsh)]).toEqual([744_00, 104_00, 1759, 1699])
  // U1 2.8, U2 0.44 and insolvency 0.15 percent of 4,000 come on top: 112.00 + 17.60 + 6.00.
  expect(Number(v!.sum)).toBe(slip.sv.employee + slip.sv.employer + 135_60)
})

describe('refunds', () => {
  test('continued pay: ten working days of March, refund at the general rate of the insurer', async () => {
    const p = make()
    setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2026-03-02', end: '2026-03-13' })
    p.lock('2026-03')
    const [v] = await p.written('2026-03', 'refund', '64672791')
    expect(v).toMatchObject({ gd: '01', 'art-vers': '0', apro: '1', ge: 'W', 'besch-seit': '20240101' })
    // 22 working days in March 2026: 4,000 × 10 / 22 = 1,818.18, of it 70 percent. The last working day before is Friday, 27 February.
    expect(only(v!, 'DBAU')).toMatchObject({ 'ezeit-vom': '20260302', 'ezeit-bis': '20260313', eg: '000400000', arteg: '2', ausfallz: '01000', artausfallz: '2', fbrutau: '000181818', esatz: '07000', 'eb-u': '000127273', lat: '20260227', autg: 'N', abtg: 'N' })
    expect(only(v!, 'DBBV')).toMatchObject({ iban: 'DE89370400440532013000', 'verw-zweck': 'Erstattung AAG 03/2026' })
  })
  test('the first day was still worked: it is not refunded, and damage by others is assigned', async () => {
    const p = make()
    setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2026-03-02', end: '2026-03-13' })
    p.lock('2026-03')
    await w.call('payroll.saveClaimNote', { clientId: p.client.id, employeeId: p.employeeId, month: '2026-03', kind: 'sick', start: '2026-03-02', note: { workedFirstDay: true, cause: 'thirdParty', ban: 'doctor' } })
    const [v] = await p.written('2026-03', 'refund', '64672791')
    // Nine days: 4,000 × 9 / 22 = 1,636.36, of it 70 percent.
    expect(only(v!, 'DBAU')).toMatchObject({ 'ezeit-vom': '20260303', lat: '20260302', autg: 'J', abtg: 'J', urau: '1', ausfallz: '00900', fbrutau: '000163636', 'eb-u': '000114545' })
  })
  test('subsidy to the maternity benefit: protection, pay before it and the expected day', async () => {
    const p = make({ salary: 3_000_00, svNumber: null, birthDate: '1995-07-15' })
    for (const m of ['2026-01', '2026-02', '2026-03']) p.lock(m)
    setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'maternity', start: '2026-04-10', end: '2026-07-17' })
    const { slip } = p.lock('2026-04')
    const subsidy = slip.lines.find((l) => l.nr === '6020')!.amount
    const [v] = await p.written('2026-04', 'refund', '64672791')
    // Six weeks after 10 April: 22 May.
    expect(only(v!, 'DBZU')).toMatchObject({ 'ezeit-vom': '20260410', 'ezeit-bis': '20260430', 'sfrist-vom': '20260410', 'sfrist-bis': '20260717', brutmon: '000300000', muten: '20260522', zumug: String(subsidy).padStart(9, '0') })
    expect(Number(only(v!, 'DBZU').nettg)).toBe(Math.round(subsidy / 21) + 13_00)
  })
})

test('sick pay certificate: from the sheet into the record', async () => {
  const p = make({ start: '2026-02-01' })
  p.lock('2026-02')
  p.lock('2026-03')
  p.lock('2026-04')
  setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2026-05-04', end: '2026-08-31' })
  await w.call('payroll.saveRequest', { clientId: p.client.id, employeeId: p.employeeId, kind: 'sick', start: '2026-05-04', end: '2026-08-31', data: { workedFirstDay: false, payType: '2' } })
  const [v] = await p.written('2026-05', 'benefit', '64672791')
  expect(v).toMatchObject({ abgabegrund: '01', empfaengernummer: '67450665', 'bbnr-kk': '67450665', rueckmeldung: 'N' })
  // Six weeks of pay: 4 May to 14 June.
  expect(only(v!, 'DBAL')).toMatchObject({ 'datum-ab': '20260504', 'ae-ersttag': 'N', 'datum-egzbis': '20260614' })
  expect(only(v!, 'DBAE')).toMatchObject({ 'eaz-beginn-1': '20260401', 'eaz-ende-1': '20260430', 'brutto-1': '00400000', entgart: '2' })
})

describe('benefits of other bodies', () => {
  const ask = async (p: ReturnType<typeof make>, kind: string, start: string, end: string, data: Record<string, string | number | boolean | null>, month: string, receiver: string) => {
    await w.call('payroll.saveRequest', { clientId: p.client.id, employeeId: p.employeeId, kind, start, end, data })
    const { groups, waiting } = await p.files(month)
    expect(waiting).toEqual([])
    expect(groups.find((g: { procedure: string; receiver: string }) => g.procedure === 'benefit' && g.receiver === receiver)?.findings).toEqual([])
    return (await p.written(month, 'benefit', receiver)).at(-1)!
  }
  const absence = (p: ReturnType<typeof make>, kind: 'sick' | 'childSick' | 'maternity', start: string, end: string) => setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind, start, end })

  test('21 Verletztengeld: surcharges free of tax and contributions, one-time pay without a ceiling (3.10.4, 3.10.8)', async () => {
    const p = make({ salary: 5_000_00, start: '2026-01-01' })
    p.lock('2026-01')
    p.lock('2026-02', [{ nr: '2000', amount: 9_000_00 }])
    p.lock('2026-03')
    p.lock('2026-04', [{ nr: '1210', quantity: 10, rate: 28_00 }])
    absence(p, 'sick', '2026-05-04', '2026-08-31')
    const v = await ask(p, 'injury', '2026-05-04', '2026-08-31', { workedFirstDay: true, direct: false, accident: '2026-05-04', institution: '120390887', payType: '2' }, '2026-05', '64672791')
    // The health insurance pays for the accident insurance.
    expect([v.abgabegrund, v.empfaengernummer]).toEqual(['21', '67450665'])
    const at = only(v, 'DBUN')
    // Sunday work: 50 percent for ten hours, free up to a pay of 25.00 an hour (§ 1 Abs. 1 Nr. 1 SvEV): 125.00. One-time pay: 9,000, though the ceiling of January and February leaves 1,625 in the health insurance.
    expect([Number(at['zuschl-1']), Number(at.ezuv), at['v-tag'], at.ikuv]).toEqual([125_00, 9_000_00, '20260504', '120390887'])
    expect(Number(only(v, 'DBAE').ezkv)).toBe(2 * 5_812_50 - 2 * 5_000_00)
  })
  test('11 Übergangsgeld: for the pension insurance, by way of the office of the health insurer (2.2.2.3)', async () => {
    const p = make({ salary: 3_600_00, start: '2026-02-01' })
    for (const m of ['2026-02', '2026-03', '2026-04', '2026-05']) p.lock(m)
    absence(p, 'sick', '2026-06-08', '2026-06-28')
    const v = await ask(p, 'rehab', '2026-06-08', '2026-06-28', { workedFirstDay: false, payType: '2', job: 'Buchhalterin' }, '2026-06', '64672791')
    expect([v.abgabegrund, v.empfaengernummer, v['bbnr-kk']]).toEqual(['11', '66667777', '67450665'])
    expect(only(v, 'DBLT')).toMatchObject({ 'bv-seit': '20260201', 'bv-als': 'Buchhalterin', vorer: 'N', ausbverh: 'N', 'ae-uebergangsbereich': 'N' })
  })
  test('12 after an illness without a break: the months before the illness count', async () => {
    const p = make({ salary: 3_600_00, start: '2026-01-01' })
    p.lock('2026-01')
    p.lock('2026-02')
    p.lock('2026-03')
    absence(p, 'sick', '2026-04-13', '2026-07-05')
    p.lock('2026-04')
    p.lock('2026-05')
    const v = await ask(p, 'retraining', '2026-07-06', '2026-12-31', { workedFirstDay: false, payType: '2' }, '2026-07', '64672791')
    // Sick from 13 April, 42 days of pay: up to 24 May.
    expect(only(v, 'DBAL')).toMatchObject({ 'datum-ab': '20260706', 'datum-egzbis': '20260524' })
    expect(only(v, 'DBAE')).toMatchObject({ 'eaz-beginn-1': '20260301', 'eaz-ende-1': '20260331', 'brutto-1': '00360000' })
    expect((only(v, 'DBVO').list as FieldValues[])[0]).toMatchObject({ 'beginn-au': '20260413', 'ende-au': '20260705' })
  })
  test('22 goes to the accident insurance, 31 to the employment agency', async () => {
    const p = make({ start: '2026-05-01' })
    p.lock('2026-05')
    const common = { workedFirstDay: false, payType: '2' }
    const accident = await ask(p, 'retrainingAccident', '2026-06-08', '2026-09-30', { ...common, accident: '2025-02-03', fileNumber: 'A 12/25', institution: '120390887' }, '2026-06', '64672791')
    expect([accident.abgabegrund, accident.empfaengernummer]).toEqual(['22', '22672327'])
    const v = await ask(p, 'retrainingAgency', '2026-06-08', '2026-09-30', common, '2026-06', '64672791')
    expect([v.abgabegrund, v.empfaengernummer, Number(only(v, 'DBAE')['brutto-1'])]).toEqual(['31', '76641777', 4_000_00])
  })
  test('23, 04, 03 and 41 for the health insurer', async () => {
    const p = make({ salary: 3_000_00, parent: true, start: '2026-04-01' })
    absence(p, 'childSick', '2026-06-01', '2026-06-03')
    for (const m of ['2026-04', '2026-05', '2026-06']) p.lock(m)
    const v = await ask(p, 'childInjury', '2026-06-01', '2026-06-03', { workedFirstDay: false, paidLeave: '3', paidDaysYear: 0, direct: false, accident: '2026-05-30' }, '2026-06', '64672791')
    // Three of 22 working days are missed: 3,000 × 3 / 30 with calendar days would be 300; the firm counts working days: 409.09.
    expect([v.abgabegrund, Number(only(v, 'DBFR').freistbrutto), Number(only(v, 'DBFR').tage)]).toEqual(['23', 409_09, 3])
    expect((await ask(p, 'companion', '2026-07-06', '2026-07-10', { workedFirstDay: false, payType: '2' }, '2026-07', '64672791')).abgabegrund).toBe('04')
    absence(p, 'maternity', '2026-08-10', '2026-11-16')
    const birth = only(await ask(p, 'maternity', '2026-08-10', '2026-11-16', { payType: '2' }, '2026-08', '64672791'), 'DBMU')
    expect([birth['schutzfr-beginn'], birth['ae-ueber'], birth.letzttag]).toEqual(['20260810', 'J', '20260809'])
    absence(p, 'sick', '2026-05-04', '2026-05-24')
    absence(p, 'sick', '2026-07-20', '2026-07-31')
    const earlier = only(await ask(p, 'prior', '2026-07-20', '2026-07-31', {}, '2026-07', '64672791'), 'DBVO')
    expect([earlier.grundav, earlier['anzahl-au'], (earlier.list as FieldValues[])[0]!['beginn-au']]).toEqual(['1', '01', '20260504'])
  })
})
