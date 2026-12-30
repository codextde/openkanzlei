import { describe, expect, test } from 'bun:test'
import { computeKst, corporateTaxRate } from '../../src/core/tax/kst.ts'

const e = (euro: number) => Math.round(euro * 100)

describe('corporation tax', () => {
  test('§ 23 Abs. 1 KStG: 15 % until 2027, then one point less per year down to 10 % from 2032', () => {
    expect([2024, 2027, 2028, 2029, 2030, 2031, 2032, 2040].map(corporateTaxRate)).toEqual([15, 15, 14, 13, 12, 11, 10, 10])
  })

  test('§ 8, § 8b, § 9, § 10 KStG: from the annual result to the provision, checked by hand', () => {
    const r = computeKst({
      year: 2026,
      profit: e(100_000),
      expensed: { corporateTax: e(15_000), soli: e(825), tradeTax: e(14_000) },
      nonDeductible: { entertainment: e(10_000), gifts: e(500), supervisoryBoard: e(4_000) },
      participations: [{ kind: 'dividend', amount: e(20_000), share: 10_000, name: 'Tochter GmbH' }],
      donations: e(5_000),
      prepaid: { corporateTax: e(15_000), soli: e(825) },
    })
    // 100,000 + 29,825 + 3,000 + 500 + 2,000 - 20,000 + 1,000 + 5,000
    expect(r.incomeBeforeDonations).toBe(e(121_325))
    expect(r.taxableIncome).toBe(e(116_325))
    expect(r.corporateTax).toBe(e(17_448)) // 17,448.75, rounded in favour of the taxpayer (§ 31 Abs. 1 Satz 2 KStG)
    expect(r.soli).toBe(e(959.64))
    expect(r.provision).toEqual({ corporateTax: e(2_448), soli: e(134.64) })
    expect(r.steps.map((s) => s.step)).toEqual(r.steps.map((_, i) => i + 1))
  })

  test('§ 8b Abs. 2, 3 KStG: 95 % of a gain on shares is free, losses do not count', () => {
    const base = { year: 2026, profit: e(100_000) }
    expect(computeKst({ ...base, participations: [{ kind: 'saleGain', amount: e(100_000) }] }).taxableIncome).toBe(e(5_000))
    expect(computeKst({ ...base, participations: [{ kind: 'loss', amount: e(30_000) }] }).taxableIncome).toBe(e(130_000))
  })

  test('§ 8b Abs. 4 KStG: dividends below 10 % are taxed', () => {
    const base = { year: 2026, profit: e(10_000) }
    expect(computeKst({ ...base, participations: [{ kind: 'dividend', amount: e(10_000), share: 999 }] }).taxableIncome).toBe(e(10_000))
    expect(computeKst({ ...base, participations: [{ kind: 'dividend', amount: e(10_000), share: 1_000 }] }).taxableIncome).toBe(e(500))
    expect(computeKst({ ...base, participations: [{ kind: 'dividend', amount: e(10_000) }] }).warnings).toHaveLength(1)
  })

  test('§ 10d Abs. 2 EStG, § 8 Abs. 1 KStG: minimum taxation with 70 % until 2027 and 60 % from 2028', () => {
    const r = (year: number) => computeKst({ year, profit: e(3_000_000), lossForward: e(5_000_000) })
    expect(r(2023).taxableIncome).toBe(e(800_000))
    expect(r(2026).taxableIncome).toBe(e(600_000)) // 3,000,000 - 1,000,000 - 70 % of 2,000,000
    expect(r(2026).lossForward).toBe(e(2_600_000))
    expect(r(2028).taxableIncome).toBe(e(800_000))
  })

  test('§ 10d EStG: a loss of the year adds to the loss brought forward', () => {
    const r = computeKst({ year: 2026, profit: e(-40_000), lossForward: e(10_000) })
    expect(r.lossForward).toBe(e(50_000))
    expect(r.corporateTax).toBe(0)
  })

  test('§ 8c Abs. 1 KStG: loss brought forward is gone after a harmful acquisition', () => {
    const r = computeKst({ year: 2026, profit: e(50_000), lossForward: e(100_000), shareChange: { part: 0, rescue: 'none' } })
    expect(r.taxableIncome).toBe(e(50_000))
    expect(r.lossForward).toBe(0)
    expect(r.warnings.join()).toContain('§ 8d KStG')
    expect(r.lossForfeited).toBe(e(100_000))
  })

  test('§ 9 Abs. 1 Nr. 2 KStG: 20 % of the income or 4 per mille of turnover and wages, the rest moves on', () => {
    const r = computeKst({ year: 2026, profit: e(70_000), donations: e(30_000) })
    expect(r.taxableIncome).toBe(e(80_000)) // 100,000 - 20,000
    expect(r.donationsForward).toBe(e(10_000))
    expect(computeKst({ year: 2026, profit: e(70_000), donations: e(30_000), turnoverAndWages: e(10_000_000) }).taxableIncome).toBe(e(70_000))
  })

  test('§ 5 Abs. 1 Nr. 9 KStG, § 64 AO: of an exempt body only the taxable businesses count, and only above the limit', () => {
    const club = (income: number, profit: number, more: object = {}) => computeKst({ year: 2025, profit: e(30_000), exempt: { law: '§ 5 Abs. 1 Nr. 9 KStG', income: e(income), profit: e(profit), limit: e(45_000) }, association: true, ...more })
    expect(club(45_000, 9_000)).toMatchObject({ taxableIncome: 0, corporateTax: 0, soli: 0 })
    // 9.000 - 5.000 = 4.000, of which 15 % = 600 and 33 of surcharge.
    expect(club(45_001, 9_000)).toMatchObject({ incomeBeforeDonations: e(9_000), taxableIncome: e(4_000), corporateTax: e(600), soli: e(33) })
    // Trade tax booked in the business is added back only when it is taxed.
    expect(club(60_000, 9_000, { expensed: { tradeTax: e(500) } }).taxableIncome).toBe(e(4_500))
    expect(club(40_000, 9_000, { expensed: { tradeTax: e(500) }, withheld: { capitalTax: e(100) } })).toMatchObject({ taxableIncome: 0, provision: { corporateTax: 0, soli: 0 } })
    // Under the limit neither a loss arises nor is one used up.
    expect(club(40_000, -9_000, { lossForward: e(2_000) }).lossForward).toBe(e(2_000))
    expect(club(40_000, 9_000, { lossForward: e(2_000) }).lossForward).toBe(e(2_000))
    expect(club(50_000, -9_000, { lossForward: e(2_000) }).lossForward).toBe(e(11_000))
    expect(club(40_000, 9_000).steps.map((s) => [s.law, s.amount])).toContainEqual(['§ 64 Abs. 3 AO', -e(9_000)])
    // Without a limit, such as a professional association (Nr. 5).
    expect(computeKst({ year: 2025, profit: e(30_000), exempt: { law: '§ 5 Abs. 1 KStG', income: e(100), profit: e(9_000), limit: null }, association: true }).taxableIncome).toBe(e(4_000))
  })
  test('§ 8 Abs. 5, § 10 Nr. 1 KStG: dues and the purposes of the statutes are no income of a taxed association', () => {
    expect(computeKst({ year: 2026, profit: e(12_000), ideal: e(2_000), association: true }).taxableIncome).toBe(e(5_000))
    expect(computeKst({ year: 2026, profit: e(12_000), ideal: -e(20_000), association: true }).taxableIncome).toBe(e(27_000))
  })
  test('§ 25 KStG: 15,000 euro for farming cooperatives and associations, instead of § 24', () => {
    expect(computeKst({ year: 2026, profit: e(18_000), farming: true, association: true }).taxableIncome).toBe(e(3_000))
    expect(computeKst({ year: 2026, profit: e(9_000), farming: true }).taxableIncome).toBe(0)
  })
  test('§ 22 KStG: refunds of a cooperative up to what the business with members has earned', () => {
    // Before refunds 100.000, side business 20.000, members 60 %: up to 48.000 of 55.000 count.
    const r = computeKst({ year: 2026, profit: e(45_000), refunds: { paid: e(55_000), share: 60, side: e(20_000) } })
    expect(r.taxableIncome).toBe(e(52_000))
    expect(computeKst({ year: 2026, profit: e(60_000), refunds: { paid: e(40_000), share: 60, side: e(20_000) } }).taxableIncome).toBe(e(60_000))
    expect(computeKst({ year: 2026, profit: -e(45_000), refunds: { paid: e(40_000), share: 60, side: 0 } }).totalIncome).toBe(-e(5_000))
  })
  test('§ 24 KStG: 5,000 euro for an association', () => {
    expect(computeKst({ year: 2026, profit: e(12_000), association: true }).taxableIncome).toBe(e(7_000))
    expect(computeKst({ year: 2026, profit: e(3_000), association: true }).taxableIncome).toBe(0)
  })

  test('§ 36 Abs. 2 EStG, § 31 KStG: withheld capital tax leads to a refund claim', () => {
    const r = computeKst({ year: 2026, profit: 0, withheld: { capitalTax: e(250), soli: e(13.75) } })
    expect(r.provision).toEqual({ corporateTax: e(-250), soli: e(-13.75) })
    expect(r.steps.at(-1)!.label).toBe('Erstattungsanspruch')
  })
})

