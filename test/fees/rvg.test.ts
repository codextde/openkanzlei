import { describe, expect, test } from 'bun:test'
import { courtFee, gkgFee, rvg, rvgFee } from '../../src/core/fees/rvg.ts'

const e = (euro: number) => Math.round(euro * 100)

describe('RVG and GKG value tables', () => {
  // Anlage 2 RVG and Anlage 2 GKG, BGBl. 2025 I Nr. 109: value up to, fee at 1.0
  const rvgTable: [number, number][] = [
    [500, 51.5], [1000, 93], [1500, 134.5], [2000, 176], [3000, 235.5], [4000, 295], [5000, 354.5], [6000, 414], [7000, 473.5], [8000, 533], [9000, 592.5], [10000, 652],
    [13000, 707], [16000, 762], [19000, 817], [22000, 872], [25000, 927], [30000, 1013], [35000, 1099], [40000, 1185], [45000, 1271], [50000, 1357], [65000, 1456.5],
    [80000, 1556], [95000, 1655.5], [110000, 1755], [125000, 1854.5], [140000, 1954], [155000, 2053.5], [170000, 2153], [185000, 2252.5], [200000, 2352], [230000, 2492],
    [260000, 2632], [290000, 2772], [320000, 2912], [350000, 3052], [380000, 3192], [410000, 3332], [440000, 3472], [470000, 3612], [500000, 3752],
  ]
  const gkgTable: [number, number][] = [
    [500, 40], [1000, 61], [1500, 82], [2000, 103], [3000, 125.5], [4000, 148], [5000, 170.5], [6000, 193], [7000, 215.5], [8000, 238], [9000, 260.5], [10000, 283],
    [13000, 313.5], [16000, 344], [19000, 374.5], [22000, 405], [25000, 435.5], [30000, 476], [35000, 516.5], [40000, 557], [45000, 597.5], [50000, 638], [65000, 778],
    [80000, 918], [95000, 1058], [110000, 1198], [125000, 1338], [140000, 1478], [155000, 1618], [170000, 1758], [185000, 1898], [200000, 2038], [230000, 2248], [260000, 2458],
    [290000, 2668], [320000, 2878], [350000, 3088], [380000, 3298], [410000, 3508], [440000, 3718], [470000, 3928], [500000, 4138],
  ]

  test('§ 13 Abs. 1 RVG: all steps of the official table (KostBRÄG 2025)', () => {
    expect(rvgTable).toHaveLength(42)
    for (const [value, fee] of rvgTable) expect(rvgFee(e(value))).toBe(e(fee))
    for (const [i, [value]] of rvgTable.entries()) if (rvgTable[i + 1]) expect(rvgFee(e(value) + 1)).toBe(e(rvgTable[i + 1]![1]))
  })
  test('§ 34 Abs. 1 GKG: all steps of the official table (KostBRÄG 2025)', () => {
    expect(gkgTable).toHaveLength(42)
    for (const [value, fee] of gkgTable) expect(gkgFee(e(value))).toBe(e(fee))
  })
  test('§ 13 Abs. 1 RVG, § 34 Abs. 1 GKG: 175 and 210 euro per started 50,000 above 500,000', () => {
    expect(rvgFee(e(500_000.01))).toBe(e(3_927))
    expect(rvgFee(e(1_000_000))).toBe(e(3_752 + 10 * 175))
    expect(gkgFee(e(1_000_000))).toBe(e(4_138 + 10 * 210))
  })
})

