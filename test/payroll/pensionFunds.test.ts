/** Several pension funds of the public service for one client: change inside a month, shared limits, payments, notices, and the way from a single fund. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { newPlace } from '../../src/core/payroll/tariff.ts'
import { splitLevies } from '../../src/core/payroll/tariffFund.ts'
import { sumLines } from '../../src/core/payroll/slip.ts'
import { getClient } from '../../src/server/access.ts'
import { payrollSchema } from '../../src/server/modules/payroll/schema.ts'
import { employee, recalcFrom } from '../../src/server/modules/payroll/service.ts'
import { payrollSettings, type PensionFund } from '../../src/server/modules/payroll/settings.ts'
import { testClient, type World, world } from '../helpers.ts'
import { pensionFund, person } from './locked.ts'

const IBAN = ['DE02120300000000202051', 'DE75512108001245126199'] as const
const week = [7.8, 7.8, 7.8, 7.8, 7.8, 0, 0]
const west = pensionFund({ iban: IBAN[0], member: '4102208' })
const town = pensionFund({ id: 'k2', kind: 'own', name: 'ZVK Musterland', iban: IBAN[1], member: '815', rates: [{ from: '2026-01', levy: 5, levyOwn: 0, capital: 2, capitalOwn: 1, restructuring: 1.5 }] })
let w: World
beforeAll(async () => void (w = await world()))

/** A table with 3,000.00 a month, so that every amount follows from the rates. */
const flat = { name: 'Haustarif', unit: 'month', groups: ['A'], steps: [{ months: [null] }], stepFrom: 'month', up: 'same', timeUp: 'restart', versions: [{ from: '2025-01-01', to: null, hours: 39, amounts: { A: [3_000_00] }, allowances: [] }] }
async function clerk(funds: PensionFund[], own: { start?: string; fund?: boolean | string; pay?: number } = {}) {
  const start = own.start ?? '2026-06-01'
  const p = person(w.db, { record: { start, week, salary: 1_00 }, settings: { publicPay: { yearly: true, care: false, funds } } })
  const clientId = p.client.id
  const { id } = await w.call('payroll.saveTariff', { clientId, table: { ...flat, versions: [{ ...flat.versions[0]!, amounts: { A: [own.pay ?? 3_000_00] } }] } })
  const tariff = { ...newPlace(id, 'A', 1, start), fund: own.fund ?? true }
  await w.call('payroll.changePerson', { clientId, id: p.employeeId, patch: { tariff }, validFrom: start })
  const use = (fund: string | boolean, validFrom: string) => w.call('payroll.changePerson', { clientId, id: p.employeeId, patch: { tariff: { ...tariff, fund } }, validFrom })
  return { ...p, clientId, use, tariff }
}

