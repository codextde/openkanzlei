import { describe, expect, test } from 'bun:test'
import {
  AFA_TABLE,
  buildingRate,
  decliningMaximum,
  investmentDeduction,
  lowValueOptions,
  schedule,
  schedules,
  searchAfa,
  smeSpecialMaximum,
  useInvestmentDeduction,
  type Asset,
  type BookPlan,
  type Method,
  type Schedule,
} from '../../src/core/assets/depreciation.ts'

const e = (euro: number) => Math.round(euro * 100)
const tax = (acquired: string, cost: number, method: Method, more: Partial<Asset> & { plan?: Partial<BookPlan> } = {}): Asset => {
  const { plan, ...asset } = more
  return { acquired, cost: e(cost), books: { tax: { method, ...plan } }, ...asset }
}
const planned = (s: Schedule) => s.years.map((y) => y.depreciation / 100)
const closing = (s: Schedule) => s.years.map((y) => y.closing / 100)

/** What must hold for every schedule. */
function check(s: Schedule, residual = 0) {
  let value = 0
  for (const y of s.years) {
    expect(y.opening).toBe(value)
    expect(y.closing).toBe(y.opening + y.additions - y.reduction - y.depreciation - y.special - y.writeDown + y.writeUp - y.disposed)
    expect(y.months.reduce((a, m) => a + m.depreciation, 0)).toBe(y.depreciation + y.special)
    expect(y.months.at(-1)!.value).toBe(y.closing)
    expect(y.months.every((m) => Number.isInteger(m.depreciation) && Number.isInteger(m.value))).toBe(true)
    value = y.closing
  }
  if (!s.disposal) expect(value).toBe(residual)
}

describe('official examples', () => {
  test('§ 7 Abs. 2, 3 EStG, H 7.4 EStH: declining 20 % from April 2024 with change to linear', () => {
    const s = schedule(tax('2024-04-10', 60_000, { kind: 'declining', months: 72 }), 'tax')
    expect(planned(s)).toEqual([9_000, 10_200, 9_600, 9_600, 9_600, 9_600, 2_400])
    expect(closing(s)).toEqual([51_000, 40_800, 31_200, 21_600, 12_000, 2_400, 0])
    check(s)
  })

  test('§ 7a Abs. 1, 9 EStG, H 7a EStH example 1: later cost in the special depreciation period', () => {
    const s = schedule(
      tax('2021-01-10', 10_000, { kind: 'linear', months: 120 }, {
        plan: { special: { kind: 'sme', shares: { 2021: 2_000 } } },
        events: [{ type: 'cost', date: '2024-06-01', amount: e(1_800) }, { type: 'cost', date: '2025-03-01', amount: e(200) }],
      }),
      'tax',
    )
    expect(closing(s).slice(2, 5)).toEqual([5_000, 5_260, 4_220])
    expect(s.years[3]).toMatchObject({ depreciation: e(1_180), special: e(360) })
    expect(s.years[4]).toMatchObject({ depreciation: e(1_200), special: e(40) })
    expect(s.years[5]!.depreciation).toBe(e(844)) // rest 4,220 over 5 years
    check(s)
  })

  test('§ 7a Abs. 9 EStG, H 7a EStH: building after the special depreciation period, 5 % of the rest', () => {
    const s = schedule(
      tax('2001-01-10', 500_000, { kind: 'building', rate: 400 }, { type: 'building', plan: { special: { kind: 'other', years: 5, max: 5_000, shares: { 2001: 2_000, 2002: 2_000, 2003: 1_000 } } } }),
      'tax',
    )
    expect(s.years[4]!.closing).toBe(e(150_000))
    expect(s.years[5]!.depreciation).toBe(e(7_500))
    expect(s.years).toHaveLength(25)
    check(s)
  })
})

