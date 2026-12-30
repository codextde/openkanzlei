/** Content of the wage file for the audit (Grundsätze euBP, Anlage 5): a building firm from November 2025 to April 2026, read back by its positions. */
import { afterAll, beforeAll, expect, setSystemTime, test } from 'bun:test'
import { checkEubp } from '../../src/core/payroll/eubpFormat.ts'
import { noConstruction } from '../../src/core/payroll/constructionRates.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { isCertificate } from '../../src/server/modules/payroll/eubp.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { payrollSettings, svFileSettings } from '../../src/server/modules/payroll/settings.ts'
import { getClient } from '../../src/server/access.ts'
import { testClient, type World, world } from '../helpers.ts'

type Row = Record<string, any>
let w: World
let clientId: number
let ids: { mason: number; clerk: number; cleaner: number; saver: number; engineer: number; learner: number }
let whole: ReturnType<typeof checkEubp>
let year: ReturnType<typeof checkEubp>

const person = (o: object) => ({ firstName: 'Kim', lastName: 'Muster', birthDate: '1988-04-02', street: 'Weg 1', zip: '74523', city: 'Schwäbisch Hall', sex: 'x', start: '2025-11-01', salary: 4_000_00, taxClass: 1, insurer: '67450665', activityKey: '321123211', taxIdNumber: '40817264370', iban: 'DE89370400440532013000', ...o })
const read = async (from: string, to: string) => checkEubp(new TextDecoder('iso-8859-1').decode(await (await w.fetch(`payroll/${clientId}/audit-wages?from=${from}&to=${to}`)).arrayBuffer()))
const amount = (r: Row, k: string) => Number(r[k] || 0) * (r[`v${k}`] === '-' ? -1 : 1)
const numbers = (r: Row, ...keys: string[]) => keys.map((k) => (r[k] === '' ? null : amount(r, k)))
const of = (file: ReturnType<typeof checkEubp>, name: 'DSAN' | 'DSLA', id: number): Row[] => {
  const no = String(w.db.value<number>('SELECT number FROM employees WHERE id = ?', [id]))
  return file.records.find((r) => r.name === name && r.values.azvu === no)!.values[name === 'DSAN' ? 'anstan' : 'anabrech'] as Row[]
}
const slip = (file: ReturnType<typeof checkEubp>, id: number, month: string, kind = 'E') => of(file, 'DSLA', id).find((r) => `${r.kj}-${r.km}` === month && r.kennzart === kind)!
const change = (id: number, validFrom: string, patch: object) => w.call('payroll.changePerson', { clientId, id, validFrom, patch })
const lock = async (month: string) => {
  setSystemTime(new Date(`${month}-25T10:00:00Z`))
  w.db.run('UPDATE sessions SET lastSeen = ?', [new Date().toISOString()])
  await w.call('payroll.lock', { clientId, id: (await w.call('payroll.approve', { clientId, month })).id })
}