describe('two funds in one month', () => {
  test('the tax-free amount, the flat tax and the allowance of social security count once (§ 3 Nr. 56, § 40b EStG, § 1 Abs. 1 Satz 3 and 4 SvEV)', () => {
    // 5.49 % of 5,000 = 274.50 all free; 8 % of 5,000 = 400.00: 63.50 free, 89.48 flat, 247.02 with the wage.
    const [a, b] = splitLevies([{ base: 5_000_00, rates: { levy: 5.49, levyOwn: 1.81, flatMonth: 92_03 } }, { base: 5_000_00, rates: { levy: 8, levyOwn: 0, flatMonth: 89_48 } }], { freeRoom: 338_00, first: true })
    // The first 100 € stand for 1,821.49 of pay: 2.5 % are 45.54, less 13.30 = 32.24, and the other 174.50 in full.
    expect(a).toEqual({ levy: 274_50, own: 90_50, free: 274_50, flat: 0, taxed: 0, socialUntaxed: 206_74, social: 206_74 })
    expect(b).toEqual({ levy: 400_00, own: 0, free: 63_50, flat: 89_48, taxed: 247_02, socialUntaxed: 152_98, social: 400_00 })
  })
  test('a second job has no share of them', () => {
    const list = splitLevies([{ base: 1_000_00, rates: { levy: 5, levyOwn: 0, flatMonth: 89_48 } }, { base: 1_000_00, rates: { levy: 8, levyOwn: 0, flatMonth: 89_48 } }], { freeRoom: 338_00, first: false })
    expect(list.map((x) => [x.free, x.flat, x.taxed])).toEqual([[0, 0, 50_00], [0, 0, 80_00]])
  })
  test('change on 15 June: 14 days with the VBL, 16 with the fund of the town', async () => {
    const p = await clerk([west, town])
    await p.use('k2', '2026-06-15')
    const { slip } = p.lock('2026-06')
    const to = (name: string) => slip.lines.filter((l) => l.payee?.name.startsWith(name)).map((l) => [l.nr, l.amount])
    // 14/30 of 3,000.00 = 1,400.00: 5.49 % and 1.81 %. 16/30 = 1,600.00: 5 %, 2 %, 1 % and 1.5 %.
    expect(sumLines(slip.lines, (l) => l.nr === '5140' && l.payee!.name.startsWith('VBL'))).toBe(76_86)
    expect(to('VBL').filter(([nr]) => nr === '5141')).toEqual([['5141', 25_34]])
    expect(sumLines(slip.lines, (l) => l.nr === '5140' && l.payee!.name.startsWith('ZVK'))).toBe(80_00)
    expect(to('ZVK').filter(([nr]) => nr !== '5140').sort()).toEqual([['1460', 24_00], ['5100', 16_00], ['5130', 32_00]])
    // Untaxed 156.86: of the first 100 € (76.86 on 1,400.00 and 23.14 on 462.80) 35.00 and 11.57 count less 13.30, and the 56.86 above.
    expect(slip.sv.regular).toBe(3_000_00 - 16_00 + 33_27 + 56_86)
    expect(slip.lines.filter((l) => l.nr === '5140').every((l) => l.text!.startsWith(l.payee!.name))).toBe(true)

    const { id } = w.db.one<{ id: number }>("SELECT id FROM payRuns WHERE clientId = ?", [p.clientId])!
    const list = (await w.call('payroll.payments', { clientId: p.clientId, runId: id })).filter((x: { ref: string }) => x.ref.includes(':fund:'))
    expect(list.map((x: { name: string; iban: string; amount: number; text: string }) => [x.name.slice(0, 3), x.iban, x.amount, x.text]).sort()).toEqual([['VBL', IBAN[0], 102_20, '4102208 Zusatzversorgung Juni 2026'], ['ZVK', IBAN[1], 152_00, '815 Zusatzversorgung Juni 2026']])

    const year = (fund: string) => w.call('payroll.fundYear', { clientId: p.clientId, year: 2026, fund })
    expect(await year('k1')).toMatchObject([{ months: 1, pensionable: 1_400_00, levy: 76_86, levyOwn: 25_34, capital: 0, restructuring: 0 }])
    expect(await year('k2')).toMatchObject([{ months: 1, pensionable: 1_600_00, levy: 80_00, levyOwn: 0, capital: 32_00, capitalOwn: 16_00, restructuring: 24_00 }])
  })
  test('one-time pay belongs to the fund of the day it is paid, other pay follows the days', async () => {
    const p = await clerk([west, town])
    await p.use('k2', '2026-06-16')
    p.lock('2026-06', [{ nr: '1450', amount: 900_00 }])
    const pay = async (fund: string) => (await w.call('payroll.fundYear', { clientId: p.clientId, year: 2026, fund }))[0].pensionable
    expect([await pay('k1'), await pay('k2')]).toEqual([1_500_00, 2_400_00])
  })
})

