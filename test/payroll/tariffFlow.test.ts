/** Pay by a collective table through the whole payroll: record, monthly run, corrections, ledger. */
import { beforeAll, describe, expect, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { newPlace } from '../../src/core/payroll/tariff.ts'
import type { Slip } from '../../src/core/payroll/slip.ts'
import { approveRun, lockRun, runs, storedRun } from '../../src/server/modules/payroll/run.ts'
import { changeEmployee, createEmployee, employee, employees, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { type PayrollSettings, payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { testClient, type World, world } from '../helpers.ts'
import { pensionFund, person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))

const full = [7.8, 7.8, 7.8, 7.8, 7.8, 0, 0]
const half = [3.9, 3.9, 3.9, 3.9, 3.9, 0, 0]
const place = (group: string, step: number, since: string, own: object = {}, table = 'tvoed-vka') => ({ ...newPlace(table, group, step, since), ...own })
const publicPay = (own: Partial<PayrollSettings['publicPay']> = {}): Partial<PayrollSettings> => ({ publicPay: { ...payrollSettings(testClient(w.db)).publicPay, ...own } })
const clerk = (record: Partial<RecordInput>, own: Partial<PayrollSettings['publicPay']> = {}) => person(w.db, { record: { week: full, salary: 0, start: '2024-01-01', ...record }, settings: publicPay(own) })
const amounts = (s: Slip) => Object.fromEntries(s.lines.filter((l) => /^(1[04]|5)/.test(l.nr)).map((l) => [`${l.nr} ${l.tax}/${l.sv}`, l.amount]))
const reconciled = (p: ReturnType<typeof clerk>, month: string) => storedRun(w.db, lockRun(w.db, p.client, approveRun(w.db, p.client, month, { userId: 1 }).id, 1, true))

// By hand from the text of 1 January 2027 (VKA) and the table of 1 May 2026: E 9a, 3,877.94 in step 2 and 4,097.67 in step 3.
test('a year in E 9a: the step in November, the Jahressonderzahlung and the levy of the VBL', () => {
  const p = clerk({ start: '2024-11-15', tariff: place('E9a', 2, '2024-11-15') }, { funds: [pensionFund({ iban: 'DE02120300000000202051' })] })
  for (let m = 1; m <= 10; m++) p.lock(`2026-${String(m).padStart(2, '0')}`)
  const { slip } = p.lock('2026-11')
  const of = (nr: string) => slip.lines.filter((l) => l.nr === nr).reduce((n, l) => n + l.amount, 0)
  // Two years are over on 15 November: paid from 1 November (§ 16 Abs. 3, § 17 Abs. 1).
  expect(slip.grade).toContain('Stufe 3')
  // § 20 (VKA): 85 % of 3 × 3,877.94 ÷ 3 = 3,296.25
  expect([slip.gross - of('1450'), of('1450')]).toEqual([4_097_67, 3_296_25])
  // 7,393.92 × 5.49 % = 405.93 and × 1.81 % = 133.83
  expect([of('5140'), of('5141')]).toEqual([405_93, 133_83])
  // § 3 Nr. 56 EStG: 4 % of 101,400 = 4,056 a year; ten months have used 2,105.80. All of it stays free.
  expect(new Set(slip.lines.filter((l) => l.nr === '5140').map((l) => l.tax))).toEqual(new Set(['frei']))
})

describe('pay from the table', () => {
  test('every page reads the right salary', () => {
    const p = clerk({ tariff: place('E9b', 3, '2024-06-01'), week: half })
    // E 9b step 3: 4,089.07 from April 2025, 4,203.56 from May 2026, half of it.
    expect(employee(w.db, p.client.id, p.employeeId, '2026-06-01').salary).toBe(2_101_78)
    expect(employees(w.db, p.client.id, { date: '2026-04-30' })[0]!.salary).toBe(2_044_54)
    expect(p.lock('2026-06').line('1000')).toMatchObject({ amount: 2_101_78 })
  })
  test('a step reached in the middle of a month pays from its first day; hours that change inside are cut by calendar days', () => {
    const p = clerk({ tariff: place('E9b', 2, '2024-06-20') })
    expect(p.lock('2026-05').slip.gross).toBe(4_039_01)
    changeEmployee(w.db, p.client.id, p.employeeId, { week: half }, { validFrom: '2026-06-16' })
    // 15 of 30 days at 4,203.56 and 15 at 2,101.78 (§ 24 Abs. 3 TVöD)
    const line = p.lock('2026-06').line('1000')!
    expect(line.amount).toBe(2_101_78 + 1_050_89)
    expect(line.how.join(' ')).toContain('TVöD Kommunen (VKA), Gruppe E9b, Stufe 3, 19,5 von 39 Stunden')
  })
  test('a later place in the table leads to a correction with the next run', () => {
    const p = clerk({ tariff: place('E8', 3, '2024-01-01') })
    p.lock('2026-05')
    changeEmployee(w.db, p.client.id, p.employeeId, { tariff: place('E8', 4, '2026-05-01') }, { validFrom: '2026-05-01' })
    const rows = reconciled(p, '2026-06')
    expect(rows.map((r) => [r.month, r.slip.gross - (r.before?.gross ?? 0)])).toEqual([['2026-05', 3_992_40 - 3_843_36], ['2026-06', 3_992_40]])
  })
  test('allowances of the nursing table are lines of their own, cut like the pay', () => {
    const p = clerk({ tariff: place('P8', 3, '2025-01-01', {}, 'tvoed-vka-p') })
    setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'unpaid', start: '2026-06-01', end: '2026-06-15' })
    const { slip } = p.lock('2026-06')
    // BW: 35.00 instead of 25.00. Half of 141.82 and 35.00.
    expect(slip.lines.filter((l) => l.nr === '1420').map((l) => [l.name, l.amount])).toEqual([['Pflegezulage', 70_91], ['Zulage für Pflegekräfte', 17_50]])
  })
  test('wrong places are refused', async () => {
    const { id } = testClient(w.db, { state: 'HE' })
    const make = (tariff: object) => w.call('payroll.createPerson', { clientId: id, record: { firstName: 'A', lastName: 'B', start: '2026-01-01', tariff } })
    await expect(make(place('E99', 1, '2026-01-01'))).rejects.toThrow('Die Gruppe E99 gibt es')
    await expect(make(place('E1', 1, '2026-01-01'))).rejects.toThrow('keine Stufe 1')
    await expect(make(place('E9b', 3, '2026-01-01', {}, 'tvl'))).rejects.toThrow('volle Wochenarbeitszeit')
    await expect(make(place('L1', 1, '2026-01-01', {}, 'own:999'))).rejects.toThrow('gibt es nicht')
  })
})

