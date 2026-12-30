import { describe, expect, test } from 'bun:test'
import { apportion, apportionmentWages, computeGewst, financingAddition } from '../../src/core/tax/gewst.ts'

const e = (euro: number) => Math.round(euro * 100)
const town = (multiplier: number) => [{ name: 'Musterstadt', multiplier }]

describe('trade tax', () => {
  const financing = { interest: e(100_000), movableRent: e(200_000), immovableRent: e(240_000), licences: e(40_000) }

  test('§ 8 Nr. 1 GewStG: a quarter of the shares above 200,000 euro', () => {
    // 100,000 + 40,000 + 120,000 + 10,000 = 270,000
    expect(financingAddition(financing, 2026)).toEqual({ sum: e(270_000), added: e(17_500) })
    expect(financingAddition({ interest: e(200_000) }, 2026).added).toBe(0)
    expect(financingAddition({ interest: e(200_000) }, 2019).added).toBe(e(25_000))
  })

  test('§ 8 Nr. 1 Buchst. d Satz 2, § 36 Abs. 4 GewStG: electric vehicles count half until 2030', () => {
    expect(financingAddition({ movableRentElectric: e(100_000) }, 2030).sum).toBe(e(10_000))
    expect(financingAddition({ movableRentElectric: e(100_000) }, 2031).sum).toBe(e(20_000))
  })

  test('§ 11, § 16 GewStG: GmbH with additions, checked by hand', () => {
    const r = computeGewst({ year: 2026, legalForm: 'corporation', profit: e(100_000), financing, municipalities: town(410), prepaid: e(20_000) })
    expect(r.tradeIncome).toBe(e(117_500))
    expect(r.base).toBe(e(4_112)) // 3.5 % = 4,112.50, cut to full euro (R 14.1 GewStR)
    expect(r.tax).toBe(e(16_859.2))
    expect(r.provision).toBe(e(-3_140.8))
  })

  test('§ 11 Abs. 1 Satz 3 GewStG: rounding to 100 euro and allowance of 24,500 for persons and partnerships', () => {
    const r = computeGewst({ year: 2026, legalForm: 'partnership', profit: e(117_599.99), municipalities: town(400) })
    expect(r.taxableIncome).toBe(e(93_000))
    expect(r.base).toBe(e(3_255))
    expect(r.tax).toBe(e(13_020))
    expect(computeGewst({ year: 2026, legalForm: 'person', profit: e(24_599), municipalities: town(400) }).tax).toBe(0)
    expect(computeGewst({ year: 2026, legalForm: 'association', profit: e(10_000), municipalities: town(400) }).taxableIncome).toBe(e(5_000))
  })

  test('§ 28, § 29 Abs. 3 GewStG: apportionment by wages in full thousands', () => {
    const places = [{ name: 'A', multiplier: 400, wages: e(300_900) }, { name: 'B', multiplier: 500, wages: e(100_500) }]
    const r = computeGewst({ year: 2026, legalForm: 'corporation', profit: e(117_500), municipalities: places })
    expect(r.shares).toEqual([{ name: 'A', multiplier: 400, base: e(3_084), tax: e(12_336) }, { name: 'B', multiplier: 500, base: e(1_028), tax: e(5_140) }])
    expect(r.tax).toBe(e(17_476))
  })

  test('§ 31 Abs. 5 GewStG: 25,000 euro for the owners, not for legal entities', () => {
    const places = [{ name: 'A', multiplier: 400, wages: e(75_000), owners: true }, { name: 'B', multiplier: 400, wages: e(100_000) }]
    expect(apportion(e(3_255), places)).toEqual([e(1_627.5), e(1_627.5)])
    expect(apportion(e(1_750), places, { legalEntity: true })).toEqual([e(750), e(1_000)])
  })

  test('§ 28 GewStG: the shares always add up to the Messbetrag', () => {
    for (let base = 1; base < 2_000; base += 37) {
      const shares = apportion(base, [1, 2, 3].map((n) => ({ name: String(n), multiplier: 400, wages: e(n * 7_777) })))
      expect(shares.reduce((a, b) => a + b)).toBe(base)
    }
    expect(apportion(e(100), [{ name: 'A', multiplier: 400 }, { name: 'B', multiplier: 400 }])).toEqual([e(50), e(50)])
  })

  test('§ 29 Abs. 1 Nr. 2 GewStG: wind park with nine tenths capacity', () => {
    const places = [{ name: 'Sitz', multiplier: 400, wages: e(100_000), capacity: 0 }, { name: 'Park', multiplier: 400, wages: 0, capacity: 30 }]
    expect(apportion(e(1_000), places, { byCapacity: true })).toEqual([e(100), e(900)])
  })

  test('§ 31 Abs. 2, 4 GewStG: no apprentices, no profit shares, at most 50,000 euro per person', () => {
    expect(apportionmentWages([{ wages: e(80_000) }, { wages: e(40_000), profitBased: e(5_000) }, { wages: e(12_000), apprentice: true }])).toBe(e(85_000))
  })

  test('§ 10a GewStG: loss deduction stays at 60 % above 1 million euro', () => {
    const r = computeGewst({ year: 2026, legalForm: 'corporation', profit: e(3_000_000), lossForward: e(5_000_000), municipalities: town(400) })
    expect(r.taxableIncome).toBe(e(800_000))
    expect(r.lossForward).toBe(e(2_800_000))
    expect(computeGewst({ year: 2026, legalForm: 'corporation', profit: e(-1_000), lossForward: e(500), municipalities: town(400) }).lossForward).toBe(e(1_500))
  })

  test('§ 8 Nr. 5, § 9 Nr. 2a GewStG: dividends below and from 15 %', () => {
    const base = { year: 2026, legalForm: 'corporation', municipalities: town(400) } as const
    // 10 % holding: profit holds 5 % of 10,000, the other 95 % come back
    expect(computeGewst({ ...base, profit: e(500), dividends: [{ share: 1_000, excluded: e(9_500) }] }).tradeIncome).toBe(e(10_000))
    // sole trader with 20 %: 60 % in the profit leave the base
    expect(computeGewst({ ...base, legalForm: 'person', profit: e(66_000), dividends: [{ share: 2_000, excluded: e(4_000), included: e(6_000) }] }).tradeIncome).toBe(e(60_000))
  })

  test('§ 9 Nr. 1, 2, 5 GewStG: property tax, partnership profit and donations', () => {
    const r = computeGewst({
      year: 2026,
      legalForm: 'corporation',
      profit: e(100_000),
      reductions: { property: e(3_000), partnershipProfit: e(20_000) },
      donations: e(10_000),
      municipalities: town(400),
    })
    expect(r.tradeIncome).toBe(e(77_000))
  })

  test('§ 16 Abs. 4 GewStG: minimum multiplier 280 % from 2027 (BGBl. 2026 I Nr. 197), 200 % before', () => {
    const warnings = (year: number) => computeGewst({ year, legalForm: 'corporation', profit: e(10_000), municipalities: town(250) }).warnings
    expect(warnings(2026)).toEqual([])
    expect(warnings(2027)).toHaveLength(1)
  })
})

