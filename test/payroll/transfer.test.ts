/**
 * Transfer-Kurzarbeitergeld (§ 111 SGB III). Leistungssätze: table of the Bundesagentur für Arbeit from January 2026 (tax class I: 4,000.00 gives 1,600.90 at 60 % and 1,787.67 at 67 %).
 * Rules: Hinweise zum Antragsverfahren Kug and Transfer-Kug 12/2025, Fachliche Weisungen §§ 110, 111 SGB III of 04.05.2026.
 */
import { Database } from 'bun:sqlite'
import { beforeAll, describe, expect, test } from 'bun:test'
import { type RecordInput, zRecord } from '../../src/core/payroll/record.ts'
import { accidentPay, workedHours } from '../../src/core/payroll/accident.ts'
import { certificate } from '../../src/core/payroll/reports.ts'
import { schemeGap } from '../../src/core/payroll/schemeRecord.ts'
import { claimDeadline } from '../../src/core/payroll/shortTime.ts'
import { noConditions, transferChecks, transferFindings } from '../../src/core/payroll/transfer.ts'
import type { Db } from '../../src/server/db.ts'
import { levyClaims } from '../../src/server/modules/payroll/levies.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { payrollSchema } from '../../src/server/modules/payroll/schema.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { type CaseInput, claims, saveCase } from '../../src/server/modules/payroll/shortTime.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
let db: Db
beforeAll(async () => {
  w = await world()
  db = w.db
})
const transfer = { start: '2026-09-01', end: '2027-08-31', registered: '2026-08-20', profiled: '2026-08-25', holidays: 'full' as const }
const moved = (record: Partial<RecordInput> = {}, settings = {}) => person(db, { record: { start: '2026-01-01', transfer, ...record }, settings })
const fixed = (lines: { branch: string; arbeitnehmer: number; arbeitgeber: number; basis: number; alone?: boolean }[], branch: string) => lines.filter((l) => l.branch === branch && l.basis > 0).map((l) => [l.basis, l.arbeitnehmer])