describe('public service', () => {
  test('VBL West, example of the Regierungspräsidium Kassel 01/2026: 7,900 €', () => {
    // Pay typed by hand would do: the table only says who is insured.
    const p = clerk({ tariff: place('E15', 1, '2025-12-01', { guarantee: 0 }) }, { funds: [pensionFund({ iban: 'DE02120300000000202051' })] })
    const extra = 7_900_00 - 5_669_12
    const { slip } = p.lock('2026-01', [{ nr: '1310', amount: extra }])
    expect(slip.taxable.regular).toBe(7_903_68)
    expect(slip.sv.regular).toBe(8_265_95)
    expect(slip.tax.flat).toMatchObject([{ nr: '5140', rate: 20, base: 92_03 }])
    expect(slip.lines.find((l) => l.nr === '5141')!.amount).toBe(142_99)
    expect(slip.lines.filter((l) => l.nr === '5140').reduce((n, l) => n + l.amount, 0)).toBe(433_71)
    // The own part comes out of the net pay.
    expect(slip.payout).toBe(slip.net - 142_99)
  })
  test('VBL East: funded contributions are free by § 3 Nr. 63 and use up the limit of the levy', async () => {
    const p = clerk({ tariff: place('E8', 3, '2025-12-01') }, { funds: [pensionFund({ kind: 'vbl-ost' })] })
    // 3,738.68: 2 % employer 74.77, 4.25 % employee 158.89, levy 1.06 % 39.63
    expect(amounts(p.lock('2026-01').slip)).toEqual({ '1000 laufend/laufend': 3_738_68, '5130 frei/frei': 74_77, '5100 frei/frei': 158_89, '5140 frei/laufend': 26_33, '5140 frei/frei': 13_30 })
    expect(await w.call('payroll.fundYear', { clientId: p.client.id, year: 2026, fund: 'k1' })).toMatchObject([{ capital: 74_77, capitalOwn: 158_89, levy: 39_63, levyOwn: 0 }])
  })
  test('the fund gets one payment for everybody, and the year on a list', async () => {
    const p = clerk({ tariff: place('E8', 3, '2025-12-01') }, { funds: [pensionFund({ iban: 'DE02120300000000202051', member: '4711' })] })
    createEmployee(w.db, p.client.id, { firstName: 'Lea', lastName: 'Zwei', birthDate: '1990-01-01', start: '2026-01-01', week: full, taxClass: 1, insurer: '67450665', tariff: place('E8', 3, '2026-01-01') })
    const clientId = p.client.id
    const run = lockRun(w.db, p.client, approveRun(w.db, p.client, '2026-01', { userId: 1 }).id, 1, true)
    const list = (await w.call('payroll.payments', { clientId, runId: run.id })).filter((x: { group: string }) => x.group === 'plan')
    // 7.30 % of 3,738.68, once for each person: 205.25 + 67.67
    expect(list.map((x: { amount: number; text: string; problem: string | null }) => [x.amount, x.text, x.problem])).toEqual([[2 * 272_92, '4711 Zusatzversorgung Januar 2026', null]])
    const rows = await w.call('payroll.fundYear', { clientId, year: 2026, fund: 'k1' })
    expect(rows.map((r: { months: number; pensionable: number; levy: number; levyOwn: number }) => [r.months, r.pensionable, r.levy, r.levyOwn])).toEqual([[1, 3_738_68, 205_25, 67_67], [1, 3_738_68, 205_25, 67_67]])
    const file = await (await w.fetch(`payroll/${clientId}/fund?year=2026`)).text()
    expect(file).toContain('3738,68')
  })
  test('Jahressonderzahlung in November: 85 % of July to September, a twelfth less for a month without pay', () => {
    const p = clerk({ tariff: place('E8', 3, '2025-12-01'), start: '2025-12-01' })
    setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'unpaid', start: '2026-02-01', end: '2026-02-28' })
    for (const m of ['07', '08', '09', '10']) p.lock(`2026-${m}`, m === '08' ? [{ nr: '1100', quantity: 10 }, { nr: '1310', amount: 100_00 }] : [])
    // § 24 Abs. 3 TVöD: 3,843.36 / (4.348 × 39) = 22.67 an hour; overtime does not count for the average.
    const august = storedRun(w.db, runs(w.db, p.client.id).find((r) => r.month === '2026-08')!)[0]!.slip
    expect(august.lines.find((l) => l.nr === '1100')!.amount).toBe(226_70)
    const { slip, line } = p.lock('2026-11')
    // (3 × 3,843.36 + 100.00) / 3 = 3,876.69; 85 % = 3,295.19; 11/12
    expect(line('1450')).toMatchObject({ amount: 3_020_59, tax: 'sonstig', sv: 'einmal' })
    expect(slip.taxable.once).toBe(3_020_59)
    expect(p.lock('2026-12').line('1450')).toBeUndefined()
  })
  test('employed until November only: no Jahressonderzahlung; begun in October: November counts', () => {
    expect(clerk({ tariff: place('E8', 3, '2025-12-01'), end: '2026-11-30' }).lock('2026-11').line('1450')).toBeUndefined()
    const late = clerk({ tariff: place('E8', 3, '2026-10-10'), start: '2026-10-10' }).lock('2026-11').line('1450')!
    // Nine months without pay: 3,843.36 × 85 % × 3/12
    expect(late.amount).toBe(816_72)
  })
  test('a typed amount replaces the calculated one', () => {
    expect(clerk({ tariff: place('E8', 3, '2025-12-01') }).lock('2026-11', [{ nr: '1450', amount: 1_000_00 }]).slip.lines.filter((l) => l.nr === '1450').map((l) => l.amount)).toEqual([1_000_00])
  })
  test('savings: 6.65 € of the employer come out of the agreed total, half of it for half the hours (§ 23 Abs. 1 TVöD)', () => {
    for (const [week, share] of [[full, 6_65], [half, 3_33]] as const) {
      const p = clerk({ tariff: place('E8', 3, '2025-12-01'), week: [...week] })
      w.db.insert('payPlans', { employeeId: p.employeeId, clientId: p.client.id, kind: 'vwl', provider: 'Bausparkasse', employee: 40_00, employer: 0, start: '2025-01-01' })
      const { line } = p.lock('2026-06')
      expect([line('5000')!.amount, line('5010')!.amount]).toEqual([share, 40_00])
    }
  })
  test('Leistungsentgelt: 2 % of last year, shared by table pay and rating, paid as a movement', async () => {
    const p = person(w.db, { record: { week: full, salary: 0, start: '2024-01-01', tariff: place('E8', 3, '2024-01-01') }, settings: publicPay(), year: 2025 })
    p.lock('2025-11')
    p.lock('2025-12')
    const clientId = p.client.id
    // November with the Jahressonderzahlung: only the table pay counts. 2 × 3,738.68 × 2 %
    const pool = await w.call('payroll.bonusPool', { clientId, year: 2026 })
    expect([pool.earned, pool.months, pool.total, pool.rows[0].amount]).toEqual([7_477_36, 2, 149_55, 149_55])
    await w.call('payroll.saveBonusPool', { clientId, year: 2026, percent: 2, base: 50_000_00, carry: null, mode: 'flat', ratings: {} })
    // Without an agreement at the workplace: 6 % of September's 3,843.36, the rest goes into the next pool.
    await w.call('payroll.payBonus', { clientId, year: 2026, month: '2026-12' })
    const after = await w.call('payroll.bonusPool', { clientId, year: 2026 })
    expect([after.paidTotal, after.rest]).toEqual([230_60, 1_000_00 - 230_60])
    expect((await w.call('payroll.bonusPool', { clientId, year: 2027 })).before).toBe(1_000_00 - 230_60)
    // Open it moves to another month, once paid it stays.
    w.db.insert('fiscalYears', { ...w.db.one<Record<string, string | number>>('SELECT * FROM fiscalYears WHERE clientId = ?', [clientId])!, id: undefined, start: '2026-01-01', end: '2026-12-31' })
    await w.call('payroll.payBonus', { clientId, year: 2026, month: '2026-01' })
    p.lock('2026-01')
    for (const again of [w.call('payroll.payBonus', { clientId, year: 2026, month: '2026-02' }), w.call('payroll.dropBonus', { clientId, year: 2026 })]) await expect(again).rejects.toThrow('Januar 2026 schon abgerechnet')
    expect(await w.call('payroll.bonusPool', { clientId, year: 2026 })).toMatchObject({ paidTotal: 230_60, settled: true })
  })
})

