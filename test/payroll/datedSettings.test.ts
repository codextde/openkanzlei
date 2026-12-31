import { beforeEach, describe, expect, test } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import type { Slip } from '../../src/core/payroll/slip.ts'
import { getClient, writeAudit } from '../../src/server/access.ts'
import type { Db } from '../../src/server/db.ts'
import { addFirmEvent, removeFirmEvent } from '../../src/server/modules/payroll/firmEvents.ts'
import { storedRun, runs } from '../../src/server/modules/payroll/run.ts'
import { payrollSchema } from '../../src/server/modules/payroll/schema.ts'
import { createEmployee } from '../../src/server/modules/payroll/service.ts'
import { datedOf, payrollSettings, wageTypes } from '../../src/server/modules/payroll/settings.ts'
import { svItems } from '../../src/server/modules/payroll/svFiles.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
let db: Db
beforeEach(async () => {
  w = await world()
  db = w.db
})
const make = (record: Partial<RecordInput> = {}) => person(db, { record: { parent: true, ...record } })
type Person = ReturnType<typeof make>
const settings = (p: Person) => payrollSettings(getClient(db, p.client.id))
const save = (p: Person, patch: Partial<ReturnType<typeof payrollSettings>>, from?: string) => w.call('payroll.saveSettings', { clientId: p.client.id, settings: { ...settings(p), ...patch }, ...(from ? { from } : {}) })
const levy = (s: Slip, branch: string) => s.sv.lines.filter((l) => l.branch === branch).reduce((n, l) => n + l.gesamt, 0)
const marks = (p: Person) => db.all<{ month: string; reason: string }>('SELECT month, reason FROM payRecalc WHERE clientId = ? ORDER BY month', [p.client.id])
/** Every slip of the last run, by month. */
const lastRun = (p: Person) => Object.fromEntries(storedRun(db, runs(db, p.client.id)[0]!).map((r) => [r.month, r.slip]))

describe('settings with a day they apply from', () => {
  test('closed months keep the old ones, also when they are calculated again', async () => {
    const p = make()
    // AOK Baden-Württemberg 2026: 2.8 % of 4,000; insolvency levy 0.15 %.
    expect([levy(p.lock('2026-01').slip, 'u1'), levy(p.lock('2026-02').slip, 'u1')]).toEqual([112_00, 112_00])
    await save(p, { u1: false })
    expect([settings(p).before.map((b) => [b.until, b.values.u1]), marks(p)]).toEqual([[['2026-02', true]], []])
    // January is calculated again and still bears U1: nothing to correct.
    db.run('INSERT INTO payRecalc (clientId, employeeId, month, reason) VALUES (?, ?, ?, ?)', [p.client.id, p.employeeId, '2026-01', 'Test'])
    expect(levy(p.lock('2026-03').slip, 'u1')).toBe(0)
    expect(Object.keys(lastRun(p))).toEqual(['2026-03'])
  })
  test('a change for a closed month goes into the next run as a correction', async () => {
    const p = make()
    p.lock('2026-01')
    p.lock('2026-02')
    await save(p, { insolvency: false }, '2026-02')
    expect(marks(p)).toEqual([{ month: '2026-02', reason: 'Lohn-Einstellungen geändert' }])
    p.lock('2026-03')
    const all = lastRun(p)
    expect(Object.keys(all).sort()).toEqual(['2026-02', '2026-03'])
    expect([levy(all['2026-02']!, 'insolvenzgeld'), levy(all['2026-03']!, 'insolvenzgeld')]).toEqual([0, 0])
  })
  test('saving twice for the same month keeps one entry, and other fields none', async () => {
    const p = make()
    p.lock('2026-01')
    await save(p, { u1: false })
    await save(p, { u1: true, partial: 'calendar' })
    await save(p, { contact: 'Kim Muster' })
    expect(settings(p).before.map((b) => [b.until, b.values.u1, b.values.partial])).toEqual([['2026-01', true, 'workdays']])
    await expect(save(p, { u1: false }, '2026-07')).rejects.toThrow('nächsten offenen Monat')
  })
  test('without a closed month there is nothing to keep', async () => {
    const p = make()
    await save(p, { u1: false })
    expect(settings(p).before).toEqual([])
  })
})