describe('pay in the transfer company', () => {
  test('all hours are lost without an entry: the whole Leistungssatz, 80 % of the lost pay borne by the employer (§ 111 Abs. 2 Satz 2 SGB III)', () => {
    const { slip, line, on } = moved().lock('2026-09')
    // 22 working days, no public holiday in Baden-Württemberg.
    expect(line('6006')).toMatchObject({ name: 'Transfer-Kurzarbeitergeld', quantity: 176, amount: 1_600_90, shortTime: { target: 4_000_00, actual: 0, rate: 2, taxClass: 1 } })
    expect(line('1000')).toBeUndefined()
    expect([slip.gross, slip.payout, slip.sv.employee]).toEqual([0, 1_600_90, 0])
    // § 232a Abs. 2 SGB V, § 163 Abs. 6 SGB VI: 3,200; none for the unemployment insurance.
    expect(fixed(slip.sv.lines, 'rv')).toEqual([[3_200_00, 0]])
    expect(fixed(slip.sv.lines, 'kv')).toEqual([[3_200_00, 0]])
    expect(fixed(slip.sv.lines, 'alv')).toEqual([])
    // Levies only on pay that was really earned (§ 7 Abs. 2 AAG, § 358 Abs. 2 SGB III).
    expect(slip.sv.levies).toBe(0)
    expect(on.claims).toBe(0)
  })
  test('pay by the hour: typed hours of work do not make the month shorter, and the run says so', () => {
    const p = moved({ payKind: 'hourly', salary: 25_00 })
    expect(p.lock('2026-09', [{ nr: '1010', quantity: 16 }]).slip.warnings.filter((t) => t.includes('16 Arbeitsstunden'))).toHaveLength(1)
    expect(p.lock('2026-10', [{ nr: '1010', quantity: 16 }, { nr: '6006', quantity: 160 }]).slip.warnings.filter((t) => t.includes('Arbeitsstunden'))).toEqual([])
  })
  test('67 % with a child', () => {
    expect(moved({ childAllowance: 0.5 }).lock('2026-09').line('6006')!.amount).toBe(1_787_67)
  })
  test('public holidays and vacation stay paid by the employer: no benefit for them (Hinweise 11.4, § 2 Abs. 2 EFZG, § 11 Abs. 1 BUrlG)', () => {
    // April 2026: 22 working days, Good Friday and Easter Monday are paid.
    const april = moved({ transfer: { ...transfer, start: '2026-04-01', end: '2027-03-31', registered: '2026-03-20', profiled: '2026-03-20' } }).lock('2026-04')
    expect(april.line('6006')).toMatchObject({ quantity: 160, shortTime: { target: 4_000_00, actual: 363_64 } })
    expect(april.line('1000')!.amount).toBe(363_64)
    // The table: 1,600.90 less 172.80 for 360.
    expect(april.line('6006')!.amount).toBe(1_428_10)
    const p = moved()
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'vacation', start: '2026-09-07', end: '2026-09-11' })
    expect(p.lock('2026-09').line('6006')!.quantity).toBe(136)
  })
  test('a holiday paid at the level of the benefit only: the claim counts the full pay on both sides (Hinweise 11.4)', () => {
    const own = { ...transfer, start: '2026-04-01', end: '2027-03-31', registered: '2026-03-20', profiled: '2026-03-20', holidays: 'benefit' as const }
    const { line, slip } = moved({ transfer: own }).lock('2026-04')
    expect(line('6006')).toMatchObject({ quantity: 160, amount: 1_428_10, shortTime: { target: 4_000_00, actual: 363_64 } })
    // What the two days would have brought as short-time work: 1,600.90 less 1,428.10.
    expect(line('1084')).toMatchObject({ amount: 172_80, quantity: 16, tax: 'laufend', sv: 'laufend' })
    expect(line('1000')).toBeUndefined()
    expect(slip.sv.regular).toBe(172_80)
    expect(fixed(slip.sv.lines, 'rv').at(-1)).toEqual([2_909_09, 0])
  })
  test('sick in the unit: the benefit goes on for six weeks, then the insurer pays (§ 98 Abs. 2 with § 111 Abs. 4 SGB III)', () => {
    const p = moved()
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2026-09-14', end: '2026-12-31' })
    expect(p.lock('2026-09').line('6006')).toMatchObject({ quantity: 176, amount: 1_600_90 })
    // Six weeks end on 25 October; 3 October is a Saturday: 17 working days, the rest counts on both sides.
    const october = p.lock('2026-10')
    expect(october.line('6006')!.quantity).toBe(136)
    // 17 of 22 days are paid and all of them are lost: nothing is left of the salary, the days with Krankengeld count on both sides.
    expect(october.line('1000')).toBeUndefined()
    expect([october.line('6006')!.shortTime!.target, october.line('6006')!.shortTime!.actual]).toEqual([4_000_00, 909_09])
    expect(p.lock('2026-11').line('6006')).toBeUndefined()
  })
  test('ill since before the change: the hours of the illness belong to the insurer (§ 47b Abs. 4 SGB V)', () => {
    const p = moved()
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2026-08-27', end: '2026-09-04' })
    expect(p.lock('2026-08').slip.warnings.join()).not.toContain('6002')
    const q = moved()
    setAbsence(db, q.client.id, { employeeId: q.employeeId, kind: 'sick', start: '2026-08-27', end: '2026-09-04' })
    saveCase(db, q.client.id, null, unit(), 1)
    q.lock('2026-08')
    const { slip, line } = q.lock('2026-09', [{ nr: '6002', quantity: 32 }])
    expect([line('6002')!.quantity, line('6006')!.quantity]).toEqual([32, 144])
    expect(slip.warnings.join()).not.toContain('Krank seit der Zeit vor dem Übergang')
  })
  test('ill since before the change, nothing entered: a word about it', () => {
    const p = moved()
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2026-08-27', end: '2026-09-04' })
    p.lock('2026-08')
    expect(p.lock('2026-09').slip.warnings.join()).toContain('32 Stunden mit der Lohnart 6002')
  })
  test('the job ends in the month: the pay of the missing days counts on both sides (Hinweise 11.1)', () => {
    const { line } = moved({ end: '2026-09-15', endReason: 'employee' }).lock('2026-09')
    expect(line('6006')!.quantity).toBe(88)
    const { target, actual } = line('6006')!.shortTime!
    expect([target, actual]).toEqual([4_000_00, 2_000_00])
  })
  test('hours entered by hand count instead', () => {
    expect(moved().lock('2026-09', [{ nr: '6006', quantity: 80 }]).line('6006')!.quantity).toBe(80)
  })
  test('a late profiling: the claim begins on the day after it (Fachliche Weisungen 2.10 Abs. 2)', () => {
    expect(moved({ transfer: { ...transfer, profiled: '2026-09-11' } }).lock('2026-09').line('6006')!.quantity).toBe(104)
  })
  test('the supplement of the firm: taxed, free of contributions up to 80 % of the lost pay with the benefit (§ 1 Abs. 1 Nr. 8 SvEV)', () => {
    // 3,200.00 less 1,600.90.
    const { slip, line } = moved().lock('2026-09', [{ nr: '6010', amount: 1_800_00 }])
    expect(line('6010')).toMatchObject({ amount: 1_599_10, tax: 'laufend', sv: 'frei' })
    expect(line('6011')).toMatchObject({ amount: 200_90, sv: 'laufend' })
    expect(slip.sv.regular).toBe(200_90)
  })
  test('the certificate for the tax office names it with the Progressionsvorbehalt (§ 32b Abs. 1 Nr. 1 EStG)', () => {
    const p = moved()
    const { slip } = p.lock('2026-09')
    expect([certificate([slip]).lines['15'], certificate([slip]).lines['15a']]).toEqual([1_600_90, 1_600_90])
  })
  test('not beside Kurzarbeitergeld in the same month, and not without unemployment insurance', () => {
    expect(() => moved().lock('2026-09', [{ nr: '6000', quantity: 8 }])).toThrow('Transfer-Kurzarbeitergeld')
    expect(() => person(db, { record: { start: '2026-01-01', kind: 'minijob', personGroup: '109', contributionGroup: '6500', taxMode: 'flat2', salary: 500_00 } }).lock('2026-09', [{ nr: '6006', quantity: 8 }])).toThrow('Arbeitslosenversicherung')
  })
  test('accident insurance: neither pay nor hours; a professional pension fund gets no monthly pay from the program', () => {
    const { slip } = moved().lock('2026-09')
    expect([accidentPay(slip), workedHours(slip)]).toEqual([0, 0])
    // Also in a firm on short time: 80 of 176 hours are lost.
    expect(workedHours(person(db).lock('2026-09', [{ nr: '6000', quantity: 80 }]).slip)).toBe(96)
    expect(schemeGap(slip)).toContain('Kurzarbeit')
  })
  test('the pay for the notices to the pension insurance: 80 % of the lost pay (§ 163 Abs. 6 SGB VI, § 28a Abs. 3 SGB IV)', async () => {
    const p = moved({ end: '2026-09-30', endReason: 'employee' })
    p.lock('2026-09')
    const list = await w.call<{ reason: string }[]>('payroll.notices', { clientId: p.client.id })
    expect(list.find((n) => n.reason === '30')).toMatchObject({ fields: expect.arrayContaining([['Beitragspflichtiges Bruttoentgelt', '3200 EUR']]) })
  })
  test('ill on lost days: nothing to refund from the U1; the public holidays in the illness are (§ 4 Abs. 2 EFZG, § 1 Abs. 1 AAG)', () => {
    const p = moved({ transfer: { ...transfer, start: '2026-04-01', end: '2027-03-31', registered: '2026-03-20', profiled: '2026-03-20' } }, { since: '2026-04' })
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2026-04-01', end: '2026-04-10' })
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start: '2026-05-11', end: '2026-05-12' })
    p.lock('2026-04')
    p.lock('2026-05')
    // Good Friday and Easter Monday: two of 22 working days of 4,000.00. The program knows the lost hours, nobody has to enter them.
    expect(levyClaims(db, p.client, 2026).map((c) => [c.from, c.pay, c.offHours])).toEqual([['2026-04-01', 363_64, 48]])
  })
})

