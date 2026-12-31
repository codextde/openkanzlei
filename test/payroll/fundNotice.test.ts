/** Yearly notice to the pension fund: periods and booking keys of the sample notices of the ZVK Sachsen (January 2021), records of the DATÜV-ZVE 1.10. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { type FundDay, type FundPay, fundNoticeFile, fundPeriods, fundSections, noFundPay, paidSections } from '../../src/core/payroll/fundNotice.ts'
import { newPlace } from '../../src/core/payroll/tariff.ts'
import { fundNoticeText } from '../../src/server/modules/payroll/fundNotice.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { getClient } from '../../src/server/access.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { testClient, type World, world } from '../helpers.ts'
import { pensionFund, person } from './locked.ts'

const key = (s: { payer: string; feature: string; tax: string; pay: number }) => [`${s.payer} ${s.feature} ${s.tax}`, s.pay]
const between = (...list: [string, string, FundDay][]) => (d: string): FundDay => list.find(([a, b]) => d >= a && d <= b)?.[2] ?? 'paid'

describe('periods and keys', () => {
  test('example 2: 45,000 €, levy 1.6 % partly free of tax, contributions of 2.0 and 2.4 %', () => {
    const p: FundPay = { ...noFundPay, pay: 45_000_00, levyFree: 576_00, levyTaxed: 144_00, capital: 900_00, own: 1_080_00 }
    expect(paidSections('2021-01-01', '2021-12-31', p, 'own').map(key)).toEqual([['01 10 11', 36_000_00], ['01 10 10', 9_000_00], ['01 20 01', 20_454_55], ['03 20 01', 24_545_45]])
    // The VBL in the East: at least 4 percent (Versicherungsmerkmal 15)
    expect(paidSections('2021-01-01', '2021-12-31', p, 'vbl').map((s) => s.feature)).toEqual(['10', '10', '15', '15'])
  })
  test('example 6: maternity and parental leave to the day', () => {
    const periods = fundPeriods('2021-01-01', '2021-12-31', between(['2021-03-19', '2021-06-25', 'maternity'], ['2021-06-26', '2023-04-29', 'parental']))
    const pay = { ...noFundPay, pay: 4_000_00, levyFree: 64_00, capital: 80_00, own: 96_00 }
    const list = fundSections({ periods, months: new Map([['2021-01', { ...noFundPay }], ['2021-03', pay]]), fictive: () => 5_100_00, children: () => 1, system: 'own' })
    expect(list.map((s) => [s.from, s.to, ...key(s), s.children])).toEqual([
      ['2021-01-01', '2021-03-18', '01 10 11', 4_000_00, null], ['2021-01-01', '2021-03-18', '01 20 01', 1_818_18, null], ['2021-01-01', '2021-03-18', '03 20 01', 2_181_82, null],
      ['2021-03-19', '2021-06-25', '01 27 00', 5_100_00, null], ['2021-06-26', '2021-12-31', '01 28 00', 0, 1],
    ])
  })
  test('example 7: the yearly bonus during the leave is a section of its own', () => {
    const periods = fundPeriods('2021-01-01', '2021-12-31', between(['2021-08-07', '2021-11-18', 'maternity'], ['2021-11-19', '2022-12-31', 'parental']))
    const list = fundSections({ periods, months: new Map([['2021-08', { ...noFundPay, pay: 9_500_00, levyFree: 152_00 }], ['2021-11', { ...noFundPay, pay: 577_50, levyFree: 9_24 }]]), fictive: () => 3_600_00, children: () => 1, system: 'own' })
    expect(list.map((s) => [s.from, s.to, ...key(s)])).toEqual([['2021-01-01', '2021-08-06', '01 10 11', 9_500_00], ['2021-08-07', '2021-11-18', '01 27 00', 3_600_00], ['2021-11-01', '2021-11-18', '01 10 11', 577_50], ['2021-11-19', '2021-12-31', '01 28 00', 0]])
  })
  test('other days without pay count when they fill a calendar month, also over the turn of the year', () => {
    const of = (...list: [string, string, FundDay][]) => fundPeriods('2021-01-01', '2021-12-31', between(...list)).map((p) => [p.from, p.to, p.state])
    expect(of(['2021-05-02', '2021-06-29', 'none'])).toEqual([['2021-01-01', '2021-12-31', 'paid']])
    expect(of(['2021-05-20', '2021-06-30', 'none'])).toEqual([['2021-01-01', '2021-05-19', 'paid'], ['2021-05-20', '2021-06-30', 'none'], ['2021-07-01', '2021-12-31', 'paid']])
    expect(of(['2021-12-15', '2022-01-31', 'none'])).toEqual([['2021-01-01', '2021-12-14', 'paid'], ['2021-12-15', '2021-12-31', 'none']])
  })
})

describe('file', () => {
  const sender = { name: 'Stadtwerke', street: 'Werkstraße 1', city: '74572 Blaufelden', contact: 'Rommel', phone: '07953 1', account: '410 22 08', admission: '1234', version: '0110', file: 7, created: '2027-01-15' }
  test('records of 300 characters with every field at its place', () => {
    const [section] = paidSections('2026-01-01', '2026-12-31', { ...noFundPay, pay: 45_000_00, levyFree: 1_234_56 }, 'vbl')
    const text = fundNoticeFile(sender, [{ insured: '12345678', name: { firstName: 'Eva', lastName: 'Kurz' }, sections: [section!], left: null }, { insured: '87654321', name: { firstName: 'Jo', lastName: 'Wolkenkratzerin' }, sections: [], left: { on: '2026-06-30', reason: '13' } }])
    const rows = text.split('\r\n')
    expect(rows.pop()).toBe('')
    expect(rows.map((r) => r.length)).toEqual([300, 300, 300, 300])
    const at = (r: string, from: number, to: number) => r.slice(from - 1, to)
    expect([at(rows[0]!, 1, 20), at(rows[0]!, 197, 200), at(rows[0]!, 297, 300)]).toEqual(['0101ZVE 000715012027', '0110', '1234'])
    expect(at(rows[1]!, 1, 25)).toBe('606012345678      4102208')
    expect(at(rows[1]!, 46, 57)).toBe('Kurz*Eva    ')
    expect(at(rows[1]!, 66, 115)).toBe('0101202631122026  011011      004500000 000123456 ')
    expect([at(rows[2]!, 1, 4), at(rows[2]!, 46, 57), at(rows[2]!, 66, 75)]).toEqual(['4040', 'Wolkenkratze', '1330062026'])
    expect([at(rows[3]!, 1, 8), at(rows[3]!, 29, 34)]).toEqual(['99991   ', '4     '])
  })
})

describe('from the payroll', () => {
  let w: World
  beforeAll(async () => void (w = await world()))
  test('the sections add up to the pay and the levies of the year', async () => {
    const week = [7.8, 7.8, 7.8, 7.8, 7.8, 0, 0]
    const p = person(w.db, { record: { salary: 0, week, start: '2025-01-01', tariff: newPlace('tvoed-vka', 'E8', 3, '2025-12-01') }, settings: { publicPay: { ...payrollSettings(testClient(w.db)).publicPay, funds: [pensionFund({ member: '4102208' })] } } })
    setAbsence(w.db, p.client.id, { employeeId: p.employeeId, kind: 'unpaid', start: '2026-03-01', end: '2026-03-31' })
    for (const m of ['01', '02', '03', '04']) p.lock(`2026-${m}`)
    const { rows, settings } = await w.call('payroll.fundNotice', { clientId: p.client.id, year: 2026, fund: 'k1' })
    expect(rows).toHaveLength(1)
    const year = (await w.call('payroll.fundYear', { clientId: p.client.id, year: 2026, fund: 'k1' }))[0]
    const sum = (f: 'pay' | 'amount') => rows[0].sections.reduce((n: number, s: Record<string, number>) => n + s[f]!, 0)
    expect([sum('pay'), sum('amount')]).toEqual([year.pensionable, year.levy + year.levyOwn])
    expect([...new Set(rows[0].sections.map((s: { from: string; feature: string }) => `${s.from} ${s.feature}`))]).toEqual(['2026-01-01 10', '2026-03-01 40', '2026-04-01 10'])
    expect(rows[0].missing).toBe('Versicherungsnummer der Kasse')
    await w.call('payroll.saveFundNotice', { clientId: p.client.id, fund: 'k1', ...settings, admission: '1234', version: '0110', numbers: { [p.employeeId]: '12345678' } })
    expect((await w.call('payroll.fundNotice', { clientId: p.client.id, year: 2026, fund: 'k1' })).rows[0]).toMatchObject({ missing: null, insured: '12345678' })
    expect(fundNoticeText(w.db, getClient(w.db, p.client.id), 2026, 'k1').split('\r\n')).toHaveLength(rows[0].sections.length + 3)
    saveClientSetting(w.db, p.client.id, 'payroll', { ...payrollSettings(getClient(w.db, p.client.id)), publicPay: { ...payrollSettings(p.client).publicPay, funds: [pensionFund({ member: '41022081' })] } })
    expect(() => fundNoticeText(w.db, getClient(w.db, p.client.id), 2026, 'k1')).toThrow('höchstens 7 Ziffern')
  })
})