describe('linear and declining', () => {
  test('§ 7 Abs. 1 Satz 4 EStG: the month of purchase counts in full', () => {
    const s = schedule(tax('2026-05-31', 36_000, { kind: 'linear', months: 36 }), 'tax')
    expect(planned(s)).toEqual([8_000, 12_000, 12_000, 4_000])
    expect(s.years[0]!.months).toHaveLength(8)
    expect(s.years[0]!.months[0]).toEqual({ month: '2026-05', depreciation: e(1_000), value: e(35_000) })
    check(s)
  })

  test('§ 7 Abs. 2 EStG: legal maximum per purchase window', () => {
    const rate = (date: string, years: number) => {
      const r = decliningMaximum(date, years * 12)
      return r && Math.round((r.num / r.den) * 1e6) / 1e4
    }
    expect(rate('2020-01-01', 10)).toBe(25)
    expect(rate('2022-12-31', 13)).toBe(19.2308) // 2.5 x 7.69 %
    expect(rate('2023-06-01', 10)).toBeNull()
    expect(rate('2024-03-31', 10)).toBeNull()
    expect(rate('2024-04-01', 13)).toBe(15.3846)
    expect(rate('2024-04-01', 8)).toBe(20)
    expect(rate('2025-06-30', 10)).toBeNull()
    expect(rate('2025-07-01', 10)).toBe(30)
    expect(rate('2027-12-31', 13)).toBe(23.0769)
    expect(rate('2028-01-01', 10)).toBeNull()
  })

  test('§ 7 Abs. 2 EStG as of 2025 (Investitionsbooster): 30 % for a machine with 10 years', () => {
    const s = schedule(tax('2025-07-15', 100_000, { kind: 'declining', months: 120 }), 'tax')
    // 6/12 of 30,000, then 30 % of the book value until the rest over the remaining life is higher
    expect(planned(s).slice(0, 5)).toEqual([15_000, 25_500, 17_850, 12_495, 8_746.5])
    // 3.5 years left are 28.57 % a year, still below 30 %; 2.5 years left are 40 %
    expect(s.years.find((y) => y.method.startsWith('linear'))!.year).toBe(2033)
    check(s)
  })

  test('§ 7 Abs. 2 EStG: declining method refused outside the window, for intangibles and above the maximum', () => {
    expect(() => schedule(tax('2023-05-01', 1_000, { kind: 'declining', months: 60 }), 'tax')).toThrow('§ 52 Abs. 15')
    expect(() => schedule(tax('2025-08-01', 1_000, { kind: 'declining', months: 60 }, { type: 'intangible' }), 'tax')).toThrow('bewegliche')
    expect(() => schedule(tax('2024-05-01', 1_000, { kind: 'declining', months: 60, rate: 3_000 }), 'tax')).toThrow('Höchstsatz')
  })

  test('§ 253 Abs. 3 HGB: declining without change to linear takes the rest in the last year', () => {
    const s = schedule({ acquired: '2023-01-01', cost: e(10_000), books: { hgb: { method: { kind: 'declining', months: 60, rate: 3_000, switch: false } } } }, 'hgb')
    expect(planned(s)).toEqual([3_000, 2_100, 1_470, 1_029, 2_401])
    check(s)
  })

  test('§ 7 Abs. 1 Satz 6 EStG: depreciation by output', () => {
    const s = schedule(tax('2026-01-01', 50_000, { kind: 'units', total: 250_000, used: { 2026: 60_000, 2027: 90_000, 2028: 100_000 } }), 'tax')
    expect(planned(s)).toEqual([12_000, 18_000, 20_000])
    check(s)
    expect(schedule(tax('2026-01-01', 50_000, { kind: 'units', total: 250_000, used: { 2026: 60_000 } }), 'tax').warnings).toHaveLength(1)
    expect(planned(schedule(tax('2026-01-01', 100, { kind: 'units', total: 3, used: { 2026: 1, 2027: 1, 2028: 1 } }), 'tax'))).toEqual([33.33, 33.34, 33.33])
  })

  test('fiscal year from April: pro rata within the fiscal year', () => {
    const s = schedule(tax('2026-02-10', 12_000, { kind: 'linear', months: 12 * 3 }), 'tax', { fiscalYearStart: 4 })
    expect(s.years.map((y) => [y.year, y.from, y.to, y.depreciation / 100])).toEqual([
      [2025, '2026-02-01', '2026-03-31', 666.67],
      [2026, '2026-04-01', '2027-03-31', 4_000],
      [2027, '2027-04-01', '2028-03-31', 4_000],
      [2028, '2028-04-01', '2029-03-31', 3_333.33],
    ])
    check(s)
  })
})