describe('wage types with a history', () => {
  const type = async (p: Person, nr: string) => {
    const { own: _, standard: __, hidden: ___, calculated: ____, counted: _____, ...w1 } = (await w.call('payroll.wageTypes', { clientId: p.client.id })).find((x: { nr: string }) => x.nr === nr)
    return { clientId: p.client.id, unit: 'amount', percent: 100, rate: null, ...w1 }
  }
  test('a changed wage type counts from the first open month, or from the chosen one with a correction', async () => {
    const p = make()
    p.lock('2026-01', [{ nr: '1300', amount: 100_00 }])
    p.lock('2026-02')
    const own = await type(p, '1300')
    await w.call('payroll.saveWageType', { ...own, sv: 'frei' })
    expect([wageTypes(db, p.client.id, '2026-02').get('1300')!.sv, wageTypes(db, p.client.id).get('1300')!.sv, marks(p)]).toEqual([own.sv, 'frei', []])
    await w.call('payroll.saveWageType', { ...own, sv: 'frei', from: '2026-01' })
    expect(marks(p)).toEqual([{ month: '2026-01', reason: 'Lohnart 1300 geändert' }])
    p.lock('2026-03')
    expect(lastRun(p)['2026-01']!.sv.regular).toBe(4_000_00)
    // Back to the standard: the closed months keep what they were paid with.
    await w.call('payroll.resetWageType', { clientId: p.client.id, nr: '1300' })
    expect([wageTypes(db, p.client.id, '2026-03').get('1300')!.sv, wageTypes(db, p.client.id).get('1300')!.sv, wageTypes(db, p.client.id).get('1300')!.own]).toEqual(['frei', own.sv, undefined])
  })
  test('the log keeps what was changed', async () => {
    const p = make()
    await w.call('payroll.saveWageType', { ...(await type(p, '1300')), sv: 'frei' })
    const entry = db.value<string>("SELECT data FROM auditLog WHERE entity = 'wageType' ORDER BY id DESC LIMIT 1")!
    expect(JSON.parse(entry)).toMatchObject({ sv: { after: 'frei' } })
  })
})

