import { describe, expect, test } from 'bun:test'
import { computeEst, type EstInput, type EstResult, tariffTax } from '../../src/core/tax/est.ts'
import { averagedYear, farmPart } from '../../src/core/tax/est/averaging.ts'
import { lossPots } from '../../src/core/tax/est/foreignLoss.ts'
import { type RetainedBusiness, retainedLimit, retainedOf } from '../../src/core/tax/est/retained.ts'

const e = (euro: number) => Math.round(euro * 100)
const step = (result: EstResult, label: string) => result.steps.find((s) => s.label.includes(label))?.amount
const est = (input: Partial<EstInput> & Pick<EstInput, 'persons'>) => computeEst({ year: 2025, ...input })

describe('§ 34a EStG, examples of the letter of 12 March 2025', () => {
  const book = (values: Partial<RetainedBusiness>): RetainedBusiness => ({ profit: 0, withdrawals: 0, deposits: 0, tradeTax: 0, wanted: 0, before: 0, ...values })
  const limit = (values: Partial<RetainedBusiness>) => retainedLimit(book(values), 2825, 550)
  const year = (values: Partial<RetainedBusiness>) => retainedOf(book(values), 2825, 550)

  test('most that can be favoured (examples 1 to 5 and 11)', () => {
    expect(limit({ profit: e(8_000), taxable: e(8_000), partner: { share: 4.25 } })).toBe(0)
    expect(limit({ profit: e(180_000), taxable: e(180_000), partner: { share: 90 } })).toBe(e(180_000))
    expect(limit({ profit: e(200_000), withdrawals: e(20_000), tradeTax: e(40_000), taxable: e(240_000) })).toBe(e(240_000))
    expect(limit({ profit: e(200_000), withdrawals: e(60_000), tradeTax: e(40_000), taxable: e(240_000) })).toBe(e(233_647))
    expect(limit({ profit: e(330_000), tradeTax: e(55_000), taxable: e(430_000) })).toBe(e(385_000))
    expect(limit({ profit: e(330_000), taxable: e(280_000) })).toBe(e(280_000))
    expect(limit({ profit: e(50_000), withdrawals: e(73_000), deposits: e(20_000), tradeTax: e(10_000), taxable: e(60_000) })).toBe(e(9_086))
  })
  test('taxed later when more is taken out than earned (examples 9 to 14)', () => {
    expect(year({ profit: e(8_000), withdrawals: e(50_000), before: e(60_000) })).toMatchObject({ released: e(42_000), left: e(18_000) })
    expect(year({ profit: e(60_000), withdrawals: e(80_000), before: e(60_000) })).toMatchObject({ released: e(20_000), left: e(40_000) })
    expect(year({ profit: e(50_000), withdrawals: e(73_000), deposits: e(20_000), tradeTax: e(10_000), before: e(30_000) })).toMatchObject({ released: e(3_000), left: e(27_000) })
    expect(year({ withdrawals: e(80_000), inheritance: e(50_000), before: e(60_000) })).toMatchObject({ released: e(30_000), left: e(30_000) })
    expect(year({ profit: e(40_000), withdrawals: e(260_000), moved: e(200_000), before: e(300_000) })).toMatchObject({ released: e(20_000), moved: e(200_000), left: e(80_000) })
    expect(year({ withdrawals: e(260_000), moved: e(200_000), before: e(150_000) })).toMatchObject({ released: e(60_000), moved: e(90_000), left: 0 })
    expect(year({ profit: e(-20_000), withdrawals: e(10_000), before: e(50_000) })).toMatchObject({ released: e(10_000), left: e(40_000) })
    expect(year({ profit: e(10_000), before: e(50_000), ended: true })).toMatchObject({ released: e(50_000), left: 0 })
  })
  test('in the return: 42,117.75 euro stay open from 60,000 favoured (examples 7 and 8)', () => {
    const r = est({ persons: [{ business: [{ profit: e(150_036) }], retained: [book({ name: 'Werk', profit: e(150_036), taxable: e(150_036), wanted: e(60_000) })] }] })
    expect(r.taxableIncome).toBe(e(150_000))
    expect(r.tariffTax).toBe(tariffTax(e(90_000), 2025) + e(16_950))
    expect(r.retained).toMatchObject([{ limit: e(150_036), favoured: e(60_000), open: e(42_117.75) }])
    expect(step(r, 'Werk: nachversteuerungspflichtiger Betrag')).toBe(e(42_117.75))
  })
  test('without the solidarity surcharge more stays open; a later withdrawal costs 25 %', () => {
    const small = est({ persons: [{ business: [{ profit: e(40_036) }], retained: [book({ profit: e(40_036), wanted: e(40_000) })] }] })
    expect(small.soli).toBe(0)
    expect(small.retained[0]!.open).toBe(e(28_700))
    const later = est({ persons: [{ business: [{ profit: e(8_000) }], retained: [book({ profit: e(8_000), withdrawals: e(50_000), before: e(60_000) })] }] })
    expect(step(later, 'Nachversteuerung nicht entnommener Gewinne')).toBe(e(10_500))
    expect(later.incomeTax).toBe(e(10_500))
    expect(later.retained[0]!.open).toBe(e(18_000))
  })
  test('nothing is favoured beyond the taxable income', () => {
    const r = est({ persons: [{ business: [{ profit: e(100_000) }], rental: [{ income: 0, expenses: e(69_964) }], retained: [book({ profit: e(100_000), wanted: e(100_000) })] }] })
    expect(r.taxableIncome).toBe(e(30_000))
    expect(r.tariffTax).toBe(e(8_475))
    expect(r.retained[0]!.open).toBe(e(21_525))
    expect(r.warnings.join()).toContain('über dem zu versteuernden Einkommen')
  })
})