describe('insurance that begins or ends inside a month', () => {
  const paid = (slip: { lines: { nr: string; amount: number }[] }) => ['5140', '5141'].map((nr) => slip.lines.filter((l) => l.nr === nr).reduce((n, l) => n + l.amount, 0))
  // Half of 3,000.00: 5.49 % of 1,500.00 = 82.35, 1.81 % = 27.15.
  test('not insured from the 16th: the first half bears the levy, with one fund and with two', async () => {
    for (const funds of [[west], [west, town]]) {
      const p = await clerk(funds)
      await p.use(false, '2026-06-16')
      expect(paid(p.lock('2026-06').slip)).toEqual([82_35, 27_15])
      expect(paid(p.lock('2026-07').slip)).toEqual([0, 0])
    }
  })
  test('insured from the 16th: the second half', async () => {
    const p = await clerk([west], { fund: false })
    await p.use(true, '2026-06-16')
    expect(paid(p.lock('2026-06').slip)).toEqual([82_35, 27_15])
  })
  test('months without a fund stand in no notice: it ends for another reason (29), and the next fund begins with its first day', async () => {
    const p = await clerk([west, town], { start: '2026-01-01' })
    await p.use(false, '2026-02-01')
    await p.use('k2', '2026-04-01')
    for (const m of ['01', '02', '03', '04']) p.lock(`2026-${m}`)
    const times = async (fund: string) => (await w.call('payroll.fundNotice', { clientId: p.clientId, year: 2026, fund })).rows.map((r: { left: unknown; sections: { from: string; to: string }[] }) => [r.sections[0]!.from, r.sections.at(-1)!.to, r.left])
    expect(await times('k1')).toEqual([['2026-01-01', '2026-01-31', { on: '2026-01-31', reason: '29' }]])
    expect(await times('k2')).toEqual([['2026-04-01', '2026-04-30', null]])
  })
})

describe('change from a day on', () => {
  test('a day in a closed month corrects it, the notices end and begin with the change', async () => {
    const p = await clerk([west, town], { start: '2026-01-01' })
    for (const m of ['01', '02', '03']) p.lock(`2026-${m}`)
    await p.use('k2', '2026-03-01')
    p.lock('2026-04')
    const { clientId } = p
    const notice = (fund: string) => w.call('payroll.fundNotice', { clientId, year: 2026, fund })
    const [a, b] = [(await notice('k1')).rows, (await notice('k2')).rows]
    expect(a.map((r: { left: unknown; sections: { from: string; to: string }[] }) => [r.sections[0]!.from, r.sections.at(-1)!.to, r.left])).toEqual([['2026-01-01', '2026-02-28', { on: '2026-02-28', reason: '29' }]])
    expect(b.map((r: { left: unknown; sections: { from: string; to: string }[] }) => [r.sections[0]!.from, r.sections.at(-1)!.to, r.left])).toEqual([['2026-03-01', '2026-04-30', null]])
    const sum = (rows: { sections: { pay: number; feature: string }[] }[], feature: string) => rows[0]!.sections.filter((s) => s.feature === feature).reduce((n, s) => n + s.pay, 0)
    expect([sum(a, '10'), sum(b, '10'), sum(b, '20'), sum(b, '19')]).toEqual([6_000_00, 6_000_00, 6_000_00, 6_000_00])
  })
  test('on the first of January the old insurance ends with the year: another Abrechnungsverband (28), another account (20)', async () => {
    const [ost, second] = [pensionFund({ id: 'k2', kind: 'vbl-ost', member: '4102209' }), pensionFund({ id: 'k3', member: '4102210' })]
    for (const [fund, reason] of [['k2', '28'], ['k3', '20']] as const) {
      const p = await clerk([west, ost, second], { start: '2026-12-01' })
      p.lock('2026-12')
      await p.use(fund, '2027-01-01')
      expect((await w.call('payroll.fundNotice', { clientId: p.clientId, year: 2026, fund: 'k1' })).rows).toMatchObject([{ left: { on: '2026-12-31', reason } }])
    }
  })
  test('back to the first fund within the year: two notices, each with its own time', async () => {
    const p = await clerk([west, town], { start: '2026-01-01' })
    await p.use('k2', '2026-02-01')
    await p.use(true, '2026-03-01')
    for (const m of ['01', '02', '03']) p.lock(`2026-${m}`)
    const { rows } = await w.call('payroll.fundNotice', { clientId: p.clientId, year: 2026, fund: 'k1' })
    expect(rows.map((r: { left: { on: string } | null; sections: { from: string; to: string; pay: number }[] }) => [r.sections[0]!.from, r.sections.at(-1)!.to, r.sections.reduce((n, s) => n + s.pay, 0), r.left?.on ?? null])).toEqual([['2026-01-01', '2026-01-31', 3_000_00, '2026-01-31'], ['2026-03-01', '2026-03-31', 3_000_00, null]])
  })
  test('the whole staff changes at once, later changes of the place included', async () => {
    const p = await clerk([west, town], { start: '2026-01-01' })
    const { clientId } = p
    await w.call('payroll.changePerson', { clientId, id: p.employeeId, patch: { tariff: { ...p.tariff, hours: 40 } }, validFrom: '2026-09-01' })
    expect(await w.call('payroll.moveToFund', { clientId, from: 'k1', to: 'k2', day: '2026-07-01' })).toEqual({ people: 1 })
    const fundOn = async (date: string) => employee(w.db, clientId, p.employeeId, date).tariff!.fund
    expect([await fundOn('2026-06-30'), await fundOn('2026-07-01'), await fundOn('2026-09-01')]).toEqual([true, 'k2', 'k2'])
    await expect(w.call('payroll.moveToFund', { clientId, from: 'k1', to: 'k9', day: '2026-07-01' })).rejects.toThrow('neue Kasse')
  })
  test('a fund whose time is over takes nothing and says so', async () => {
    const p = await clerk([{ ...west, until: '2026-06-30' }, town])
    expect(p.lock('2026-06').slip.lines.some((l) => l.nr === '5140')).toBe(true)
    const { slip } = p.lock('2026-07')
    expect(slip.lines.some((l) => l.nr === '5140')).toBe(false)
    expect(slip.warnings.join()).toContain('nur bis 30.06.2026')
  })
})

