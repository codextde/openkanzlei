import { describe, expect, test } from 'bun:test'
import { ACTIVITIES, closingValue, editionOf, farmArea, fee, findActivity, fullFee, invoice, travel } from '../../src/core/fees/stbvv.ts'

const e = (euro: number) => Math.round(euro * 100)

describe('fee tables of BGBl. 2025 I Nr. 105, in force since 1 July 2025', () => {
  test('Anlage 1 StBVV, table A: steps and extension', () => {
    const values: [number, number][] = [
      [1, 31], [300, 31], [300.01, 56], [5_000, 375], [185_000, 2_168], [600_000, 3_404],
      [600_000.01, 3_553], [650_000, 3_553], // + 149 per started 50,000
      [5_000_000, 16_516], // + 88 x 149
      [5_000_001, 16_628], // + 112
      [25_000_000, 61_316], // + 400 x 112
      [25_050_000, 61_404], // + 88
    ]
    for (const [value, full] of values) expect(fullFee('A', e(value))).toBe(e(full))
  })
  test('Anlage 2 StBVV, table B: steps and extension', () => {
    const values: [number, number][] = [[3_000, 49], [15_000, 151], [50_000_000, 6_923], [55_000_000, 7_196], [125_000_000, 11_018], [137_500_000, 11_495], [250_000_000, 15_788], [250_000_001, 16_469]]
    for (const [value, full] of values) expect(fullFee('B', e(value))).toBe(e(full))
  })
  test('Anlage 3 StBVV, table C: steps and extension', () => {
    const values: [number, number][] = [[15_000, 72], [100_000, 188], [100_001, 209], [500_000, 512], [550_000, 548], [1_000_000, 872]]
    for (const [value, full] of values) expect(fullFee('C', e(value))).toBe(e(full))
  })
  test('Anlage 4 StBVV, table D: hectares and turnover', () => {
    expect(fullFee('Da', 40)).toBe(e(369))
    expect(fullFee('Da', 1_000)).toBe(e(1_843))
    expect(fullFee('Da', 1_500)).toBe(e(2_688)) // + 500 x 1.69
    expect(fullFee('Da', 2_100)).toBe(e(3_686)) // + 1,000 x 1.69 + 100 x 1.53
    expect(fullFee('Db', e(500_000))).toBe(e(2_848))
    expect(fullFee('Db', e(600_000))).toBe(e(3_178))
  })
  test('Anlagen 1 to 4 StBVV: fees never fall', () => {
    for (const table of ['A', 'B', 'C', 'Db'] as const) {
      let last = 0
      for (let value = 1_000; value < 3e9; value = Math.round(value * 1.13)) {
        const full = fullFee(table, value)
        expect(full).toBeGreaterThanOrEqual(last)
        last = full
      }
    }
  })
})