beforeAll(async () => {
  setSystemTime(new Date('2025-11-03T09:00:00Z'))
  w = await world()
  w.db.run("UPDATE sessions SET expiresAt = '2027-01-01T00:00:00.000Z'")
  const client = testClient(w.db, { fiscalYearStart: '2025-01-01', name: 'Bau Alt GmbH', street: 'Weg 1', zip: '74523', city: 'Schwäbisch Hall', taxNumber: '84/081/50815' })
  clientId = client.id
  const base = payrollSettings(client)
  saveClientSetting(w.db, clientId, 'payroll', { ...base, companyNumber: '99000014', since: '2025-11', booking: false, u1Refund: { 67450665: 80 }, construction: { ...noConstruction, fund: 'bau' }, bg: { ...base.bg, name: 'BG BAU' } })
  saveClientSetting(w.db, clientId, 'svFiles', { ...svFileSettings(client), accident: { office: '14066582', firm: '', institution: '' } })
  await w.call('payroll.saveAudit', { clientId, settings: { sender: '', contact: { sex: 'W', name: 'Eva Sommer', phone: '0791 12340', email: 'lohn@test.example' }, reason: 1, questions: { wageTaxAudit: false, family: false }, electronic: false, resultMail: '' } })
  const add = async (o: object) => (await w.call<{ id: number }>('payroll.createPerson', { clientId, record: person(o) })).id
  const staff = (kind: string) => ({ construction: { ...{ staff: kind } } })
  ids = {
    mason: await add({ lastName: 'Maurer', payKind: 'hourly', salary: 20_00, family: true, hazardClass: '100', ...staff('worker') }),
    clerk: await add({ lastName: 'Büro', hazardClass: '900', hazardShares: [{ nr: '100', percent: 30 }], ...staff('clerk') }),
    cleaner: await add({ lastName: 'Putz', kind: 'minijob', salary: 450_00, personGroup: '109', contributionGroup: '6500', taxMode: 'flat2', taxClass: null, ...staff('none') }),
    saver: await add({ lastName: 'Sparer', timeCredit: { start: '2025-11-01', saving: 200_00, leave: '2028-01-01', end: '2028-06-30' }, ...staff('clerk') }),
    engineer: await add({ lastName: 'Planer', ...staff('clerk') }),
    learner: await add({ lastName: 'Lehrling', kind: 'trainee', salary: 1_200_00, personGroup: '102', ...staff('none') }),
  }
  await lock('2025-11')
  await lock('2025-12')
  setSystemTime(new Date('2026-01-02T09:00:00Z'))
  await w.call('payroll.saveSettings', { clientId, settings: { ...payrollSettings(getClient(w.db, clientId)), u1: false }, from: '2026-01' })
  await w.call('clients.update', { clientId, name: 'Bau Neu GmbH' })
  setAbsence(w.db, clientId, { employeeId: ids.mason, kind: 'unpaid', start: '2026-01-26', end: '2026-01-26' })
  await lock('2026-01')
  setAbsence(w.db, clientId, { employeeId: ids.mason, kind: 'vacation', start: '2026-02-02', end: '2026-02-03' })
  await w.call('payroll.setCell', { clientId, month: '2026-02', employeeId: ids.mason, nr: '6001', value: 16 })
  await change(ids.learner, '2026-02-16', { kind: 'employee', personGroup: '101', salary: 3_000_00 })
  await lock('2026-02')
  // The mason was ill for a week and worked four hours more.
  setAbsence(w.db, clientId, { employeeId: ids.mason, kind: 'sick', start: '2026-03-09', end: '2026-03-13' })
  await w.call('payroll.setCell', { clientId, month: '2026-03', employeeId: ids.mason, nr: '1100', value: 4 })
  await change(ids.engineer, '2026-03-01', { allowance: 120_00 })
  await change(ids.engineer, '2025-12-01', { salary: 4_100_00 })
  await change(ids.clerk, '2026-01-01', { street: 'Neue Straße 5' })
  await change(ids.clerk, '2026-03-01', { jobTitle: 'Bauleitung' })
  // Handed in before the month was final, with the figures of February.
  saveClientSetting(w.db, clientId, 'payroll', { ...payrollSettings(getClient(w.db, clientId)), contributions: 'previous' })
  await w.call('payroll.submitStatement', { clientId, month: '2026-03', insurer: '98000006', ticket: 'T1', date: '2026-03-20' })
  await lock('2026-03')
  await lock('2026-04')
  ;[whole, year] = [await read('2025-11', '2026-04'), await read('2026-01', '2026-04')]
}, 60_000)
afterAll(() => void setSystemTime())

test('both files keep all published rules', () => {
  for (const f of [whole, year]) expect(f.findings.filter((x) => !isCertificate(x))).toEqual([])
})

test('§ 28p SGB IV: hours of building workers fit together, short-time work is not paid time (Anlage 5, 4.8.4.47)', () => {
  // 20 working days of 8 hours, 16 of them short-time work; leave belongs to the time at the hourly rate.
  expect(numbers(slip(year, ids.mason, '2026-02'), 'bezstd', 'zeitlohnstd', 'austd', 'uestd')).toEqual([144_00, 144_00, null, null])
  // 22 working days, five of them ill, and four hours of overtime.
  expect(numbers(slip(year, ids.mason, '2026-03'), 'bezstd', 'zeitlohnstd', 'austd', 'uestd')).toEqual([180_00, 136_00, 40_00, 4_00])
})