describe('RVG invoice', () => {
  test('Nr. 2300, 7002, 7008 VV RVG: value 10,000 at 1.3, checked by hand', () => {
    const r = rvg({ value: e(10_000), positions: [{ no: 2300, rate: 1.3 }, { no: 7002 }, { no: 7008 }] })
    expect(r.lines.map((x) => x.amount)).toEqual([e(847.6), e(20), e(164.84)])
    expect(r.total).toBe(e(1_032.44))
    expect(r.warnings).toEqual([])
  })

  test('Vorbemerkung 3 Abs. 4 VV RVG: half of the Geschäftsgebühr is credited, at most 0.75', () => {
    const r = rvg({ value: e(10_000), positions: [{ no: 3104 }, { no: 3100 }, { no: 7002 }], earlier: { rate: 1.3 }, vatPercent: 19 })
    expect(r.lines.map((x) => [x.no, x.amount])).toEqual([[3104, e(782.4)], [3100, e(847.6)], [3100, e(-423.8)], [7002, e(20)], [7008, e(232.98)]])
    expect(r.total).toBe(e(1_459.18))
    const high = rvg({ value: e(10_000), positions: [{ no: 3100 }], earlier: { rate: 2.0 } })
    expect(high.lines[1]).toMatchObject({ rate: -0.75, amount: e(-489) })
  })

  test('Nr. 7002 VV RVG: once for the matter out of court and once for the court', () => {
    const r = rvg({ value: e(10_000), positions: [{ no: 2300 }, { no: 3100 }, { no: 3104 }, { no: 7002 }] })
    expect(r.lines.filter((x) => x.no === 7002).map((x) => x.amount)).toEqual([e(20), e(20)])
    expect(r.fees).toBe(e(847.6 + 847.6 - 423.8 + 782.4))
  })

  test('Vorbemerkung 3 Abs. 4 Satz 4 VV RVG: credit only from the common value', () => {
    const r = rvg({ value: e(10_000), positions: [{ no: 2300 }, { no: 3100, value: e(5_000) }] })
    expect(r.lines[2]).toMatchObject({ value: e(5_000), amount: e(-230.43) }) // 0.65 x 354.50
  })

  test('Nr. 1008 VV RVG: 0.3 per further client, at most 2.0', () => {
    const rate = (clients: number) => rvg({ value: e(10_000), clients, positions: [{ no: 3100 }] }).lines[0]!.rate
    expect([1, 2, 3, 20].map(rate)).toEqual([1.3, 1.6, 1.9, 3.3])
    expect(rvg({ value: e(10_000), clients: 3, positions: [{ no: 3104 }] }).lines[0]!.rate).toBe(1.2)
  })

  test('Nr. 1000, 1003, 3200, 3202 VV RVG: settlement in court and finance court (Vorbemerkung 3.2.1)', () => {
    const r = rvg({ value: e(20_000), positions: [{ no: 3200 }, { no: 3202 }, { no: 1003 }] })
    // 20,000 falls into the step up to 22,000: 872 euro
    expect(r.lines.map((x) => [x.no, x.amount])).toEqual([[1003, e(872)], [3200, e(1_395.2)], [3202, e(1_046.4)]])
    expect(rvg({ value: e(20_000), positions: [{ no: 1000 }] }).lines[0]!.amount).toBe(e(1_308))
  })

  test('§ 13 Abs. 3 RVG: minimum fee of 15 euro', () => {
    expect(rvg({ value: e(100), positions: [{ no: 3309 }] }).lines[0]!.amount).toBe(e(15.45))
    expect(rvg({ value: e(100), positions: [{ no: 2301 }] }).lines[0]!.amount).toBe(e(15.45))
    expect(rvg({ value: e(100), positions: [{ no: 3309, rate: 0.2 }] }).lines[0]!.amount).toBe(e(15))
  })

  test('Nr. 2300 VV RVG: warnings above 1.3 and outside 0.5 to 2.5', () => {
    expect(rvg({ value: e(100), positions: [{ no: 2300, rate: 1.5 }] }).warnings).toHaveLength(1)
    expect(rvg({ value: e(100), positions: [{ no: 2300, rate: 3 }] }).warnings).toHaveLength(2)
    expect(() => rvg({ value: e(100), positions: [{ no: 4100 }] })).toThrow('nicht erfasst')
  })

  test('Nr. 7000 to 7007 VV RVG: documents, car, absence and actual cost', () => {
    const amount = (position: Parameters<typeof rvg>[0]['positions'][number]) => rvg({ value: 0, positions: [position] }).lines[0]!.amount
    expect(amount({ no: 7000, pages: 60 })).toBe(e(26.5)) // 50 x 0.50 + 10 x 0.15
    expect(amount({ no: 7000, colourPages: 60 })).toBe(e(53))
    expect(amount({ no: 7000, files: 10 })).toBe(e(5))
    expect(amount({ no: 7003, km: 100 })).toBe(e(42))
    expect([4, 8, 8.5].map((hours) => amount({ no: 7005, hours }))).toEqual([e(30), e(50), e(80)])
    expect(amount({ no: 7005, hours: 9, abroad: true })).toBe(e(120))
    expect(amount({ no: 7006, amount: e(95) })).toBe(e(95))
  })
})

test('Nr. 1000 Nr. 2 VV, § 31b RVG: an agreement on payment only earns 0.7 on half the claim', () => {
  // Half of 5,000 euro lies in the step up to 3,000: 0.7 x 235.50.
  expect(rvg({ value: e(5_000), positions: [{ no: 1000, plan: true }] }).lines).toMatchObject([{ value: e(2_500), rate: 0.7, amount: e(164.85), law: 'Nr. 1000 Nr. 2 VV RVG, § 31b RVG' }])
  expect(rvg({ value: e(5_000), positions: [{ no: 1000 }] }).fees).toBe(e(531.75))
})

test('§ 15 Abs. 3 RVG: parts of the claim at different rates cost no more than the whole at the highest rate', () => {
  // Lawsuit over 10,000 euro, settled together with another 5,000 that were not in court. Fee on 15,000: 762.00.
  const r = rvg({ value: e(10_000), positions: [{ no: 3100 }, { no: 3101, value: e(5_000) }, { no: 3104, value: e(15_000) }, { no: 1003 }, { no: 1000, value: e(5_000) }] })
  const of = (...no: number[]) => r.lines.filter((l) => no.includes(l.no)).reduce((n, l) => n + l.amount, 0)
  expect(of(3100, 3101)).toBe(e(990.6)) // 1.3 x 762, not 847.60 + 283.60
  expect(of(1000, 1003)).toBe(e(1_143)) // 1.5 x 762, not 652.00 + 531.75
  expect(r.fees).toBe(e(990.6 + 914.4 + 1_143))
  expect(rvg({ value: e(10_000), positions: [{ no: 3100, value: e(500) }, { no: 3101, value: e(500) }] }).lines).toHaveLength(2)
})

describe('court fees', () => {
  test('Nr. 1210, 1211 KV GKG: civil action over 10,000 euro', () => {
    expect(courtFee(e(10_000), 1210).fee).toBe(e(849))
    expect(courtFee(e(10_000), 1211).fee).toBe(e(283))
  })
  test('Nr. 6110 KV, § 52 Abs. 4 Nr. 1 GKG: finance court with a minimum value of 1,500 euro', () => {
    expect(courtFee(e(400), 6110)).toMatchObject({ value: e(1_500), fee: e(328) })
    expect(courtFee(e(400), 6110, { childBenefit: true }).fee).toBe(e(160))
    expect(courtFee(e(20_000), 6120).fee).toBe(5 * gkgFee(e(20_000)))
  })
  test('Nr. 1100 KV GKG: order for payment, at least 38 euro', () => {
    expect(courtFee(e(500), 1100).fee).toBe(e(38))
    expect(courtFee(e(10_000), 1100).fee).toBe(e(141.5))
  })
})