describe('low value and special rules', () => {
  test('§ 6 Abs. 2, 2a EStG: options by net cost', () => {
    expect(lowValueOptions(e(250))).toEqual(['expense', 'capitalise'])
    expect(lowValueOptions(e(250.01))).toEqual(['immediate', 'pool', 'capitalise'])
    expect(lowValueOptions(e(800))).toEqual(['immediate', 'pool', 'capitalise'])
    expect(lowValueOptions(e(800.01))).toEqual(['pool', 'capitalise'])
    expect(lowValueOptions(e(1_000.01))).toEqual(['capitalise'])
  })
  test('§ 6 Abs. 2 EStG: immediate deduction up to 800 euro after the reduction of § 7g Abs. 2', () => {
    expect(planned(schedule(tax('2026-11-20', 800, { kind: 'immediate' }), 'tax'))).toEqual([800])
    expect(() => schedule(tax('2026-11-20', 800.01, { kind: 'immediate' }), 'tax')).toThrow('800 Euro')
    const s = schedule(tax('2026-11-20', 1_500, { kind: 'immediate' }, { plan: { reduction: e(750) } }), 'tax')
    expect(s.years[0]).toMatchObject({ additions: e(1_500), reduction: e(750), depreciation: e(750), closing: 0 })
  })
  test('§ 6 Abs. 2a EStG: pool of 2026 over five years without pro rata, a sale changes nothing', () => {
    const pool = tax('2026-10-01', 4_999.99, { kind: 'pool' })
    const s = schedule(pool, 'tax')
    expect(planned(s)).toEqual([1_000, 1_000, 1_000, 1_000, 999.99])
    check(s)
    const sold = schedule({ ...pool, disposal: { date: '2027-03-01', kind: 'sale', proceeds: e(200) } }, 'tax')
    expect(planned(sold)).toEqual(planned(s))
    expect(sold.disposal).toMatchObject({ bookValue: 0, gain: e(200) })
  })
  test('BMF 22.02.2022: computers and software in the year of purchase', () => {
    expect(planned(schedule(tax('2026-12-30', 2_400, { kind: 'digital' }), 'tax'))).toEqual([2_400])
  })
  test('§ 7 Abs. 2a EStG: 75, 10, 5, 5, 3, 2 % for an electric car, no pro rata', () => {
    const s = schedule(tax('2025-09-10', 60_000, { kind: 'electricCar' }), 'tax')
    expect(planned(s)).toEqual([45_000, 6_000, 3_000, 3_000, 1_800, 1_200])
    check(s)
    expect(() => schedule(tax('2025-06-30', 60_000, { kind: 'electricCar' }), 'tax')).toThrow('01.07.2025')
    expect(() => schedule(tax('2025-09-10', 60_000, { kind: 'electricCar' }, { plan: { special: { kind: 'sme', shares: { 2025: 1_000 } } } }), 'tax')).toThrow('Sonderabschreibung')
  })
  test('§ 7g Abs. 5 EStG: 40 % in total for purchases since 2024, 20 % before', () => {
    expect([smeSpecialMaximum('2023-12-31'), smeSpecialMaximum('2024-01-01')]).toEqual([2_000, 4_000])
    const s = schedule(tax('2026-01-15', 50_000, { kind: 'linear', months: 120 }, { plan: { special: { kind: 'sme', shares: { 2026: 2_500, 2028: 1_500 } } } }), 'tax')
    expect(s.years.map((y) => (y.depreciation + y.special) / 100)).toEqual([17_500, 5_000, 12_500, 5_000, 5_000, 1_000, 1_000, 1_000, 1_000, 1_000])
    check(s)
    const over = { kind: 'sme', shares: { 2026: 4_001 } } as const
    expect(() => schedule(tax('2026-01-15', 50_000, { kind: 'linear', months: 120 }, { plan: { special: over } }), 'tax')).toThrow('40 %')
    const late = { kind: 'sme', shares: { 2031: 1_000 } } as const
    expect(() => schedule(tax('2026-01-15', 50_000, { kind: 'linear', months: 120 }, { plan: { special: late } }), 'tax')).toThrow('Begünstigungszeitraum')
  })
  test('§ 7g Abs. 5 with § 7 Abs. 2 EStG: special and declining depreciation together', () => {
    const s = schedule(tax('2026-01-15', 100_000, { kind: 'declining', months: 120 }, { plan: { special: { kind: 'sme', shares: { 2026: 4_000 } } } }), 'tax')
    expect(s.years[0]).toMatchObject({ depreciation: e(30_000), special: e(40_000), closing: e(30_000) })
    expect(s.years[1]!.depreciation).toBe(e(9_000))
    check(s)
  })
  test('§ 7g Abs. 1 to 3 EStG: investment deduction', () => {
    expect(investmentDeduction(e(80_000), 2026, e(150_000))).toEqual({ allowed: e(40_000), useUntil: 2029, reasons: [] })
    expect(investmentDeduction(e(80_000), 2026, e(200_000.01)).allowed).toBe(0)
    expect(investmentDeduction(e(500_000), 2026, e(100_000), e(50_000)).allowed).toBe(e(150_000))
    expect(useInvestmentDeduction(e(60_000), e(40_000))).toEqual({ addBack: e(30_000), reduction: e(30_000), toReverse: e(10_000) })
    const s = schedule(tax('2026-07-01', 60_000, { kind: 'linear', months: 60 }, { plan: { reduction: e(30_000) } }), 'tax')
    expect(planned(s)).toEqual([3_000, 6_000, 6_000, 6_000, 6_000, 3_000])
    check(s)
  })
})