describe('Organschaft, § 2 Abs. 2 Satz 2 GewStG', () => {
  const town = [{ name: 'Ulm', multiplier: 400 }]
  test('R 7.1 Abs. 5 GewStR: trade income is found for each company, the parent pays for both', () => {
    // Each one has its own allowance of 200,000 for financing
    const daughter = computeGewst({ year: 2026, legalForm: 'corporation', profit: e(50_000), financing: { interest: e(240_000) }, municipalities: town, controlled: true })
    expect(daughter).toMatchObject({ attributed: e(60_000), tradeIncome: e(60_000), base: 0, tax: 0, lossForward: 0 })
    const parent = computeGewst({ year: 2026, legalForm: 'corporation', profit: e(40_000), financing: { interest: e(200_000) }, municipalities: town, members: [{ name: 'Tochter', income: daughter.attributed! }] })
    expect(parent).toMatchObject({ tradeIncome: e(100_000), base: e(3_500), tax: e(14_000) })
  })
  test('§ 10a Satz 3 GewStG: losses from before the agreement rest, later ones go to the parent', () => {
    expect(computeGewst({ year: 2026, legalForm: 'corporation', profit: e(-20_000), lossForward: e(70_000), municipalities: town, controlled: true })).toMatchObject({ attributed: e(-20_000), lossForward: e(70_000), tax: 0 })
    expect(computeGewst({ year: 2026, legalForm: 'corporation', profit: e(50_000), municipalities: town, members: [{ name: 'Tochter', income: e(-20_000) }] }).tradeIncome).toBe(e(30_000))
  })
})