test('§ 8 BRTV: leave taken up to the month before, and what is left of both years (Anlage 5, 4.8.4.43)', () => {
  // Two months of 2025 gave 5 days, January 2026 2.5 and February another 2.5; two days were taken in February.
  expect(numbers(slip(year, ids.mason, '2026-02'), 'urlgenom', 'urlunbez', 'urlrestvj', 'urlrest')).toEqual([null, 1_00, 5_00, 2_00])
  expect(numbers(slip(year, ids.mason, '2026-03'), 'urlgenom', 'urlunbez', 'urlrestvj', 'urlrest')).toEqual([2_00, 1_00, 3_00, 5_00])
  expect(numbers(slip(year, ids.clerk, '2026-03'), 'urlgenom', 'urlrestvj', 'urlrest')).toEqual([null, null, null])
})

test('§ 40a Abs. 2 EStG: pay with a flat tax is no amount taxed individually (Anlage 5, 4.8.4.51.14)', () => {
  const [line] = (slip(year, ids.cleaner, '2026-02').anla as Row[]).filter((l) => l.kennzbruttonetto === '0')
  expect([line!.kennzstpfl, ...numbers(line!, 'labtrgges', 'labtrgst', 'labtrgsv')]).toEqual(['2', 450_00, 0, 450_00])
  const [salary] = slip(year, ids.clerk, '2026-02').anla as Row[]
  expect(numbers(salary!, 'labtrgges', 'labtrgst')).toEqual([4_000_00, 4_000_00])
})

test('master data: relatives of the employer, building workers only, the carrier of the accident insurance, days of the Wertguthaben (Anlage 5, 4.7.4)', () => {
  const [mason, clerk, saver] = [ids.mason, ids.clerk, ids.saver].map((id) => of(year, 'DSAN', id).at(-1)!)
  expect([mason!.kennzsta, mason!.kennzbau, mason!.kennzzva]).toEqual(['1', 'J', '2'])
  expect([clerk!.kennzsta, clerk!.kennzbau, clerk!.kennzzva]).toEqual(['', 'N', '2'])
  expect((clerk!.angtst as Row[]).map((h) => [h.bbnruv, h.gtst, h.gtstsatz])).toEqual([['14066582', '900', '070'], ['14066582', '100', '030']])
  expect([saver!.kennzwg, saver!.wgsbg, saver!.wgsfpbeg, saver!.wgsen]).toEqual(['J', '20251101', '20280101', '20280630'])
})

test('a correction shows the same day twice, as the first pay slips knew it and as corrected (Anlage 5, 4.7.4.2)', () => {
  const rows = of(year, 'DSAN', ids.clerk)
  expect(rows.map((r) => [r.gltab, r.str, r.tt])).toEqual([['20260101', 'Weg 1', ''], ['20260101', 'Neue Straße 5', ''], ['20260301', 'Neue Straße 5', 'Bauleitung']])
  expect(rows[0]!.aenddat < rows[1]!.aenddat).toBe(true)
})

test('Grundsätze 4.3.5: a correction for a month before the period brings its whole calendar year along', () => {
  const rows = of(year, 'DSLA', ids.engineer).map((r) => `${r.kj}-${r.km} ${r.kjin}-${r.kmin} ${r.kennzart}`)
  expect(rows).toEqual(['2025-11 2025-11 E', '2025-12 2025-12 E', '2026-01 2026-01 E', '2026-02 2026-02 E', '2025-12 2026-03 K', '2026-01 2026-03 K', '2026-02 2026-03 K', '2026-03 2026-03 E', '2026-04 2026-04 E'])
  expect(of(year, 'DSLA', ids.clerk).map((r) => `${r.kj}-${r.km}`)).toEqual(['2026-01', '2026-02', '2026-03', '2026-04'])
  expect(of(year, 'DSAN', ids.engineer)[0]!.gltab).toBe('20251101')
})

test('the yearly Freibetrag behind the monthly one: 120 € from March are 1,200 € (Anlage 5, 4.8.4.27)', () => {
  expect(numbers(slip(year, ids.engineer, '2026-03'), 'stfrbtrgmtl', 'egstfrbtrg')).toEqual([120_00, 1_200_00])
  expect(numbers(slip(year, ids.engineer, '2026-01'), 'stfrbtrgmtl', 'egstfrbtrg')).toEqual([null, null])
})