describe('conditions of the person (§ 111 Abs. 4 SGB III)', () => {
  const asks = (own: Partial<RecordInput>, t: object = {}) => transferFindings(zRecord.parse({ firstName: 'Ina', lastName: 'Vogt', start: '2020-01-01', birthDate: '1980-01-01', salary: 4_000_00, contributionGroup: '1111', transfer: { ...transfer, ...t }, ...own })).map((f) => `${f.level}: ${f.text}`).join('\n')
  test('nothing to say when all is there', () => expect(asks({})).toBe(''))
  test('registered as looking for work and profiled before the change', () => {
    expect(asks({}, { registered: null })).toContain('hint: Transfer-Kurzarbeitergeld: Der Tag der Arbeitsuchendmeldung fehlt')
    expect(asks({}, { registered: '2026-09-02' })).toContain('stop:')
    expect(asks({}, { profiled: null })).toContain('hint: Transfer-Kurzarbeitergeld: Das Profiling fehlt')
    expect(asks({}, { profiled: '2026-09-20' })).toContain('ab dem 21.09.2026')
    expect(asks({}, { profiled: '2026-10-02' })).toContain('innerhalb eines Monats')
  })
  test('at most twelve months, no Minijob, no old-age pension', () => {
    expect(asks({}, { end: '2027-09-30' })).toContain('stop: Transfer-Kurzarbeitergeld: Höchstens zwölf Monate')
    expect(asks({ kind: 'minijob', contributionGroup: '6500', personGroup: '109' })).toContain('stop:')
    expect(asks({ personGroup: '119', contributionGroup: '3301' })).toContain('stop:')
  })
})