describe('funds of a client', () => {
  test('add, change, remove; what closed months were paid to stays', async () => {
    const p = await clerk([], { start: '2026-01-01' })
    const { clientId } = p
    const save = (fund: Partial<Omit<PensionFund, 'id'>> & { id: string | null }) => w.call('payroll.savePensionFund', { clientId, fund: { ...pensionFund(), ...fund } })
    // With the first fund everybody who is marked as insured belongs to it.
    expect(await save({ id: null, member: '1' })).toEqual({ id: 'k1' })
    expect(p.lock('2026-01').line('5141')!.amount).toBe(54_30)
    await expect(save({ id: null, member: '1' })).rejects.toThrow('mit derselben Nummer schon')
    await expect(save({ id: null, kind: 'own' })).rejects.toThrow('benennen')
    await expect(save({ id: 'k1', kind: 'vbl-ost', member: '1' })).rejects.toThrow('schon Monate festgeschrieben')
    await expect(w.call('payroll.removePensionFund', { clientId, id: 'k1' })).rejects.toThrow('schon Monate festgeschrieben')
    expect(await save({ id: null, member: '2' })).toEqual({ id: 'k2' })
    await p.use('k2', '2026-02-01')
    await expect(w.call('payroll.removePensionFund', { clientId, id: 'k2' })).rejects.toThrow('sind oder waren Mitarbeiter versichert')
    expect((await w.call('payroll.pensionFunds', { clientId })).map((f: { id: string; paid: boolean; people: number }) => [f.id, f.paid])).toEqual([['k1', true], ['k2', false]])
    // Saving the other settings leaves the funds alone.
    const settings = payrollSettings(getClient(w.db, clientId))
    await w.call('payroll.saveSettings', { clientId, settings: { ...settings, publicPay: { ...settings.publicPay, care: true, funds: [] } } })
    expect(payrollSettings(getClient(w.db, clientId)).publicPay).toMatchObject({ care: true, funds: [{ id: 'k1' }, { id: 'k2' }] })
  })
  test('a fund, its lists and its people belong to one client', async () => {
    const other = testClient(w.db)
    const p = await clerk([west, town])
    p.lock('2026-06')
    for (const call of [w.call('payroll.fundYear', { clientId: other.id, year: 2026, fund: 'k1' }), w.call('payroll.fundNotice', { clientId: other.id, year: 2026, fund: 'k1' }), w.call('payroll.saveFundNotice', { clientId: other.id, fund: 'k1', admission: '', version: '', file: 1, numbers: {} }), w.call('payroll.removePensionFund', { clientId: other.id, id: 'k2' })]) await expect(call).rejects.toThrow('gibt es bei diesem Mandanten nicht')
  })
})