describe('§ 2a EStG', () => {
  const flat = { state: 'USA', kind: '6a' as const, before: 0 }
  test('a loss from a flat outside the EU does not reduce other income and waits for the next year', () => {
    const plain = est({ persons: [{ business: [{ profit: e(50_000) }] }] })
    const r = est({ persons: [{ business: [{ profit: e(50_000) }], rental: [{ income: e(4_000), expenses: e(10_000) }], thirdCountry: [{ ...flat, income: e(-6_000), before: e(1_000) }] }] })
    expect(r.sumOfIncome).toBe(plain.sumOfIncome)
    expect(r.incomeTax).toBe(plain.incomeTax)
    expect(r.foreignLosses).toMatchObject([{ state: 'USA', kind: '6a', blocked: e(6_000), used: 0, left: e(7_000) }])
    const next = est({ persons: [{ business: [{ profit: e(50_000) }], rental: [{ income: e(9_000), expenses: 0 }], thirdCountry: [{ ...flat, income: e(9_000), before: e(7_000) }] }] })
    expect(next.sumOfIncome).toBe(e(52_000))
    expect(next.foreignLosses[0]!.left).toBe(0)
  })
  test('each kind and state is a pot of its own, ships are one', () => {
    const pots = lossPots([[
      { ...flat, income: e(-5_000) }, { ...flat, state: 'Schweiz', income: e(3_000) }, { ...flat, state: ' usa ', income: e(2_000) }, { ...flat, kind: '2', income: e(4_000) },
      { ...flat, kind: '6b', state: 'Panama', income: e(-800) }, { ...flat, kind: '6b', state: 'Liberia', income: e(300) },
    ]])
    expect(pots.map((p) => [p.kind, p.state, p.left])).toEqual([['6a', 'USA', e(3_000)], ['6a', 'Schweiz', 0], ['2', 'USA', 0], ['6b', '', e(500)]])
  })
  test('spouses use each other’s losses after their own', () => {
    const pots = lossPots([[{ ...flat, income: e(-5_000) }], [{ ...flat, income: e(3_000), before: e(1_000) }]])
    expect(pots).toMatchObject([{ blocked: e(5_000), used: e(2_000), left: e(3_000) }, { used: e(1_000), left: 0 }])
  })
  test('exempt under a treaty: no lower tax rate either', () => {
    const one = { business: [{ profit: e(50_000) }] }
    const r = est({ persons: [{ ...one, foreignExempt: e(-6_000), thirdCountry: [{ ...flat, income: e(-6_000), exempt: true }] }] })
    expect(r.incomeTax).toBe(est({ persons: [one] }).incomeTax)
    expect(r.sumOfIncome).toBe(e(50_000))
  })
})

describe('§ 32c EStG', () => {
  test('tariff of 2023 for the first of the three years', () => {
    // § 32a Abs. 1 EStG in the version for 2023, worked out by hand
    expect(tariffTax(e(39_964), 2023)).toBe(e(7_817))
    expect(tariffTax(e(100_000), 2023)).toBe(e(32_027))
    expect(tariffTax(e(10_908), 2023)).toBe(0)
  })
  test('10,000, 20,000 and 90,000 euro are taxed like three times 40,000', () => {
    const first = { year: 2023, farming: e(10_000), positive: e(10_000), taxable: e(9_964), splitting: false }
    const second = { year: 2024, farming: e(20_000), positive: e(20_000), taxable: e(19_964), splitting: false }
    const fictitious = averagedYear(first, e(40_000)) + averagedYear(second, e(40_000))
    expect(fictitious).toBe(e(7_817 + 7_449))
    const persons: EstInput['persons'] = [{ farming: e(90_000) }]
    const averaging = { farming: e(30_000), actual: e(1_716), fictitious }
    const r = est({ persons, averaging })
    expect(r.tariffTax).toBe(e(26_872))
    expect(r.farm).toEqual({ income: e(90_000), positive: e(90_000), reduction: e(1_716 + 26_872 - 7_817 - 7_449 - 7_309) })
    expect(r.incomeTax).toBe(e(26_872 - 6_013))
    expect(est({ persons, averaging: { ...averaging, actual: 0, fictitious: e(40_000) } }).incomeTax).toBe(e(26_872))
  })
  test('only the part of the tax that falls on the farm; more than the tax of the year is paid out', () => {
    expect(farmPart(e(9_000), e(20_000), e(60_000))).toBe(e(3_000))
    expect(farmPart(e(9_000), e(-20_000), e(60_000))).toBe(0)
    const r = est({ persons: [{ farming: e(-10_000), rental: [{ income: e(24_000), expenses: 0 }] }], averaging: { farming: e(70_000), actual: e(12_000), fictitious: e(2_000) } })
    const other = est({ persons: [{ farming: e(20_000), rental: [{ income: e(24_000), expenses: 0 }] }] })
    const reduction = e(10_000) - farmPart(other.tariffTax, e(20_000), e(44_000))
    expect(r.farm.reduction).toBe(Math.ceil(reduction / 100) * 100)
    expect(r.incomeTax).toBe(0)
    expect(r.balance.total).toBe(r.tariffTax - r.farm.reduction)
  })
})

test('§ 50a EStG: what was withheld counts like a prepayment', () => {
  const r = est({ liability: 'limited', persons: [{ selfEmployed: [e(10_000)], withheldAtSource: { tax: e(1_500), soli: e(82.5) } }] })
  const plain = est({ liability: 'limited', persons: [{ selfEmployed: [e(10_000)] }] })
  expect(r.balance.total).toBe(plain.balance.total - e(1_582.5))
})