const unit = (own: Partial<CaseInput> = {}): CaseInput => ({ kind: 'transfer', department: null, companyNumber: '99000014', kugNumber: 'TK-123456', caseNumber: null, agency: 'Agentur für Arbeit Musterstadt', council: false, start: '2026-09-01', end: '2027-08-31', note: null, conditions: noConditions, ...own })

describe('the unit and its claims', () => {
  test('a claim for each month, without the third of the staff and beside a claim for Kurzarbeitergeld', () => {
    const p = moved({ childAllowance: 0.5 })
    saveCase(db, p.client.id, null, unit(), 1)
    saveCase(db, p.client.id, null, unit({ kind: 'normal', kugNumber: 'K12345678' }), 1)
    p.lock('2026-09')
    const list = claims(db, p.client, '2026-09', '2026-09')
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ kind: 'transfer', case: { kind: 'transfer', kugNumber: 'TK-123456' }, sums: { hours: 176, target: 4_000_00, actual: 0, benefit: 1_787_67, total: 1_787_67 }, people: [{ change: null }] })
    expect(list[0]!.deadline).toBe('2026-12-31')
    expect(claimDeadline('2026-09', 'BW')).toBe('2026-12-31') // § 325 Abs. 3 SGB III
    expect(list[0]!.warnings.filter((x) => /Drittel|§ 104/.test(x))).toEqual([])
  })
  test('at most twelve months for a unit, no extension (§ 111 Abs. 1 Satz 2 SGB III)', () => {
    const p = moved()
    expect(() => saveCase(db, p.client.id, null, unit({ end: '2027-09-30' }), 1)).toThrow('zwölf Monate')
    expect(() => saveCase(db, p.client.id, null, unit({ end: null }), 1)).toThrow('Ende')
    expect(() => saveCase(db, p.client.id, null, unit({ kugNumber: 'K12345678' }), 1)).toThrow('TK-')
  })
  test('who comes later or leaves earlier than the unit is named (Kug 208, 01/2026)', () => {
    const p = moved({ end: '2026-11-15', endReason: 'employee', transfer: { ...transfer, start: '2026-10-05', registered: '2026-10-01', profiled: '2026-10-01' } })
    saveCase(db, p.client.id, null, unit(), 1)
    p.lock('2026-10')
    p.lock('2026-11')
    const change = (m: string) => claims(db, p.client, m, m)[0]!.people[0]!.change
    expect([change('2026-10'), change('2026-11')]).toEqual(['Späterer Eintritt am 05.10.2026', 'Vorzeitiger Austritt am 15.11.2026'])
  })
  test('people without the conditions stand in the claim with a warning', () => {
    const p = moved({ transfer: { ...transfer, registered: null } })
    saveCase(db, p.client.id, null, unit(), 1)
    p.lock('2026-09')
    expect(claims(db, p.client, '2026-09', '2026-09')[0]!.warnings.join()).toContain('Arbeitsuchendmeldung')
  })
})

describe('several units of one carrier', () => {
  test('people belong to the unit that has the name of their department; over the API', async () => {
    const p = moved({ department: 'beE Süd' })
    const clientId = p.client.id
    const data = (own: Partial<CaseInput>) => ({ ...unit(own), companyNumber: '99000014' })
    saveClientSetting(db, clientId, 'payroll', { ...payrollSettings(p.client), companyNumber: '99000014' })
    await w.call('payroll.saveShortTime', { clientId, id: null, data: data({ department: 'beE Nord', kugNumber: '111111' }) })
    await w.call('payroll.saveShortTime', { clientId, id: null, data: data({ department: 'beE Süd', kugNumber: 'tk 222222', conditions: { ...noConditions, reported: '2026-10-02' } }) })
    p.lock('2026-09')
    const { units, claims: list, cases: stored } = await w.call('payroll.shortTime', { clientId, year: 2026 })
    expect(units.map((u: { name: string; people: number }) => [u.name, u.people])).toEqual([['beE Süd', 1], ['beE Nord', 0]])
    expect(stored.map((c: { kugNumber: string }) => c.kugNumber)).toEqual(['TK-222222', 'TK-111111'])
    expect(list).toHaveLength(1)
    expect([list[0].case.department, list[0].warnings.join()]).toEqual(['beE Süd', expect.stringContaining('Die Anzeige ging erst im Oktober 2026 ein')])
  })
})