describe('own tables', () => {
  const table = (own: object = {}) => ({
    name: 'Haustarif', unit: 'month', groups: ['L1', 'L2'], steps: [{ months: [12, null] }], stepFrom: 'month', up: 'same', timeUp: 'restart',
    versions: [{ from: '2026-01-01', to: null, hours: 40, amounts: { L1: [2_800_00, 2_950_00], L2: [3_200_00, 3_400_00] }, allowances: [{ name: 'Schichtzulage', groups: ['L1'], amount: null, percent: 5 }] }], ...own,
  })
  const v2 = { from: '2026-07-01', to: null, hours: 40, amounts: { L1: [2_900_00, 3_050_00], L2: [3_300_00, 3_500_00] }, allowances: [] }
  test('a new version corrects the months that are already paid; a used table stays', async () => {
    const p = clerk({ salary: 1_00 })
    const clientId = p.client.id
    const { id } = await w.call('payroll.saveTariff', { clientId, table: table() })
    changeEmployee(w.db, clientId, p.employeeId, { week: [8, 8, 8, 8, 8, 0, 0], tariff: place('L1', 1, '2025-09-01', {}, id) }, { validFrom: '2026-07-01' })
    expect(p.lock('2026-07').slip.gross).toBe(2_940_00)
    await w.call('payroll.saveTariff', { clientId, id: Number(id.slice(4)), table: table({ versions: [...table().versions, v2] }) })
    expect(reconciled(p, '2026-08').map((r) => [r.month, r.slip.gross])).toEqual([['2026-07', 2_900_00], ['2026-08', 2_900_00]])
    // A year in step 1 is over in September.
    expect(p.lock('2026-09').slip.gross).toBe(3_050_00)
    await expect(w.call('payroll.removeTariff', { clientId, id: Number(id.slice(4)) })).rejects.toThrow('bleibt deshalb erhalten')
    await expect(w.call('payroll.saveTariff', { clientId, id: Number(id.slice(4)), table: { ...table(), groups: ['L2'] } })).rejects.toThrow('In der Gruppe L1 sind Mitarbeiter')
    const seen = await w.call('payroll.person', { clientId, id: p.employeeId })
    expect(seen.changes.filter((c: { derived?: boolean }) => c.derived).map((c: { validFrom: string; note: string }) => [c.validFrom, c.note])).toEqual([['2026-09-01', 'Stufe 2 nach Tarif']])
  })
  test('a table by the hour', async () => {
    const p = clerk({ week: [8, 8, 8, 8, 8, 0, 0] })
    const { id } = await w.call('payroll.saveTariff', { clientId: p.client.id, table: table({ unit: 'hour', versions: [{ from: '2026-01-01', hours: null, amounts: { L1: [18_00, 19_00], L2: [20_00] }, allowances: [{ name: 'Montage', amount: 1_00 }] }] }) })
    changeEmployee(w.db, p.client.id, p.employeeId, { tariff: place('L1', 1, '2026-06-01', {}, id) }, { validFrom: '2026-06-01' })
    // June 2026 has 22 working days.
    const { line } = p.lock('2026-06')
    expect([line('1010')!.amount, line('1420')!.amount]).toEqual([176 * 18_00, 176 * 1_00])
  })
  test('another client neither sees nor uses it', async () => {
    const [a, b] = [testClient(w.db), testClient(w.db)]
    const { id } = await w.call('payroll.saveTariff', { clientId: a.id, table: table() })
    expect((await w.call('payroll.tariffs', { clientId: b.id })).own).toEqual([])
    await expect(w.call('payroll.saveTariff', { clientId: b.id, id: Number(id.slice(4)), table: table() })).rejects.toThrow('gibt es nicht')
    await expect(w.call('payroll.removeTariff', { clientId: b.id, id: Number(id.slice(4)) })).rejects.toThrow('gibt es nicht')
  })
})