describe('version of BGBl. 2020 I p. 1495, in force from 1 July 2020 to 30 June 2025', () => {
  const old = '2020-07-01'
  test('Anlagen 1 to 4 StBVV: steps and extensions', () => {
    const values: ['A' | 'B' | 'C' | 'Da' | 'Db', number, number][] = [
      ['A', 300, 29], ['A', 10_000, 571], ['A', 185_000, 2_045], ['A', 600_000, 3_211], ['A', 5_000_000, 15_619], ['A', 25_000_000, 58_019], ['A', 25_000_001, 58_102], // + 88 x 141, + 400 x 106, + 83
      ['B', 15_000, 142], ['B', 500_000, 785], ['B', 50_000_000, 6_532], ['B', 125_000_000, 10_402], ['B', 250_000_000, 14_902], ['B', 250_000_001, 15_544], // + 15 x 258, + 10 x 450, + 642
      ['C', 15_000, 68], ['C', 100_000, 177], ['C', 500_000, 483], ['C', 950_000, 789], // + 9 x 34
      ['Da', 40, 348], ['Da', 1_000, 1_738], ['Da', 1_500, 2_533], ['Da', 2_100, 3_472], // + 500 x 1.59; + 1,000 x 1.59 + 100 x 1.44
      ['Db', 40_000, 362], ['Db', 300_000, 1_919], ['Db', 500_000, 2_687], ['Db', 600_000, 2_999], // + 2 x 156
    ]
    for (const [table, value, full] of values) expect([table, value, fullFee(table, table === 'Da' ? value : e(value), old)]).toEqual([table, value, e(full)])
  })
  test('the new tables are higher at every step', () => {
    for (const table of ['A', 'B', 'C', 'Db'] as const) for (let value = 1_000; value < 3e10; value = Math.round(value * 1.07)) expect(fullFee(table, value)).toBeGreaterThan(fullFee(table, value, old))
    for (let area = 40; area < 14_000; area += 170) expect(fullFee('Da', area)).toBeGreaterThan(fullFee('Da', area, old))
  })
  test('§ 41 StBVV: the day of the order decides, a standing order changes at the end of the year', () => {
    expect([editionOf('2025-06-30'), editionOf('2025-07-01'), editionOf(null), editionOf('2025-06-30', '2025-12'), editionOf('2025-06-30', '2026-01'), editionOf(null, '2025-06'), editionOf(null, '2025-07')]).toEqual([old, '2025-07-01', '2025-07-01', old, '2025-07-01', old, '2025-07-01'])
  })
  test('§§ 13, 34 StBVV: half hours at 30 to 75 euros, 5 to 28 euros per employee', () => {
    expect(fee({ paragraph: '28', minutes: 46, tenths: e(75), ordered: '2025-01-10' })).toMatchObject({ count: 2, fee: e(150), range: [e(30), e(75)], warnings: [], law: '§ 28 StBVV, § 13 StBVV (Fassung bis 30.06.2025)' })
    expect(fee({ paragraph: '34.2', count: 10, ordered: '2025-01-10' })).toMatchObject({ range: [e(5), e(28)], fee: e(165) })
  })
  test('the older version counts some paragraphs differently and lacks others', () => {
    expect(fee({ paragraph: '23.1.2', value: e(10_000), ordered: '2025-01-10' }).law).toBe('§ 23 Satz 1 Nr. 2 StBVV (Fassung bis 30.06.2025)')
    expect(findActivity('24.1.4', old)).toBeUndefined()
    expect(findActivity('24.1.4')?.label).toBe('Mindeststeuererklärung')
  })
  test('§ 41 StBVV: an order from before July 2020 needs a version that is not on file', () => {
    expect(fee({ paragraph: '24.1.1', value: e(50_000), ordered: '2020-06-30' }).warnings.join()).toContain('Pauschale')
    expect(fee({ paragraph: '33.1', value: e(50_000), ordered: '2018-01-01', month: '2025-01' }).warnings).toEqual([])
  })
})