test('§ 23b SGB IV: the credit from before the period stands with its first month (Anlage 5, 4.8.4.56)', () => {
  const rows = of(year, 'DSLA', ids.saver)
  // 3,800 € are paid out: 1,712.50 € below the ceiling of 5,512.50 € and 4,250 € below 8,050 €, for two months.
  expect(numbers(rows[0]!.dbvw[0], 'kvsvluft', 'rvsvluft', 'avsvluft', 'pvsvluft', 'kvabgegrsvluftsum', 'rvabgegrsvluftsum')).toEqual([3_425_00, 8_500_00, 8_500_00, 3_425_00, 400_00, 400_00])
  expect(rows.slice(1).map((r) => r.dbvw.length)).toEqual([0, 0, 0])
  expect(of(whole, 'DSLA', ids.saver).map((r) => r.dbvw.length)).toEqual([0, 0, 0, 0, 0, 0])
})

test('§ 3 AAG: name, duty to U1 and the refund rate are named with the day they changed (Anlage 5, 4.4.2 and 4.5)', () => {
  const firm = whole.records.find((r) => r.name === 'DSAG')!.values.anstag as Row[]
  expect(firm.map((r) => [r.gltab, r.namebb1, r.kennzum])).toEqual([['20251101', 'Bau Alt GmbH', '2'], ['20260101', 'Bau Alt GmbH', '1'], ['20260102', 'Bau Neu GmbH', '1']])
  const rates = whole.records.filter((r) => r.name === 'DSEK').map((r) => [r.values.bbnrkk, (r.values.ansatz as Row[]).map((a) => [a.gltab, a.erstsatz])])
  expect(rates).toContainEqual(['67450665', [['20251101', '80']]])
  // Nobody was in U1 any more.
  expect(year.records.filter((r) => r.name === 'DSEK').length).toBe(1)
})

test('§ 23 Abs. 1 SGB IV: after an estimate the difference is named, also when it is zero (Anlage 5, 4.6.3.13)', () => {
  const list = year.records.find((r) => r.name === 'DSBN' && r.values.bbnrezu === '98000006')!.values.anbnw as Row[]
  expect(list.map((s) => [s.zrbeg, s.dbsc.length, s.dbrb.length])).toEqual([['20260101', 0, 0], ['20260201', 0, 0], ['20260301', 1, 0], ['20260401', 0, 1]])
  expect(Object.entries(list[3]!.dbrb[0] as Row).filter(([k]) => k.endsWith('rest')).every(([, v]) => /^[+ 0]*$/.test(String(v)))).toBe(true)
})

test('a trainee who becomes an employee in the month has two entries, tax and pay stand in the last (Anlage 5, 4.8.4.9)', () => {
  const rows = of(year, 'DSLA', ids.learner).filter((r) => r.km === '02')
  // A month with insurance on every day has 30 SV days, also in February (§ 223 Abs. 2 Satz 2 SGB V).
  expect(rows.map((r) => [r.abrnr, r.tagvon, r.tagbis, r.svtg, r.persgr])).toEqual([['01', '01', '15', '15', '102'], ['02', '16', '28', '15', '101']])
  // Ten of twenty working days each: half of 1,200 € and half of 3,000 €.
  expect(rows.map((r) => numbers(r, 'svbrutto', 'kvbrutto', 'gesbrutto'))).toEqual([[600_00, 600_00, 0], [1_500_00, 1_500_00, 2_100_00]])
  expect(rows.map((r) => (r.anla as Row[]).length > 0)).toEqual([false, true])
})

test('§ 7b SGB IV: the question on Wertguthaben is answered by the client, and from the accounts here when nobody has (Anlage 5, page 23)', async () => {
  const answer = async (questions: object | null) => {
    await w.call('payroll.saveAudit', { clientId, settings: { sender: '', contact: { sex: 'W', name: 'Eva Sommer', phone: '0791 12340', email: 'lohn@test.example' }, reason: 1, questions, electronic: false, resultMail: '' } })
    return (await read('2026-01', '2026-04')).records.find((r) => r.name === 'DSFB')?.values.kennzwg
  }
  const base = { wageTaxAudit: false, family: false }
  // One of the people here saves up time.
  expect([await answer(base), await answer({ ...base, credits: 2 }), await answer({ ...base, credits: 3 }), await answer(null)]).toEqual(['1', '2', '3', undefined])
})