describe('from a single fund to several (migration)', () => {
  const step = payrollSchema.find((sql) => sql.includes("'$.payroll.publicPay.funds'"))!
  const settingsOf = (id: number) => JSON.parse(w.db.value<string>('SELECT settings FROM clients WHERE id = ?', [id])!)
  /** Settings and slips as version 0.3.1 wrote them. */
  const older = (clientId: number, publicPay: object, notice?: object) => {
    const { payroll, ...rest } = settingsOf(clientId)
    w.db.run('UPDATE clients SET settings = ? WHERE id = ?', [JSON.stringify({ ...rest, payroll: { ...payroll, publicPay }, ...(notice ? { 'payroll.fundNotice': notice } : {}) }), clientId])
    w.db.raw.run('DROP TRIGGER IF EXISTS payslipsLocked')
    for (const s of w.db.all<{ id: number; data: string }>('SELECT id, data FROM payslips WHERE clientId = ?', [clientId])) {
      const data = JSON.parse(s.data)
      for (const l of data.lines) if (l.payee) delete l.payee.fund
      w.db.run('UPDATE payslips SET data = ? WHERE id = ?', [JSON.stringify(data), s.id])
    }
  }
  test('the fund keeps rates, number and account; closed months stay the same to the cent', async () => {
    const p = await clerk([{ ...town, id: 'k1' }], { start: '2026-01-01', pay: 7_345_67 })
    const { clientId } = p
    const amounts = ['01', '02'].map((m) => p.lock(`2026-${m}`).slip).map((s) => [s.gross, s.sv.regular, s.net, s.payout, s.cost])
    const before = await w.call('payroll.fundYear', { clientId, year: 2026, fund: 'k1' })
    const notice = { admission: '1234', version: '0110', file: 7, numbers: { [p.employeeId]: '48310227' } }
    older(clientId, { yearly: false, care: true, fund: 'own', fundName: town.name, fundMember: town.member, fundIban: town.iban, rates: town.rates, flatMonth: 89_48 }, notice)
    w.db.raw.run(step)
    w.db.raw.run(step)
    expect(settingsOf(clientId)).toMatchObject({ payroll: { publicPay: { yearly: false, care: true, funds: [{ ...town, id: 'k1' }] } }, 'payroll.fundNotice': { k1: notice } })
    expect(await w.call('payroll.fundYear', { clientId, year: 2026, fund: 'k1' })).toEqual(before)
    expect((await w.call('payroll.fundNotice', { clientId, year: 2026, fund: 'k1' })).rows[0]).toMatchObject({ insured: '48310227', missing: null })
    expect((await w.call('payroll.recheck', { clientId, from: '2026-01' })).people).toEqual([])
    // Calculated again for whatever reason, they need no correction.
    recalcFrom(w.db, clientId, p.employeeId, '2026-01-01', 'Test')
    const { slip } = p.lock('2026-03')
    expect(w.db.value('SELECT COUNT(*) FROM payslips WHERE clientId = ?', [clientId])).toBe(3)
    expect([slip.gross, slip.sv.regular, slip.net, slip.payout, slip.cost]).toEqual(amounts[1]!)
  })
  test('no fund stays none, the VBL keeps its rates, other clients are not touched', async () => {
    const [none, vbl, fresh] = [await clerk([]), await clerk([west]), testClient(w.db)]
    older(none.clientId, { yearly: true, care: false, fund: 'none', fundName: '', fundMember: '', fundIban: '', rates: [], flatMonth: 89_48 })
    older(vbl.clientId, { yearly: true, care: false, fund: 'vbl-west', fundName: '', fundMember: '4102208', fundIban: IBAN[0], rates: [], flatMonth: 92_03 })
    const untouched = settingsOf(fresh.id)
    w.db.raw.run(step)
    expect(settingsOf(none.clientId).payroll.publicPay).toEqual({ yearly: true, care: false, funds: [] })
    expect(settingsOf(vbl.clientId).payroll.publicPay.funds).toEqual([{ ...west, flatMonth: 92_03 }])
    expect(settingsOf(fresh.id)).toEqual(untouched)
    expect(vbl.lock('2026-06').line('5141')!.amount).toBe(54_30)
  })
})