describe('the checklist (§ 111 SGB III)', () => {
  const all = { agreed: '2026-07-20', advised: '2026-06-10', reported: '2026-08-24', licensedUntil: '2028-12-31', quality: false, finished: null }
  const list = (conditions: object, people: Parameters<typeof transferChecks>[1] = [{ name: 'Vogt, Ina', transfer }]) => transferChecks({ start: '2026-09-01', end: '2027-08-31', conditions: { ...all, ...conditions } }, people, '2026-09-10')
  const state = (conditions: object, key: string) => list(conditions).find((c) => c.key === key)!.state
  test('all in time', () => expect(list({}).filter((c) => c.state !== 'done').map((c) => c.key)).toEqual(['report']))
  test('the final report is open until its day is entered', () => expect([state({}, 'report'), state({ finished: '2027-09-20' }, 'report')]).toEqual(['open', 'done']))
  test('advice comes before the agreement (Abs. 1 Nr. 4)', () => {
    expect([state({ advised: null }, 'advised'), state({ advised: '2026-07-21' }, 'advised')]).toEqual(['open', 'failed'])
  })
  test('no money before the month in which the notice arrived (Abs. 6, § 99 Abs. 2)', () => {
    expect([state({ reported: '2026-09-30' }, 'reported'), state({ reported: '2026-10-01' }, 'reported')]).toEqual(['done', 'failed'])
  })
  test('the licence of the carrier covers the whole time, a unit of the firm itself needs a system of quality (Abs. 3)', () => {
    expect([state({ licensedUntil: '2027-03-31' }, 'quality'), state({ licensedUntil: null }, 'quality'), state({ licensedUntil: null, quality: true }, 'quality')]).toEqual(['failed', 'open', 'done'])
  })
  test('everybody registered and profiled (Abs. 4 Nr. 4)', () => {
    const [registered, profiled] = ['registered', 'profiled'].map((key) => list({}, [{ name: 'Vogt, Ina', transfer }, { name: 'Au, Jan', transfer: { ...transfer, registered: null, profiled: null } }]).find((c) => c.key === key)!)
    expect([registered!.state, registered!.note, profiled!.state]).toEqual(['open', 'Es fehlt: Au, Jan', 'open'])
  })
})

test('the table of short-time work knows the third kind: what was there stays, claims with their case', () => {
  const old = new Database(':memory:')
  old.run('PRAGMA foreign_keys = ON')
  old.run('CREATE TABLE clients (id INTEGER PRIMARY KEY)')
  old.run(payrollSchema.find((s) => s.startsWith('CREATE TABLE payShortTime ('))!)
  old.run('ALTER TABLE payShortTimeClaims ADD COLUMN list TEXT; ALTER TABLE payShortTimeClaims ADD COLUMN ticket TEXT;')
  old.run(`INSERT INTO clients VALUES (1); INSERT INTO payShortTime (id, clientId, kind, companyNumber, kugNumber, start, "end", createdAt) VALUES (7, 1, 'normal', '99000014', 'K12345678', '2026-02-01', '2026-04-30', 'x');
    INSERT INTO payShortTimeClaims (id, caseId, clientId, month, state, amount, submittedAt, list, ticket) VALUES (3, 7, 1, '2026-02', 'submitted', 5, 'y', '{}', 'T1');`)
  old.transaction(() => old.run(payrollSchema.find((s) => s.includes('payShortTimeNew'))!))()
  expect(old.query('SELECT c.id, c.ticket, c.list, s.kugNumber, s.conditions FROM payShortTimeClaims c JOIN payShortTime s ON s.id = c.caseId').all()).toEqual([{ id: 3, ticket: 'T1', list: '{}', kugNumber: 'K12345678', conditions: null }])
  expect(old.query('PRAGMA foreign_key_check').all()).toEqual([])
  expect(() => old.run('DELETE FROM payShortTime')).toThrow('FOREIGN KEY')
  old.run(`INSERT INTO payShortTime (clientId, kind, companyNumber, start, createdAt) VALUES (1, 'transfer', '99000014', '2026-09-01', 'x')`)
})