describe('Organschaft, §§ 14 bis 17 KStG', () => {
  const none = { transferred: 0, absorbed: 0, compensation: 0, paidByParent: false }
  test('§ 14 Abs. 1 Satz 1, R 14.6 Abs. 1 KStR: the transferred profit does not lower the income of the subsidiary, the parent taxes it', () => {
    const daughter = computeKst({ year: 2026, profit: 0, controlled: { ...none, transferred: e(80_000) }, nonDeductible: { gifts: e(2_000) } })
    expect(daughter).toMatchObject({ attributed: e(82_000), taxableIncome: 0, corporateTax: 0 })
    // 80,000 of the transfer stand in the parent's result
    const parent = computeKst({ year: 2026, profit: e(120_000), received: e(80_000), members: [{ name: 'Tochter', income: daughter.attributed! }] })
    expect(parent).toMatchObject({ incomeBeforeDonations: e(40_000), taxableIncome: e(122_000), corporateTax: e(18_300) })
  })
  test('a loss covered by the parent', () => {
    expect(computeKst({ year: 2026, profit: 0, controlled: { ...none, absorbed: e(30_000) } })).toMatchObject({ attributed: e(-30_000), taxableIncome: 0, lossForward: 0 })
    expect(computeKst({ year: 2026, profit: e(20_000), received: e(-30_000), members: [{ name: 'Tochter', income: e(-30_000) }] }).taxableIncome).toBe(e(20_000))
  })
  test('§ 16 Satz 1, § 4 Abs. 5 Satz 1 Nr. 9 EStG: the subsidiary taxes 20/17 of the compensation payments itself, R 16 Abs. 2 also with a loss', () => {
    // 100,000 before tax; 17,000 to the other shareholders with 3,000 corporation tax, 80,000 to the parent
    const own = { ...none, transferred: e(80_000), compensation: e(17_000) }
    expect(computeKst({ year: 2026, profit: 0, controlled: own, expensed: { corporateTax: e(3_000) } })).toMatchObject({ taxableIncome: e(20_000), corporateTax: e(3_000), attributed: e(80_000) })
    expect(computeKst({ year: 2026, profit: 0, controlled: { ...none, absorbed: e(60_000), compensation: e(17_000) } })).toMatchObject({ taxableIncome: e(20_000), attributed: e(-63_000) })
  })
  test('§ 16 Satz 2, R 7.1 Abs. 1 Nr. 35, 36 KStR: paid by the parent, still taxed by the subsidiary', () => {
    const daughter = computeKst({ year: 2026, profit: 0, controlled: { ...none, transferred: e(100_000), compensation: e(17_000), paidByParent: true } })
    expect(daughter).toMatchObject({ taxableIncome: e(20_000), attributed: e(100_000) })
    // Result 83,000 = 100,000 received less 17,000 paid; both together tax 100,000
    expect(computeKst({ year: 2026, profit: e(83_000), received: e(100_000), members: [{ name: 'Tochter', income: e(100_000), compensation: e(17_000) }] }).taxableIncome).toBe(e(80_000))
  })
  test('§ 15 Satz 1 Nr. 2: § 8b counts at the parent, not at the subsidiary', () => {
    const participations = [{ kind: 'dividend' as const, amount: e(50_000), share: 2_500, name: 'Enkel' }]
    const daughter = computeKst({ year: 2026, profit: 0, controlled: { ...none, transferred: e(50_000) }, participations })
    expect(daughter.attributed).toBe(e(50_000))
    expect(computeKst({ year: 2026, profit: e(50_000), received: e(50_000), members: [{ name: 'Tochter', income: e(50_000), participations }] }).taxableIncome).toBe(e(2_500))
  })
  test('§ 15 Satz 1 Nr. 1: losses from before the agreement rest', () => {
    const daughter = computeKst({ year: 2026, profit: 0, controlled: { ...none, transferred: e(50_000), compensation: e(17_000) }, lossForward: e(90_000) })
    expect(daughter).toMatchObject({ taxableIncome: e(20_000), lossForward: e(90_000) })
    expect(daughter.warnings.join()).toContain('§ 15 Satz 1 Nr. 1 KStG')
  })
  test('§ 9 KStG, R 7.1 Abs. 1 Nr. 32, 35 KStR: the limit for donations goes by the own income', () => {
    expect(computeKst({ year: 2026, profit: e(90_000), donations: e(10_000), members: [{ name: 'Tochter', income: e(500_000) }] }).taxableIncome).toBe(e(590_000))
    expect(computeKst({ year: 2026, profit: e(10_000), donations: e(10_000), members: [{ name: 'Tochter', income: e(500_000) }] }).donationsForward).toBe(e(6_000))
  })
})