describe('buildings', () => {
  test('§ 7 Abs. 4 EStG: rates', () => {
    const rate = (business: boolean, residential: boolean, completed: string, application?: string) => buildingRate({ business, residential, completed, ...(application ? { application } : {}) }).rate
    expect(rate(true, false, '1990-01-01', '1988-01-01')).toBe(300)
    expect(rate(true, false, '1986-01-01', '1985-03-31')).toBe(200)
    expect(rate(false, true, '2022-12-31')).toBe(200)
    expect(rate(false, true, '2023-01-01')).toBe(300)
    expect(rate(false, true, '1924-12-31')).toBe(250)
  })
  test('§ 7 Abs. 4 Satz 1 EStG: 3 % until fully written off, last year shorter', () => {
    const s = schedule(tax('2026-01-01', 1_000_000, { kind: 'building', rate: 300 }, { type: 'building' }), 'tax')
    expect(s.years).toHaveLength(34)
    expect(s.years[0]!.depreciation).toBe(e(30_000))
    expect(s.years[33]!.depreciation).toBe(e(10_000))
    check(s)
  })
  test('§ 7 Abs. 4 EStG, H 7.4 EStH (BFH 20.02.1975): later cost keeps the percentage', () => {
    const s = schedule(tax('2020-01-01', 500_000, { kind: 'building', rate: 200 }, { type: 'building', events: [{ type: 'cost', date: '2026-08-01', amount: e(100_000) }] }), 'tax')
    expect(s.years[5]!.depreciation).toBe(e(10_000))
    expect(s.years[6]!.depreciation).toBe(e(12_000)) // 2 % of 600,000, as if spent on 1 January
    check(s)
  })
  test('§ 7 Abs. 5a EStG: 5 % of the book value, pro rata, later linear over the rest of 33 1/3 years', () => {
    const s = schedule(tax('2026-05-10', 400_000, { kind: 'buildingDeclining' }, { type: 'building' }), 'tax')
    expect(planned(s).slice(0, 2)).toEqual([13_333.33, 19_333.33])
    expect(s.years.find((y) => y.method.startsWith('linear'))!.year).toBe(2040)
    check(s)
    expect(() => schedule(tax('2023-09-30', 1, { kind: 'buildingDeclining' }, { type: 'building' }), 'tax')).toThrow('30.09.2023')
  })
  test('§ 7b EStG: 5 % a year for four years on the capped base next to 3 %', () => {
    const s = schedule(
      tax('2026-01-01', 500_000, { kind: 'building', rate: 300 }, { type: 'building', plan: { special: { kind: 'rentalHousing', base: e(400_000), shares: { 2026: 500, 2027: 500, 2028: 500, 2029: 500 } } } }),
      'tax',
    )
    expect(s.years.slice(0, 4).map((y) => [y.depreciation / 100, y.special / 100])).toEqual(Array.from({ length: 4 }, () => [15_000, 20_000]))
    expect(s.years[4]!.depreciation).toBe(e(12_272.73)) // 360,000 over 29 1/3 years
    check(s)
  })
})