describe('activities', () => {
  test('citations are read in several forms', () => {
    for (const text of ['§ 24 Abs. 1 Nr. 1', '24.1.1', '§ 24 I 1', '§ 24 Abs. 1 Nr. 1 StBVV']) expect(findActivity(text)?.id).toBe('24.1.1')
    expect(findActivity('§ 35 Abs. 1 Nr. 1 Buchst. a')?.id).toBe('35.1.1a')
    expect(findActivity('§ 24 Abs. 1 Nr. 11a')?.id).toBe('24.1.11a')
    expect(findActivity('§ 28')?.id).toBe('28')
    expect(findActivity('§ 99')).toBeUndefined()
    expect(new Set(ACTIVITIES.map((x) => x.id)).size).toBe(ACTIVITIES.length)
    for (const x of ACTIVITIES) if (!x.time) expect(x.min! < x.max!).toBe(true)
  })

  test('§ 24 Abs. 1 Nr. 1 StBVV: income tax return, minimum value 8,000 euro, middle rate 3.5/10', () => {
    const r = fee({ paragraph: '24.1.1', value: e(3_000) })
    expect(r).toMatchObject({ value: e(8_000), rate: 3.5, range: [1, 6], law: '§ 24 Abs. 1 Nr. 1 StBVV' })
    expect(r.fee).toBe(Math.round(fullFee('A', e(8_000)) * 0.35))
  })

  test('§ 24 Abs. 1 Nr. 15 StBVV: rates in twentieths', () => {
    expect(fee({ paragraph: '24.1.15', value: e(5_000), tenths: 0.5 })).toMatchObject({ range: [0.5, 3], fee: e(18.75) })
  })

  test('§ 33 Abs. 1 StBVV: monthly bookkeeping for a year', () => {
    expect(fee({ paragraph: '§ 33 Abs. 1', value: e(500_000), tenths: 5, count: 12 }).fee).toBe(e(3_072)) // 12 x 256
  })

  test('§ 34 Abs. 2 StBVV: payroll per employee and month', () => {
    const r = fee({ paragraph: '34.2', count: 25, tenths: e(18) })
    expect(r).toMatchObject({ fee: e(450), range: [e(6), e(30)], warnings: [] })
    expect(fee({ paragraph: '34.2', count: 25, tenths: e(35) }).warnings).toHaveLength(1)
  })

  test('§ 13 StBVV: time fee per started quarter of an hour', () => {
    expect(fee({ paragraph: '§ 28', minutes: 46, tenths: e(41) })).toMatchObject({ count: 4, fee: e(164), warnings: [] })
    expect(fee({ paragraph: '§ 28', minutes: 60 }).fee).toBe(e(115)) // middle 28.75
    expect(() => fee({ paragraph: '§ 28' })).toThrow('Minuten')
  })

  test('§ 21 Abs. 1 Satz 2 StBVV: first consultation of a consumer at most 190 euro', () => {
    expect(fee({ paragraph: '21.1', value: e(50_000), tenths: 10, firstConsultation: true }).fee).toBe(e(190))
    expect(fee({ paragraph: '21.1', value: e(300), tenths: 10, firstConsultation: true }).fee).toBe(e(31))
  })

  test('§ 4 StBVV: warning outside the range', () => {
    expect(fee({ paragraph: '24.1.3', value: e(50_000), tenths: 9 }).warnings.join()).toContain('Textform')
  })

  test('§ 39 StBVV: table D is the sum of both parts', () => {
    const r = fee({ paragraph: '39.2.1', hectares: 40, value: e(40_000), tenths: 10 })
    expect(r.fee).toBe(e(369 + 384))
    expect(farmArea({ fields: 100, forest: 20, leasedOut: 40 }, e(240_000))).toBe(170) // 1,500 euro per hectare: 150 + 10 + 10
  })
})

describe('values, expenses and invoice', () => {
  test('§ 35 Abs. 2 StBVV: mean of balance sheet total and output', () => {
    expect(closingValue({ assets: e(400_000), withdrawals: e(50_000), deposits: e(10_000), output: e(1_000_000), expenses: e(900_000) })).toEqual({ balance: e(440_000), output: e(1_000_000), value: e(720_000) })
    expect(closingValue({ assets: e(100_000), output: e(1_000_000), expenses: 0 }).value).toBe(e(300_000)) // output counts up to 5 x balance
    expect(closingValue({ assets: e(100_000), output: e(150_000), expenses: e(200_000) }).value).toBe(e(150_000))
    expect(closingValue({ assets: e(2_999), output: e(80_000), expenses: 0 }).value).toBe(e(80_000))
    expect(closingValue({ assets: e(80_000), output: e(2_999), expenses: 0 }).value).toBe(e(80_000))
    expect(closingValue({ assets: e(-50_000), output: e(100_000), expenses: 0 }).value).toBe(e(75_000))
  })
  test('§ 15, § 16 StBVV: 20 % flat expenses, at most 20 euro, and VAT', () => {
    expect(invoice([e(50)])).toEqual({ fees: e(50), expenses: e(10), net: e(60), vat: e(11.4), gross: e(71.4) })
    expect(invoice([e(300), e(200)]).expenses).toBe(e(20))
    expect(invoice([e(500)], { expenses: e(35), vatPercent: 0 }).gross).toBe(e(535))
  })
  test('§ 18 StBVV: business trip', () => {
    expect(travel({ km: 120, hours: 5 })).toEqual({ car: e(50.4), allowance: e(50) })
    expect(travel({ hours: 9, abroad: true }).allowance).toBe(e(120))
  })
})