describe('levies (§§ 1, 7, 12 AAG, § 358 SGB III)', () => {
  test('a refund the insurer does not offer stops the run', async () => {
    const p = make({ iban: 'DE02120300000000202051', taxIdNumber: '86095742719' })
    db.run("UPDATE clients SET settings = json_set(settings, '$.payroll', json(?)) WHERE id = ?", [JSON.stringify({ ...settings(p), u1Refund: { '67450665': 55 } }), p.client.id])
    const month = await w.call('payroll.month', { clientId: p.client.id, month: '2026-01' })
    expect(month.firm).toEqual([expect.stringContaining('keine Erstattung von 55 %')])
    await expect(w.call('payroll.approve', { clientId: p.client.id, month: '2026-01' })).rejects.toThrow('50 %, 60 %, 70 %, 80 %')
    await save(p, { u1Refund: { '67450665': 80 } })
    expect(levy(p.lock('2026-01').slip, 'u1')).toBe(162_00)
  })
  test('the insurers of the BKK-Landesverband Mitte share one choice', async () => {
    // Bergische Krankenkasse and BKK B. Braun Aesculap.
    const [a, b] = ['42039708', '47034975']
    const p = make({ insurer: a })
    createEmployee(db, p.client.id, { firstName: 'Ada', lastName: 'Zweite', birthDate: '1990-01-01', start: '2024-01-01', salary: 3_000_00, taxClass: 1, insurer: b, sex: 'w', parent: true })
    db.run("UPDATE clients SET settings = json_set(settings, '$.payroll', json(?)) WHERE id = ?", [JSON.stringify({ ...settings(p), u1Refund: { [a]: 80 } }), p.client.id])
    expect((await w.call('payroll.month', { clientId: p.client.id, month: '2026-01' })).firm).toEqual([expect.stringContaining('gemeinsam über den BKK-Landesverband Mitte')])
    await save(p, { u1Refund: { '01029094': 80 } })
    expect((await w.call('payroll.month', { clientId: p.client.id, month: '2026-01' })).firm).toEqual([])
  })
  test('a person can be left out of a levy the firm pays', () => {
    const { slip } = make({ noLevies: ['u1', 'insolvency'] }).lock('2026-01')
    expect([levy(slip, 'u1'), levy(slip, 'u2'), levy(slip, 'insolvenzgeld')]).toEqual([0, 17_60, 0])
  })
  test('a fund of the trade takes U1 and U2 instead of the insurer', async () => {
    const p = make()
    await save(p, { levyFund: { name: 'Ausgleichskasse Handwerk', member: 'M 77', iban: 'DE02120300000000202051', u1: 1.5, u2: 0.3 } })
    const m = p.lock('2026-01')
    // 1.5 % and 0.3 % of 4,000.
    expect([levy(m.slip, 'u1'), levy(m.slip, 'u2'), m.line('5180')!.amount, m.line('5180')!.payee!.name]).toEqual([0, 0, 72_00, 'Ausgleichskasse Handwerk'])
    expect(m.on.claims).toBe(72_00)
    const run = runs(db, p.client.id)[0]!
    const payments = async (runId: number) => (await w.call('payroll.payments', { clientId: p.client.id, runId })).filter((x: { name: string }) => x.name.startsWith('Ausgleich'))
    expect(await payments(run.id)).toMatchObject([{ amount: 72_00, iban: 'DE02120300000000202051' }])
    // It never was a member: the fund owes the month.
    await save(p, { levyFund: null }, '2026-01')
    expect(p.lock('2026-02').on.claims).toBe(0)
    const [back] = await payments(runs(db, p.client.id)[0]!.id)
    expect(back).toMatchObject({ amount: -72_00, problem: null, other: expect.stringContaining('Guthaben') })
  })
  test('released after an insolvency: no insolvency levy, and the statement carries its mark', async () => {
    const p = make()
    await save(p, { releasedOnly: true, companyNumber: '99000014' })
    expect(levy(p.lock('2026-01').slip, 'insolvenzgeld')).toBe(0)
    const item = svItems(db, getClient(db, p.client.id), '2026-01', '2026-01-28T08:00:00').find((x) => x.procedure === 'statement')!
    const values = item.record.values as Record<string, unknown>
    expect([values.keinsbn, values.insgu ?? 0]).toEqual([1, 0])
  })
})