describe('events and disposal', () => {
  test('§ 6 Abs. 1 Nr. 1 EStG: write-down, then write-up at most to the continued cost', () => {
    const s = schedule(
      tax('2024-01-01', 100_000, { kind: 'linear', months: 120 }, {
        events: [{ type: 'value', date: '2025-12-31', value: e(40_000) }, { type: 'value', date: '2027-12-31', value: e(90_000) }],
      }),
      'tax',
    )
    expect(s.years[1]).toMatchObject({ depreciation: e(10_000), writeDown: e(40_000), closing: e(40_000) })
    expect(s.years[2]!.depreciation).toBe(e(5_000)) // 40,000 over 8 years
    expect(s.years[3]).toMatchObject({ depreciation: e(5_000), writeUp: e(30_000), closing: e(60_000) })
    expect(s.years[4]!.depreciation).toBe(e(10_000))
    check(s)
  })
  test('§ 6 Abs. 1 Nr. 1 Satz 4 EStG: a higher value without earlier write-down changes nothing', () => {
    const s = schedule(tax('2024-01-01', 10_000, { kind: 'linear', months: 60 }, { events: [{ type: 'value', date: '2025-12-31', value: e(50_000) }] }), 'tax')
    expect(s.years.every((y) => y.writeUp === 0)).toBe(true)
  })
  test('§ 253 Abs. 5 Satz 2 HGB: no write-up of goodwill', () => {
    const asset: Asset = {
      acquired: '2024-01-01',
      cost: e(150_000),
      type: 'goodwill',
      books: { hgb: { method: { kind: 'linear', months: 120 } }, tax: { method: { kind: 'linear', months: 180 } } },
      events: [{ type: 'value', date: '2025-12-31', value: e(50_000) }, { type: 'value', date: '2026-12-31', value: e(100_000) }],
    }
    const hgb = schedule(asset, 'hgb')
    expect(hgb.years[2]!.writeUp).toBe(0)
    expect(hgb.warnings).toHaveLength(1)
    expect(schedule(asset, 'tax').years[2]!.writeUp).toBeGreaterThan(0)
  })
  test('§ 11c Abs. 2 EStDV: building after a write-down goes on with the percentage of the lower base', () => {
    const s = schedule(tax('2024-01-01', 1_000_000, { kind: 'building', rate: 300 }, { type: 'building', events: [{ type: 'value', date: '2025-12-31', value: e(840_000) }] }), 'tax')
    expect(s.years[1]!.writeDown).toBe(e(100_000))
    expect(s.years[2]!.depreciation).toBe(e(27_000))
    check(s)
  })
  test('R 7.4 Abs. 8 EStR: sale with book profit, depreciation up to the sale', () => {
    const asset = tax('2024-01-01', 60_000, { kind: 'linear', months: 60 }, { disposal: { date: '2026-06-30', kind: 'sale', proceeds: e(40_000) } })
    const s = schedule(asset, 'tax')
    expect(planned(s)).toEqual([12_000, 12_000, 6_000])
    expect(s.disposal).toEqual({ date: '2026-06-30', bookValue: e(30_000), proceeds: e(40_000), gain: e(10_000) })
    check(s)
    const mid = { ...asset, disposal: { date: '2026-06-15', kind: 'sale', proceeds: e(40_000) } } as Asset
    expect(schedule(mid, 'tax').disposal!.bookValue).toBe(e(31_000))
    expect(schedule(mid, 'tax', { disposalMonth: 'full' }).disposal!.bookValue).toBe(e(30_000))
  })
  test('scrapping: the book value is a loss, also after full depreciation with a memo value', () => {
    const lost = schedule(tax('2024-01-01', 60_000, { kind: 'linear', months: 60 }, { disposal: { date: '2025-12-31', kind: 'scrap' } }), 'tax')
    expect(lost.disposal).toMatchObject({ bookValue: e(36_000), gain: e(-36_000) })
    const old = schedule(tax('2020-01-01', 3_000, { kind: 'linear', months: 36 }, { plan: { residual: e(1) }, disposal: { date: '2026-05-10', kind: 'scrap' } }), 'tax')
    expect(old.years).toHaveLength(7)
    expect(old.disposal).toMatchObject({ bookValue: e(1), gain: e(-1) })
    check(old)
  })
  test('R 7.4 Abs. 9 EStR: later cost with a new estimate of the remaining life', () => {
    const s = schedule(tax('2024-01-01', 50_000, { kind: 'linear', months: 60 }, { events: [{ type: 'cost', date: '2026-09-01', amount: e(10_000), monthsLeft: 60 }] }), 'tax')
    expect(planned(s)).toEqual([10_000, 10_000, 8_000, 8_000, 8_000, 8_000, 8_000])
    // earlier months keep their share of the old plan, the increase falls on September to December
    expect(s.years[2]!.months.every((m) => m.value >= 0)).toBe(true)
    check(s)
  })
  test('land: no depreciation, only a lower value', () => {
    const s = schedule(tax('2024-01-01', 100_000, { kind: 'none' }, { type: 'land', events: [{ type: 'value', date: '2025-12-31', value: e(80_000) }] }), 'tax', { until: 2027 })
    expect(closing(s)).toEqual([100_000, 80_000, 80_000, 80_000])
  })
})

