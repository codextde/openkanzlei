import { describe, expect, test } from 'bun:test'
import { overTillLimits, tillDuty, type TurnoverYear } from '../../src/core/cash/duty.ts'
import { type CashPayment, limitText, overLimit, paysForGoods } from '../../src/core/cash/limit.ts'

const pay = (date: string, euro: number, links: string[] = [], way: 'in' | 'out' = 'out'): CashPayment => ({ way, date, amount: Math.round(euro * 100), links })
const totals = (...payments: CashPayment[]) => overLimit(payments).map((g) => g.total / 100)

describe('Art. 80 Abs. 1 der Verordnung (EU) 2024/1624: höchstens 10.000 Euro in bar', () => {
  test('exactly 10,000 euros are allowed, a cent more is not', () => {
    expect(totals(pay('2027-07-10', 10_000))).toEqual([])
    expect(totals(pay('2027-07-10', 10_000.01))).toEqual([10_000.01])
  })
  test('counts for payments made after 9 July 2027 (§ 52 Abs. 6 Satz 14 EStG)', () => {
    expect(totals(pay('2027-07-09', 25_000))).toEqual([])
    expect(totals(pay('2027-07-09', 6_000, ['a']), pay('2027-07-10', 6_000, ['a']))).toEqual([])
  })
  test('several payments that belong together count together', () => {
    expect(totals(pay('2027-08-01', 6_000, ['a']), pay('2027-08-20', 6_000, ['a']))).toEqual([12_000])
    expect(totals(pay('2027-08-01', 6_000, ['a']), pay('2027-08-20', 6_000, ['b']))).toEqual([])
    // The third payment joins the first two: it names the invoice of one and the receipt of the other.
    expect(totals(pay('2027-08-01', 4_000, ['a']), pay('2027-08-02', 4_000, ['b']), pay('2027-08-03', 4_000, ['a', 'b']))).toEqual([12_000])
  })
  test('money in and money out are two things, and what was taken back does not count', () => {
    expect(totals(pay('2027-08-01', 6_000, ['a']), pay('2027-08-20', 6_000, ['a'], 'in'))).toEqual([])
    expect(totals(pay('2027-08-01', 12_000, ['a']), pay('2027-08-02', -12_000, ['a']))).toEqual([])
  })
  test('goods and services only: no wages, taxes, interest, donations, private money, bank', () => {
    const out = (kind: string, hgb: string, name = 'Konto', nonDeductible?: number) => paysForGoods({ kind: kind as never, hgb, name, nonDeductible }, 'out')
    for (const [kind, hgb] of [['supplier', ''], ['expense', 'guv.5b'], ['expense', 'guv.8'], ['expense', 'guv.7a'], ['asset', 'aktiva.A.II.3'], ['asset', 'aktiva.B.I.4'], ['liability', 'passiva.C.4']]) expect([hgb, out(kind!, hgb!)]).toEqual([hgb, 'yes'])
    for (const [kind, hgb] of [['expense', 'guv.6a'], ['expense', 'guv.6b.av'], ['expense', 'guv.13'], ['expense', 'guv.14'], ['expense', 'guv.16'], ['equity', 'passiva.A.EK.3'], ['asset', 'aktiva.B.IV'], ['asset', 'aktiva.A.III.1'], ['liability', 'passiva.C.8.st'], ['liability', 'passiva.C.2'], ['tax_out', '']]) expect([hgb, out(kind!, hgb!)]).toEqual([hgb, 'no'])
    expect(out('expense', 'guv.8', 'Zuwendungen, Spenden für mildtätige Zwecke')).toBe('no')
    expect(paysForGoods({ kind: 'revenue', hgb: 'guv.1', name: 'Erlöse' }, 'in')).toBe('ask')
    expect(paysForGoods({ kind: 'customer', name: 'Kunde' }, 'in')).toBe('yes')
  })
  test('the text names the rule, the sum and what to do', () => {
    const text = limitText('out', [pay('2027-08-01', 6_000)], 12_000_00, true)
    expect(text).toContain('Mit der Zahlung vom 01.08.2027 sind es 12.000,00 €.')
    expect(text).toContain('höchstens 10.000 € in bar zahlen')
    expect(text).toContain('§ 4 Abs. 5 Satz 1 Nr. 14 EStG')
    expect(limitText('in', [], 12_000_00, false)).toContain('Die Tageseinnahme von vielen Kunden ist nicht gemeint.')
  })
})

describe('§ 146b AO, Art. 101a EGAO: Kassenpflicht', () => {
  const y = (year: number, turnover: number, cash: number): TurnoverYear => ({ year, turnover: turnover * 100, cash: cash * 100 })
  const [over, under] = [(year: number) => y(year, 250_000, 60_000), (year: number) => y(year, 90_000, 60_000)]
  test('more than 100,000 euros, and at least 12,000 euros in cash', () => {
    expect(overTillLimits(y(2026, 100_000, 50_000))).toBe(false)
    expect(overTillLimits(y(2026, 100_000.01, 12_000))).toBe(true)
    expect(overTillLimits(y(2026, 500_000, 11_999.99))).toBe(false)
  })
  test('over the limits in 2026: from 1 January 2028', () => {
    expect(tillDuty([over(2026)], 2027)).toMatchObject({ from: '2028-01-01', until: null, cause: { year: 2026 } })
    expect(tillDuty([over(2026), over(2027)], 2028)).toMatchObject({ from: '2028-01-01', until: null })
  })
  test('for the first time in 2027 or later: from 1 July of the next year', () => {
    expect(tillDuty([under(2026), over(2027)], 2027)).toMatchObject({ from: '2028-07-01', cause: { year: 2027 } })
    expect(tillDuty([under(2026), under(2027), over(2028)], 2029)).toMatchObject({ from: '2029-07-01' })
    expect(tillDuty([over(2025), under(2026)], 2027)).toBeNull()
  })
  test('ends after two years in a row below the limits; one is not enough, a running one does not count', () => {
    expect(tillDuty([over(2026), over(2027), over(2028), under(2029)], 2030)!.until).toBeNull()
    expect(tillDuty([over(2026), over(2027), under(2028), under(2029)], 2029)!.until).toBeNull()
    expect(tillDuty([over(2026), over(2027), under(2028), under(2029)], 2030)!.until).toBe('2029-12-31')
    expect(tillDuty([over(2026), under(2028), under(2029), over(2030)], 2031)).toMatchObject({ from: '2031-07-01', until: null })
  })
  test('2027 does not count towards the end: Abs. 2 applies to periods after 31 December 2027 (Art. 101a Abs. 2 EGAO)', () => {
    const [y26, y27, y28, y29] = [over(2026), under(2027), under(2028), under(2029)]
    expect(tillDuty([y26, y27], 2028)).toMatchObject({ until: null, mayEnd: null })
    expect(tillDuty([y26, y27, y28], 2029)).toMatchObject({ from: '2028-01-01', until: null, mayEnd: '2029-12-31' })
    expect(tillDuty([y26, y27, y28, y29], 2030)).toMatchObject({ until: '2029-12-31', mayEnd: null })
  })
})