// § 358 SGB III, circular of 3 November 2010, 2.1: from the opening on the firm pays no levy any more. 0.15 percent of 4,000 are 6.00.
describe('the levy ends with the insolvency, whatever happens to the settings', () => {
  const insolvent = (p: Person, day: string) => addFirmEvent(db, getClient(db, p.client.id), { kind: 'insolvency', day }, 1)
  const mistake = (p: Person) => removeFirmEvent(db, getClient(db, p.client.id), 'insolvency')
  const due = (p: Person, ...months: string[]) => months.map((m) => levy(p.lock(m).slip, 'insolvenzgeld'))

  test('another setting is changed after the opening was entered', async () => {
    const p = make()
    p.lock('2026-06')
    insolvent(p, '2026-08-01')
    await save(p, { partial: 'thirty' })
    expect(due(p, '2026-07', '2026-08', '2026-09')).toEqual([6_00, 0, 0])
  })
  test('the same before any month is closed: the days up to the opening count', async () => {
    const p = make()
    insolvent(p, '2026-07-16')
    await save(p, { partial: 'thirty' })
    // 4,000 × 15/31 = 1,935.48.
    expect(due(p, '2026-07', '2026-08')).toEqual([2_90, 0])
  })
  test('an opening entered by mistake leaves nothing behind', async () => {
    const p = make()
    p.lock('2026-06')
    insolvent(p, '2026-07-16')
    await save(p, { partial: 'thirty' })
    mistake(p)
    expect(due(p, '2026-07', '2026-08')).toEqual([6_00, 6_00])
  })
  test('without the levy there is none before the opening either', async () => {
    const p = make()
    await save(p, { insolvency: false })
    insolvent(p, '2026-08-01')
    expect(due(p, '2026-07', '2026-08')).toEqual([0, 0])
  })

  /** What versions 0.3.0 and 0.3.1 did: the end stood in the settings. */
  describe('settings of 0.3', () => {
    const move = payrollSchema.find((s) => s.includes("'$.payroll.insolvency'"))!
    const store = (p: Person, patch: Partial<ReturnType<typeof payrollSettings>>) => db.run("UPDATE clients SET settings = json_set(settings, '$.payroll', json(?)) WHERE id = ?", [JSON.stringify({ ...settings(p), ...patch }), p.client.id])
    const entry = (p: Person, until: string, insolvency: boolean) => ({ until, values: { ...datedOf(settings(p)), insolvency } })
    const opened = [{ kind: 'insolvency' as const, day: '2026-08-01' }]
    const levies = (p: Person) => [settings(p).insolvency, settings(p).before.map((b) => [b.until, b.values.insolvency])]

    test('the end that was stored with the opening is taken back', () => {
      const p = make()
      p.lock('2026-06')
      store(p, { insolvency: false, events: opened, before: [entry(p, '2026-08', true)] })
      db.raw.run(move)
      expect(levies(p)).toEqual([true, [['2026-08', true]]])
      expect(due(p, '2026-07', '2026-08', '2026-09')).toEqual([6_00, 0, 0])
    })
    test('also when another change had already taken the months before with it, and a second run changes nothing', async () => {
      const p = make()
      p.lock('2026-06')
      // Saved from July on, and again from September on: July was closed without the levy.
      store(p, { insolvency: false, events: opened, before: [entry(p, '2026-06', true), entry(p, '2026-08', false)] })
      expect(levy(p.lock('2026-07').slip, 'insolvenzgeld')).toBe(0)
      db.raw.run(move)
      const repaired = settings(p)
      db.raw.run(move)
      expect(settings(p)).toEqual(repaired)
      expect(levies(p)).toEqual([true, [['2026-06', true], ['2026-08', true]]])
      // The closed month stays as it is until somebody asks for it.
      expect(marks(p)).toEqual([])
      expect((await w.call('payroll.recheck', { clientId: p.client.id, from: '2026-01' })).people).toMatchObject([{ employeeId: p.employeeId, months: [{ month: '2026-07', payout: 0 }] }])
      await w.call('payroll.finishRecheck', { clientId: p.client.id, from: '2026-01', employeeIds: [p.employeeId] })
      p.lock('2026-08')
      expect(Object.entries(lastRun(p)).map(([m, s]) => [m, levy(s, 'insolvenzgeld')])).toEqual([['2026-07', 6_00], ['2026-08', 0]])
    })
    test('an event that is gone again is known from the log', () => {
      const p = make()
      store(p, { insolvency: false, before: [entry(p, '2026-06', true), entry(p, '2026-07', false)] })
      writeAudit(db, 1, p.client.id, 'create', 'payrollEvent', 'insolvency', { day: '2026-07-16', ended: 0 })
      writeAudit(db, 1, p.client.id, 'delete', 'payrollEvent', 'insolvency')
      db.raw.run(move)
      expect(due(p, '2026-07')).toEqual([6_00])
    })
    test('whoever never paid the levy keeps that, also after a mistake that was taken out', () => {
      const p = make()
      store(p, { insolvency: false, before: [] })
      writeAudit(db, 1, p.client.id, 'create', 'payrollEvent', 'insolvency', { day: '2026-07-16', ended: 0 })
      writeAudit(db, 1, p.client.id, 'delete', 'payrollEvent', 'insolvency')
      db.raw.run(move)
      expect(due(p, '2026-07')).toEqual([0])
    })
    test('who pays no levy without an insolvency, and a municipality, keep that', () => {
      const [p, town] = [make(), make()]
      store(p, { insolvency: false, before: [entry(p, '2026-03', true)] })
      store(town, { insolvency: false, events: opened })
      db.run("UPDATE clients SET legalForm = 'kommune' WHERE id = ?", [town.client.id])
      db.raw.run(move)
      expect([levies(p), levies(town)]).toEqual([[false, [['2026-03', true]]], [false, []]])
    })
  })
})