describe('takeover from another firm', () => {
  /** Like `check`, starting with the value taken over. */
  const ends = (s: Schedule, start: number, residual = 0) => {
    expect(s.years[0]).toMatchObject({ opening: start, reduction: 0 })
    for (const [i, y] of s.years.entries()) {
      if (i) expect(y.opening).toBe(s.years[i - 1]!.closing)
      expect(y.closing).toBe(y.opening + y.additions - y.depreciation - y.special - y.writeDown + y.writeUp - y.disposed)
      expect(y.months.reduce((sum, m) => sum + m.depreciation, 0)).toBe(y.depreciation + y.special)
      expect(y.months.at(-1)!.value).toBe(y.closing)
    }
    expect(s.years.at(-1)!.closing).toBe(residual)
    expect(s.total).toBe(start + s.years.reduce((sum, y) => sum + y.additions, 0) - residual)
  }
  const from = (asset: Asset, takeover: BookPlan['takeover']): Asset => ({ ...asset, books: { tax: { ...asset.books.tax!, takeover } } })

  test('§ 7 Abs. 1 EStG: linear goes on with the value and the months left', () => {
    const asset = tax('2023-03-10', 10_000, { kind: 'linear', months: 84 })
    // full euros in the former firm: 5,952 instead of 5,952.39; 34 of 84 months are over
    const s = schedule(from(asset, { date: '2026-01-01', value: e(5_952) }), 'tax')
    expect(s.years.map((y) => [y.year, y.additions])).toEqual([2026, 2027, 2028, 2029, 2030].map((y) => [y, 0]))
    expect(planned(s)).toEqual([1_428.48, 1_428.48, 1_428.48, 1_428.48, 238.08])
    expect(s.years[0]!.months[0]).toEqual({ month: '2026-01', depreciation: e(119.04), value: e(5_832.96) })
    ends(s, e(5_952))
    const longer = schedule(from(asset, { date: '2026-01-01', value: e(6_000), monthsLeft: 60 }), 'tax')
    expect(planned(longer)).toEqual([1_200, 1_200, 1_200, 1_200, 1_200])
    ends(longer, e(6_000))
  })

  test('§ 7 Abs. 2 EStG: the declining rate follows the original purchase, the change to linear stays', () => {
    const asset = tax('2025-07-15', 100_000, { kind: 'declining', months: 120 })
    const s = schedule(from(asset, { date: '2028-01-01', value: e(41_650) }), 'tax') // no window for 2028
    expect(planned(s).slice(0, 2)).toEqual([12_495, 8_746.5])
    expect(s.years.find((y) => y.method.startsWith('linear'))!.year).toBe(2033)
    ends(s, e(41_650))
    const late = schedule(from(asset, { date: '2034-01-01', value: e(4_000) }), 'tax') // 18 of 120 months left
    expect(planned(late)).toEqual([2_666.67, 1_333.33])
    expect(late.years[0]!.method).toStartWith('linear')
  })

  test('§ 7 Abs. 4 EStG: the building keeps the percentage of the original cost', () => {
    const asset = tax('2020-01-01', 500_000, { kind: 'building', rate: 200 }, { type: 'building', events: [{ type: 'cost', date: '2022-08-01', amount: e(100_000) }] })
    const s = schedule(from(asset, { date: '2026-01-01', value: e(530_000.5) }), 'tax')
    expect(s.years[0]!.depreciation).toBe(e(12_000)) // 2 % of 600,000 including the later cost before the takeover
    expect(s.years.at(-1)!.depreciation).toBe(e(2_000.5))
    ends(s, e(530_000.5))
  })

  test('§ 6 Abs. 2a, § 7 Abs. 2a EStG: pool and electric car keep the shares of the original cost, the last year takes the rest', () => {
    const pool = schedule(from(tax('2024-05-01', 5_000, { kind: 'pool' }), { date: '2026-01-01', value: e(3_001) }), 'tax')
    expect(planned(pool)).toEqual([1_000, 1_000, 1_001])
    ends(pool, e(3_001))
    const car = schedule(from(tax('2025-09-10', 60_000, { kind: 'electricCar' }), { date: '2027-01-01', value: e(8_999) }), 'tax')
    expect(planned(car)).toEqual([3_000, 3_000, 1_800, 1_199])
    ends(car, e(8_999))
  })

  test('§ 7g Abs. 5, § 7a Abs. 9 EStG: special depreciation goes on from the original cost', () => {
    const asset = tax('2024-01-15', 50_000, { kind: 'linear', months: 120 }, { plan: { special: { kind: 'sme', shares: { 2024: 2_000, 2026: 1_000, 2027: 1_000 } } } })
    const s = schedule(from(asset, { date: '2026-01-01', value: e(30_002) }), 'tax')
    expect(s.years.slice(0, 3).map((y) => [y.depreciation / 100, y.special / 100])).toEqual([[5_000, 5_000], [5_000, 5_000], [5_000, 0]])
    expect(s.years[3]!.depreciation).toBe(e(1_000.4)) // 5,002 over the five years left
    ends(s, e(30_002))
  })

  test('§ 6 Abs. 1 Nr. 1 Satz 4 EStG: a write-down before the takeover allows a write-up up to the continued cost', () => {
    const events: Asset['events'] = [{ type: 'value', date: '2025-12-31', value: e(40_000) }, { type: 'value', date: '2027-12-31', value: e(90_000) }]
    const asset = tax('2024-01-01', 100_000, { kind: 'linear', months: 120 }, { events })
    const s = schedule(from(asset, { date: '2026-01-01', value: e(40_000) }), 'tax')
    expect(s.years[1]).toMatchObject({ depreciation: e(5_000), writeUp: e(30_000), closing: e(60_000) })
    ends(s, e(40_000))
    const unknown = schedule(from({ ...asset, events: events.slice(1) }, { date: '2026-01-01', value: e(40_000) }), 'tax')
    expect(unknown.years.every((y) => y.writeUp === 0)).toBe(true)
  })

  test('with the computed value every method goes on as without a takeover, with any other value it ends exactly', () => {
    const later = [{ type: 'cost', date: '2027-08-20', amount: 1_234_567 }] as Asset['events']
    const special = { kind: 'sme', shares: { 2026: 1_333, 2028: 1_111, 2029: 777 } } as const
    const used = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [2025 + i, 7 + i]))
    const cases: [Method, Partial<Asset> & { plan?: Partial<BookPlan> }][] = [
      [{ kind: 'linear', months: 95 }, { events: later }],
      [{ kind: 'linear', months: 95 }, { events: [{ type: 'cost', date: '2027-08-20', amount: 1_234_567, monthsLeft: 77 }] }],
      [{ kind: 'linear', months: 40 }, { plan: { special, reduction: 1_000_001 } }],
      [{ kind: 'linear', months: 120 }, { plan: { special }, events: [{ type: 'value', date: '2028-12-31', value: 900_000 }, { type: 'value', date: '2030-12-31', value: 9_000_000 }] }],
      [{ kind: 'declining', months: 101 }, { events: later }],
      [{ kind: 'declining', months: 101 }, { plan: { special } }],
      [{ kind: 'declining', months: 101, switch: false }, {}],
      [{ kind: 'building', rate: 300 }, { type: 'building', events: [...later!, { type: 'value', date: '2030-12-31', value: 5_000_000 }] }],
      [{ kind: 'building', rate: 300 }, { type: 'building', plan: { special: { kind: 'rentalHousing', base: 8_000_001, shares: { 2026: 500, 2027: 500, 2028: 500 } } } }],
      [{ kind: 'buildingDeclining' }, { type: 'building' }],
      [{ kind: 'electricCar' }, { events: later }],
      [{ kind: 'pool' }, {}],
      [{ kind: 'units', total: 99, used }, { events: later }],
    ]
    for (const start of [1, 7])
      for (const residual of [0, 100])
        for (const [method, more] of cases) {
          const asset = tax('2026-03-17', 98_765.43, method, { ...more, plan: { residual, ...more.plan } })
          const all = schedule(asset, 'tax', { fiscalYearStart: start })
          check(all, residual)
          for (const row of all.years.slice(1)) {
            const go = (value: number) => schedule(from(asset, { date: row.from, value }), 'tax', { fiscalYearStart: start })
            expect(go(row.opening).years).toEqual(all.years.filter((y) => y.year >= row.year))
            for (const other of [row.opening - 37, row.opening + 41]) if (other > residual) ends(go(other), other, residual)
          }
        }
  })

  test('disposal after the takeover, and values that cannot be right', () => {
    const asset = tax('2023-01-01', 12_000, { kind: 'linear', months: 72 })
    const sold = schedule({ ...from(asset, { date: '2026-01-01', value: e(6_000) }), disposal: { date: '2026-06-30', kind: 'sale', proceeds: e(7_000) } }, 'tax')
    expect(sold.disposal).toMatchObject({ bookValue: e(5_000), gain: e(2_000) })
    const go = (takeover: BookPlan['takeover'], more: Partial<Asset> = {}) => () => schedule({ ...from(asset, takeover), ...more }, 'tax')
    expect(go({ date: '2026-02-01', value: 1 })).toThrow('ersten Tag')
    expect(go({ date: '2023-01-01', value: 1 })).toThrow('nach dem Zugang')
    expect(go({ date: '2026-01-01', value: e(12_000.01) })).toThrow('Anschaffungskosten')
    expect(go({ date: '2026-01-01', value: -1 })).toThrow('negativ')
    expect(go({ date: '2026-01-01', value: 1, monthsLeft: 0 })).toThrow('vollen Monaten')
    expect(go({ date: '2026-01-01', value: 1 }, { disposal: { date: '2025-12-31', kind: 'scrap' } })).toThrow('vor der Übernahme')
    // life over, value left: written off in the first year
    expect(planned(schedule(from(asset, { date: '2030-01-01', value: e(5) }), 'tax'))).toEqual([5])
    expect(closing(schedule(from(asset, { date: '2030-01-01', value: 0 }), 'tax'))).toEqual([0])
  })
})

describe('parallel books and totals', () => {
  test('commercial, tax and cost books side by side', () => {
    const [hgb, taxBook, calc] = schedules({
      acquired: '2026-01-10',
      cost: e(80_000),
      books: {
        hgb: { method: { kind: 'linear', months: 96 }, residual: e(8_000) },
        tax: { method: { kind: 'declining', months: 72 } },
        calc: { method: { kind: 'linear', months: 120 }, cost: e(100_000) },
      },
    })
    expect(hgb!.years[0]!.depreciation).toBe(e(9_000))
    expect(taxBook!.years[0]!.depreciation).toBe(e(24_000))
    expect(calc!.years[0]!.depreciation).toBe(e(10_000))
    check(hgb!, e(8_000))
    check(taxBook!)
    check(calc!)
  })

  test('every plan ends exactly at the residual value, months add up to the year', () => {
    const methods = (months: number): Method[] => [
      { kind: 'linear', months },
      { kind: 'declining', months },
      { kind: 'declining', months, switch: false },
      { kind: 'digital' },
      { kind: 'electricCar' },
      { kind: 'pool' },
    ]
    for (let i = 0; i < 40; i++) {
      const cost = 100_003 + i * 733_331
      const months = 13 + i * 7
      const acquired = `2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`
      for (const method of methods(months)) {
        const residual = i % 3 === 0 ? 100 : 0
        const s = schedule({ acquired, cost, books: { tax: { method, residual } } }, 'tax', { fiscalYearStart: (i % 12) + 1 })
        check(s, residual)
        expect(s.total).toBe(cost - residual)
      }
    }
  })
})

describe('AfA table', () => {
  test('BMF 15.12.2000, BStBl. I S. 1532: lives of common assets', () => {
    expect(AFA_TABLE.length).toBeGreaterThan(200)
    const years = (no: string) => AFA_TABLE.find((x) => x.no === no)?.years
    expect(years('4.2.1')).toBe(6) // cars
    expect(years('4.2.3')).toBe(9) // trucks
    expect(years('6.15')).toBe(13) // office furniture
    expect(years('3.1.6')).toBe(20) // photovoltaics
    expect(years('6.14.3.2')).toBe(3) // PCs, unless the one-year rule is used
    expect(searchAfa('büromöbel').map((x) => x.no)).toEqual(['6.15'])
    expect(searchAfa('sägen mobil')[0]).toMatchObject({ years: 8 })
  })
})
