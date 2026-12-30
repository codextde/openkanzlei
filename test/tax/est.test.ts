import { describe, expect, test } from 'bun:test'
import {
  annuityShare,
  businessSaleAllowance,
  capitalTax,
  churchTax,
  civilPensionAllowance,
  commutingAllowance,
  computeEst,
  disabilityLumpSum,
  energyCredit,
  estParams,
  extraordinaryTax,
  householdCredit,
  lossLimit,
  oldAgeRelief,
  oldAgeReliefStart,
  otherInsuranceDeduction,
  pensionDeduction,
  pensionTaxable,
  progressionTax,
  reasonableBurden,
  retainedProfit,
  shareSaleAllowance,
  soli,
  supportDeduction,
  tariffTax,
  tradeTaxCredit,
  type EstInput,
  type EstResult,
} from '../../src/core/tax/est.ts'

const e = (euro: number) => Math.round(euro * 100)
const line = (result: EstResult, label: string) => result.steps.find((s) => s.label.includes(label))?.amount

describe('tariff, official examples', () => {
  // bmf-steuerrechner.de, read on 2026-12-28: taxable income, splitting, income tax, Soli
  const bmf: [number, number, boolean, number, number][] = [
    [2024, 40_000, false, 7_461, 0],
    [2024, 15_000, false, 548, 0],
    [2024, 100_000, false, 31_363, 1_574.72],
    [2024, 300_000, false, 116_028, 6_381.54],
    [2024, 90_000, true, 18_242, 0],
    [2025, 15_000, false, 485, 0],
    [2025, 40_000, false, 7_320, 0],
    [2025, 100_000, false, 31_088, 1_325.42],
    [2025, 300_000, false, 115_753, 6_366.41],
    [2025, 90_000, true, 17_922, 0],
    [2026, 15_000, false, 435, 0],
    [2026, 17_800, false, 1_035, 0],
    [2026, 40_000, false, 7_209, 0],
    [2026, 69_879, false, 18_213, 0],
    [2026, 100_000, false, 30_864, 1_251.16],
    [2026, 277_826, false, 105_551, 5_805.3],
    [2026, 300_000, false, 115_529, 6_354.09],
    [2026, 90_000, true, 17_670, 0],
    [2026, 160_001, true, 44_928, 503.13],
  ]
  test.each(bmf)('§ 32a EStG, § 4 SolzG %i: %i euro, splitting %p, gives %i euro and Soli %d euro (BMF calculator)', (year, taxable, splitting, tax, surcharge) => {
    expect(tariffTax(e(taxable), year, { splitting })).toBe(e(tax))
    expect(soli(e(tax), 0, year, splitting)).toBe(e(surcharge))
  })

  test('§ 32a Abs. 5 EStG 2025: splitting values of H 32b and H 34.2 EStH 2025', () => {
    const values: [number, number][] = [[50_000, 5_854], [37_000, 2_540], [47_150, 5_102], [52_150, 6_430]]
    for (const [taxable, tax] of values) expect(tariffTax(e(taxable), 2025, { splitting: true })).toBe(e(tax))
  })

  test('§ 32a Abs. 1 EStG 2025: basic tariff values of H 34.2 EStH 2025', () => {
    const values: [number, number][] = [[86_800, 25_544], [92_800, 28_064], [28_000, 3_742]]
    for (const [taxable, tax] of values) expect(tariffTax(e(taxable), 2025)).toBe(e(tax))
  })

  test('§ 32a Abs. 1 EStG: nothing up to the basic allowance, no jump between the zones', () => {
    for (const year of [2024, 2025, 2026, 2027]) {
      const { tariff } = estParams(year)
      expect(tariffTax(tariff.basicAllowance * 100, year)).toBe(0)
      for (const edge of [tariff.zone2.to, tariff.zone3.to, tariff.linear[0]!.to!]) {
        const step = tariffTax((edge + 1) * 100, year) - tariffTax(edge * 100, year)
        expect(step).toBeGreaterThanOrEqual(0)
        expect(step).toBeLessThanOrEqual(100)
      }
    }
  })

  test('§ 32a Abs. 1 EStG: cents below a full euro do not count', () => {
    expect(tariffTax(4_000_099, 2026)).toBe(tariffTax(4_000_000, 2026))
  })

  test('§ 32a EStG 2027: promulgated law keeps the 2026 tariff, the bill BT-Drs. 21/8235 is separate', () => {
    expect(tariffTax(e(40_000), 2027)).toBe(tariffTax(e(40_000), 2026))
    expect(tariffTax(e(40_000), 2027, { law: 'draft' })).toBeLessThan(tariffTax(e(40_000), 2027))
    expect(estParams(2027).employeeLumpSum).toBe(e(1_230))
    expect(estParams(2027, 'draft').employeeLumpSum).toBe(e(1_430))
    expect(() => tariffTax(1, 2019)).toThrow()
  })
})

describe('§ 32b and § 34 EStG, examples of the official handbook EStH 2025', () => {
  const splitting = { splitting: true }

  test('§ 32b EStG, H 32b: unemployment benefit of 10,000 on 40,000 euro', () => {
    expect(progressionTax(e(40_000), e(10_000), 2025, splitting)).toEqual({ tax: e(4_683), rate: 117_080 })
  })
  test('§ 32b EStG, H 32b: repayment of 3,000 on 40,000 euro', () => {
    expect(progressionTax(e(40_000), e(-3_000), 2025, splitting)).toEqual({ tax: e(2_745), rate: 68_648 })
  })
  test('§ 34 Abs. 1 EStG, H 34.2 example 1: one-fifth rule', () => {
    expect(extraordinaryTax({ taxable: e(72_150), fifth: e(25_000) }, 2025, splitting)).toBe(e(11_742))
  })
  test('§ 34 Abs. 1 Satz 3 EStG, H 34.2 example 2: negative remaining income', () => {
    expect(extraordinaryTax({ taxable: e(182_150), fifth: e(225_000) }, 2025, splitting)).toBe(e(12_010))
  })
  test('§ 34 Abs. 1 with § 32b EStG, H 34.2 example 3', () => {
    expect(extraordinaryTax({ taxable: e(96_800), fifth: e(30_000), progression: e(20_000) }, 2025)).toBe(e(31_443))
  })
  test('§ 34 Abs. 1 with § 32b EStG, H 34.2 example 4: negative remaining income', () => {
    expect(extraordinaryTax({ taxable: e(15_000), fifth: e(30_000), progression: e(40_000) }, 2025)).toBe(e(2_000))
  })
  test('§ 34 Abs. 1 and 3 EStG, H 34.2 example 5: both rules together', () => {
    expect(extraordinaryTax({ taxable: e(265_300), fifth: e(100_000), reduced: e(75_000) }, 2025, splitting)).toBe(e(70_172))
  })
  test('§ 34 Abs. 1 EStG: never more than the regular tariff', () => {
    for (let taxable = 20_000; taxable <= 400_000; taxable += 7_777)
      expect(extraordinaryTax({ taxable: e(taxable), fifth: e(50_000) }, 2026)).toBeLessThanOrEqual(tariffTax(e(taxable), 2026))
  })
})

describe('surcharges and capital income', () => {
  test('§ 3, § 4 SolzG 2024: BMF calculator for 100,000 and 300,000 euro', () => {
    expect(soli(e(31_363), 0, 2024, false)).toBe(e(1_574.72))
    expect(soli(e(116_028), 0, 2024, false)).toBe(e(6_381.54))
  })
  test('§ 3 Abs. 3 SolzG: exemption limit and phase-in zone', () => {
    expect(soli(e(19_950), 0, 2025, false)).toBe(0)
    expect(soli(e(20_000), 0, 2025, false)).toBe(e(5.95)) // 11.9 % of 50
    expect(soli(e(40_700), 0, 2026, true)).toBe(0)
  })
  test('§ 3 Abs. 3 SolzG: capital income tax bears the surcharge without exemption', () => {
    expect(soli(0, e(1_000), 2026, false)).toBe(e(55))
  })
  test('§ 32d Abs. 1 EStG: formula with church tax and foreign tax', () => {
    expect(capitalTax(e(4_000), e(100), 8)).toBe(e(882.35)) // (4000 - 400) / 4.08
    expect(capitalTax(e(4_000))).toBe(e(1_000))
    expect(capitalTax(e(100), e(50))).toBe(0)
  })
  test('church tax: 8 % in Bavaria, 9 % and an automatic cap of 3 % in Berlin', () => {
    const tax = tariffTax(e(500_000), 2025)
    expect(tax).toBe(e(205_753))
    expect(churchTax(tax, e(500_000), { state: 'BY', denomination: 'rk' })).toEqual({ tax: e(16_460.24), rate: 8, capped: false })
    expect(churchTax(tax, e(500_000), { state: 'BE', denomination: 'ev' })).toEqual({ tax: e(15_000), rate: 9, capped: true })
  })
  test('church tax: the cap in North Rhine-Westphalia needs a request', () => {
    const member = { state: 'NW', denomination: 'ev' } as const
    expect(churchTax(e(205_753), e(500_000), member).tax).toBe(e(18_517.77))
    expect(churchTax(e(205_753), e(500_000), { ...member, capRequested: true }).tax).toBe(e(17_500))
  })
})

describe('income and deductions', () => {
  test('§ 9 Abs. 1 Satz 3 Nr. 4 EStG: commuting, 0.38 euro from the first kilometre since 2026', () => {
    expect(commutingAllowance({ days: 220, km: 30.9, byCar: true }, 2025)).toBe(e(2_156)) // 220 x (20 x 0.30 + 10 x 0.38)
    expect(commutingAllowance({ days: 220, km: 30, byCar: true }, 2026)).toBe(e(2_508))
    expect(commutingAllowance({ days: 220, km: 100 }, 2026)).toBe(e(4_500))
    expect(commutingAllowance({ days: 220, km: 100, byCar: true }, 2026)).toBe(e(8_360))
  })
  test('§ 24a EStG: relief by the year after the 64th birthday', () => {
    expect(oldAgeReliefStart('1960-05-01')).toBe(2025)
    expect(oldAgeReliefStart('1961-01-01')).toBe(2025) // 64 completed on 31 December 2024 (§ 187 Abs. 2 BGB)
    expect(oldAgeReliefStart('1961-01-02')).toBe(2026)
    expect(oldAgeRelief('1960-05-01', e(3_000), e(1_000), 2026)).toBe(e(528)) // 13.2 % stays fixed
    expect(oldAgeRelief('1960-05-01', e(30_000), 0, 2026)).toBe(e(627))
    expect(oldAgeRelief('1970-05-01', e(30_000), 0, 2026)).toBe(0)
  })
  test('§ 22 Nr. 1 Satz 3 Buchst. a EStG: taxable share by year and fixed tax-free part', () => {
    expect(pensionTaxable({ amount: e(12_000), startYear: 2025 })).toEqual({ taxable: e(10_020), taxFree: e(1_980), perMille: 835 })
    expect(pensionTaxable({ amount: e(12_500), startYear: 2005, taxFree: e(5_000) }).taxable).toBe(e(7_500))
    expect(pensionTaxable({ amount: e(12_000), startYear: 2060 }).taxable).toBe(e(12_000))
    expect(annuityShare(65)).toBe(18)
    expect(annuityShare(0)).toBe(59)
  })
  test('§ 19 Abs. 2 EStG: allowance of a civil service pension from 2025', () => {
    expect(civilPensionAllowance({ amount: e(20_000), startYear: 2025 })).toEqual({ allowance: e(990), supplement: e(297) })
    expect(civilPensionAllowance({ amount: e(20_000), startYear: 2025, months: 6 })).toEqual({ allowance: e(495), supplement: e(149) })
  })
  test('§ 16 Abs. 4 EStG: allowance shrinks above 136,000 euro', () => {
    expect(businessSaleAllowance(e(150_000))).toBe(e(31_000))
    expect(businessSaleAllowance(e(30_000))).toBe(e(30_000))
    expect(businessSaleAllowance(e(181_000))).toBe(0)
  })
  test('§ 17 Abs. 3 EStG: allowance in proportion to the share sold', () => {
    expect(shareSaleAllowance(e(10_000), 2_500)).toBe(e(1_290)) // 2,265 - (10,000 - 9,025)
    expect(shareSaleAllowance(e(20_000), 2_500)).toBe(0)
  })
  test('§ 10 Abs. 3 EStG: maximum for pension contributions', () => {
    expect(pensionDeduction([{ pensionOwn: e(5_580), pensionEmployer: e(5_580) }], 2025)).toEqual({ contributions: e(11_160), maximum: e(29_344), deductible: e(5_580) })
    // civil servant: 18.6 % of 50,000 lowers the maximum
    expect(pensionDeduction([{ basicPension: e(25_000), exemptIncome: e(50_000) }], 2025).deductible).toBe(e(20_044))
    expect(pensionDeduction([{ basicPension: e(40_000) }, {}], 2026).deductible).toBe(e(40_000))
    expect(estParams(2027).pensionContributionMax).toBe(e(32_308))
  })
  test('§ 10 Abs. 4 EStG: basic cover in full, the rest only within the maximum', () => {
    expect(otherInsuranceDeduction([{ health: e(4_800), sickPay: true, longTermCare: e(1_200), other: e(900), reducedMaximum: true }]).deductible).toBe(e(5_808))
    expect(otherInsuranceDeduction([{ health: e(1_000), other: e(5_000) }]).deductible).toBe(e(2_800))
  })
  test('§ 33 Abs. 3 EStG: stepwise burden (BFH VI R 75/14: 51,835 euro)', () => {
    expect(reasonableBurden(e(51_835), true, 1)).toBe(e(1_408.7)) // 306.80 + 1,073.70 + 28.20
    expect(reasonableBurden(e(51_835), true, 3)).toBe(e(525.4))
    expect(reasonableBurden(e(-10), false, 0)).toBe(0)
  })
  test('§ 33a Abs. 1 EStG: support up to the basic allowance, own income above 624 euro counts', () => {
    expect(supportDeduction({ paid: e(12_000), ownIncome: e(5_000) }, 2025)).toBe(e(7_720))
    expect(supportDeduction({ paid: e(12_000), months: 6 }, 2025)).toBe(e(6_048))
    expect(supportDeduction({ paid: e(12_000), quarters: 2 }, 2025)).toBe(e(6_048))
  })
  test('§ 33b Abs. 3 EStG: disability lump sums', () => {
    expect(disabilityLumpSum({ degree: 50 })).toBe(e(1_140))
    expect(disabilityLumpSum({ degree: 100 })).toBe(e(2_840))
    expect(disabilityLumpSum({ degree: 100, helpless: true })).toBe(e(7_400))
    expect(disabilityLumpSum({ degree: 10 })).toBe(0)
  })
  test('§ 10d Abs. 2 EStG: minimum taxation with 70 % above 1 million until 2027', () => {
    const { base, percent } = estParams(2025).lossCarryForward
    expect(lossLimit(e(2_000_000), base, percent)).toBe(e(1_700_000))
    expect(lossLimit(e(500_000), base, percent)).toBe(e(500_000))
    expect(lossLimit(e(-5), base, percent)).toBe(0)
  })
})

describe('tax credits', () => {
  test('§ 34a EStG: 28.25 % on retained profit, 70,196.25 of 100,000 euro taxable later', () => {
    expect(retainedProfit(e(100_000), 2026)).toEqual({ tax: e(28_250), soli: e(1_553.75), laterTaxable: e(70_196.25) })
  })
  test('§ 35 EStG: factor 4, trade tax paid and the share of the tax are three limits', () => {
    expect(tradeTaxCredit([{ income: e(80_000), base: e(1_942), paid: e(8_000) }], e(100_000), e(20_000)).credit).toBe(e(7_768))
    expect(tradeTaxCredit([{ income: e(80_000), base: e(1_942), paid: e(5_000) }], e(100_000), e(20_000)).credit).toBe(e(5_000))
    expect(tradeTaxCredit([{ income: e(80_000), base: e(1_942), paid: e(8_000) }], e(100_000), e(5_000)).credit).toBe(e(4_000))
    expect(tradeTaxCredit([{ income: e(-1), base: 0, paid: 0 }], 0, e(5_000)).credit).toBe(0)
  })
  test('§ 35a EStG: maxima of 510, 4,000 and 1,200 euro', () => {
    expect(householdCredit({ minijob: e(6_000), services: e(30_000), craftsmen: e(10_000) }, 2026)).toEqual({ minijob: e(510), services: e(4_000), craftsmen: e(1_200) })
    expect(householdCredit({ craftsmen: e(1_001) }, 2026).craftsmen).toBe(e(201))
  })
  test('§ 35c EStG: 7, 7, 6 % until 2026, 5 % from 2027 (JStG 2026)', () => {
    const measure = { completed: 2025, cost: e(100_000), consultant: e(1_000) }
    expect(energyCredit(measure, 2025)).toBe(e(7_500))
    expect(energyCredit(measure, 2026)).toBe(e(7_000))
    expect(energyCredit(measure, 2027)).toBe(e(5_000))
    expect(energyCredit({ ...measure, oldRates: true }, 2027)).toBe(e(6_000))
    expect(energyCredit({ completed: 2027, cost: e(500_000) }, 2027)).toBe(e(10_000))
    expect(energyCredit(measure, 2028)).toBe(0)
  })
})

describe('computeEst', () => {
  const employee: EstInput = {
    year: 2025,
    persons: [
      {
        birthDate: '1985-05-01',
        church: { state: 'NW', denomination: 'rk' },
        employment: { wages: e(60_000), commuting: [{ days: 220, km: 30, byCar: true }], expenses: e(500), wageTax: e(10_000) },
        insurance: { pensionOwn: e(5_580), pensionEmployer: e(5_580), health: e(4_800), sickPay: true, longTermCare: e(1_200) },
      },
    ],
  }

  test('§ 2 EStG: employee 2025, checked by hand', () => {
    const r = computeEst(employee)
    expect(r.totalIncome).toBe(e(57_344)) // 60,000 - 2,156 - 500
    expect(r.taxableIncome).toBe(e(45_920)) // - 5,580 - 5,808 - 36
    expect(r.incomeTax).toBe(e(9_273)) // (176.64 z + 2,397) z + 1,015.13 with z = 2.8477
    expect(r.soli).toBe(0)
    expect(r.churchTax).toBe(e(834.57))
    expect(r.balance).toEqual({ incomeTax: e(-727), soli: 0, churchTax: e(834.57), total: e(107.57) })
    expect(r.steps.map((s) => s.step)).toEqual(r.steps.map((_, i) => i + 1))
    expect(r.steps.every((s) => s.label && s.law && Number.isInteger(s.amount))).toBe(true)
  })

  test('§ 26b, § 31, § 35 EStG: couple with trade income, wages, capital income and two children 2026, checked by hand', () => {
    const r = computeEst({
      year: 2026,
      persons: [
        {
          church: { state: 'BY', denomination: 'ev' },
          business: [{ profit: e(120_000), tradeTaxBase: e(3_342), tradeTaxPaid: e(13_368) }],
          insurance: { basicPension: e(10_000), health: e(6_000), longTermCare: e(1_000) },
        },
        { employment: { wages: e(30_000) }, capital: { other: e(12_000) } },
      ],
      children: [{ birthDate: '2015-01-01', childcare: e(6_000) }, { birthDate: '2018-01-01' }],
      credits: { craftsmen: e(3_000) },
    })
    expect(r.sumOfIncome).toBe(e(148_770))
    expect(r.income).toBe(e(126_970)) // - 10,000 - 7,000 - 4,800
    expect(r.taxableIncome).toBe(e(107_458)) // - 2 x 9,756
    expect(r.childAllowanceFor).toEqual([0, 1])
    expect(r.childBenefitAdded).toBe(e(6_216)) // 24 x 259
    expect(r.credits).toEqual({ foreign: 0, tradeTax: e(13_368), party: 0, household: e(600), energy: 0 })
    expect(r.capitalTax).toBe(e(2_500)) // 25 % of 12,000 - 2,000
    expect(r.incomeTax).toBe(r.tariffTax - e(13_968) + e(2_500) + e(6_216))
    expect(r.soli).toBe(e(137.5))
    expect(r.capitalMode).toBe('flat')
  })

  test('§ 31 EStG: child benefit is better at a low income', () => {
    const r = computeEst({ year: 2026, persons: [{ selfEmployed: [e(30_000)] }, {}], children: [{}] })
    expect(r.childAllowanceFor).toEqual([])
    expect(r.taxableIncome).toBe(r.income)
    expect(r.childBenefitAdded).toBe(0)
  })

  test('§ 3 Abs. 2 SolzG, § 51a Abs. 2 EStG: surcharges use child allowances even when child benefit is better', () => {
    const base: EstInput = { year: 2026, persons: [{ church: { state: 'BY', denomination: 'rk' }, selfEmployed: [e(60_000)] }, { church: { state: 'BY', denomination: 'rk' } }] }
    const without = computeEst(base)
    const withChild = computeEst({ ...base, children: [{}] })
    expect(withChild.incomeTax).toBe(without.incomeTax)
    expect(withChild.churchTax).toBeLessThan(without.churchTax)
  })

  test('§ 32d Abs. 6 EStG: the regular tariff wins for a small income', () => {
    const r = computeEst({ year: 2026, persons: [{ capital: { other: e(10_000), withheldTax: e(2_250), withheldSoli: e(123.75) } }] })
    expect(r.capitalMode).toBe('tariff')
    expect(r.incomeTax).toBe(0)
    expect(r.balance.total).toBe(e(-2_373.75))
    expect(line(r, 'Günstigerprüfung')).toBe(e(2_373.75))
  })

  test('§ 32d Abs. 6 Satz 2 EStG: with the tariff the foreign tax is credited against the extra tax on the capital income', () => {
    const rent = (euro: number) => [{ income: e(euro), expenses: 0 }]
    // 18,000 less 36: tariff 1,140; without the capital income nothing. The flat tax would be (8,000 - 4 x 1,350) / 4 = 650 with 35.75 surcharge.
    const small = computeEst({ year: 2025, persons: [{ rental: rent(10_000), capital: { other: e(9_000), foreignTax: e(1_350) } }] })
    expect([small.capitalMode, small.tariffTax, small.credits.foreign, small.incomeTax, small.soli]).toEqual(['tariff', e(1_140), e(1_140), 0, 0])
    // Above the basic allowance only the extra tax counts, not the tax on the rent.
    const other = (capital: object) => computeEst({ year: 2025, capitalMode: 'tariff', persons: [{ rental: rent(20_000), capital }] })
    const [without, extra] = [other({}), other({ other: e(2_000), foreignTax: e(400) })]
    expect(extra.credits.foreign).toBe(extra.tariffTax - without.tariffTax)
    expect(extra.incomeTax).toBe(without.tariffTax)
    expect(other({ other: e(2_000), foreignTax: e(100) }).credits.foreign).toBe(e(100))
    // No capital income left after the allowance: nothing to credit against.
    expect(other({ other: e(900), foreignTax: e(100) }).credits.foreign).toBe(0)
  })

  test('§ 32d Abs. 6 Satz 2, § 51a Abs. 2 EStG: church tax follows the credited tax', () => {
    const person = (foreignTax: number) => ({ church: { state: 'BY' as const, denomination: 'rk' as const }, rental: [{ income: e(20_000), expenses: 0 }], capital: { other: e(5_000), foreignTax: e(foreignTax) } })
    const [plain, credited] = [0, 300].map((tax) => computeEst({ year: 2025, capitalMode: 'tariff', persons: [person(tax)] })) as [ReturnType<typeof computeEst>, ReturnType<typeof computeEst>]
    expect(plain.churchTax - credited.churchTax).toBe(e(24)) // 8 % of 300
  })

  test('§ 20 Abs. 6 Satz 4 EStG: share losses stay with shares, also between spouses', () => {
    const single = computeEst({ year: 2026, capitalMode: 'flat', persons: [{ capital: { other: e(5_000), shares: e(-3_000) } }] })
    expect(single.capitalTax).toBe(e(1_000))
    expect(single.warnings.join()).toContain('§ 20 Abs. 6 Satz 4')
    const joint = computeEst({ year: 2026, capitalMode: 'flat', persons: [{ capital: { shares: e(-3_000) } }, { capital: { shares: e(9_000) } }] })
    expect(joint.capitalTax).toBe(e(1_000)) // 25 % of 9,000 - 3,000 - 2,000
  })

  test('§ 2 Abs. 1 EStG: all seven types of income in one assessment', () => {
    const r = computeEst({
      year: 2026,
      persons: [
        {
          birthDate: '1970-03-01',
          farming: e(5_000),
          business: [{ profit: e(10_000) }],
          selfEmployed: [e(20_000)],
          employment: { wages: e(11_230) },
          capital: { other: e(3_000) },
          rental: [{ income: e(12_000), expenses: e(15_000) }],
          pensions: [{ amount: e(6_000), startYear: 2026 }],
          privateSales: e(1_000),
          otherServices: e(255),
        },
      ],
      capitalMode: 'flat',
    })
    const pension = 6_000 * 0.84 // share 84 % for 2026
    expect(r.sumOfIncome).toBe(e(5_000 + 10_000 + 20_000 + 10_000 - 3_000 + pension - 102 + 1_000))
    expect(r.capitalTax).toBe(e(500))
    for (const law of ['§ 13', '§ 15', '§ 18', '§ 19', '§ 20', '§ 21', '§ 22']) expect(r.steps.some((s) => s.law.includes(law))).toBe(true)
  })

  test('§ 23 Abs. 3 Satz 5 EStG: private sales below 1,000 euro are free, from 1,000 euro fully taxable', () => {
    const sum = (gain: number) => computeEst({ year: 2026, persons: [{ privateSales: e(gain) }] }).sumOfIncome
    expect(sum(999.99)).toBe(0)
    expect(sum(1_000)).toBe(e(1_000))
  })

  test('§ 32b Abs. 2 Nr. 1 EStG: the unused employee lump sum reduces the benefits', () => {
    const r = computeEst({ year: 2026, persons: [{ selfEmployed: [e(40_036)], benefits: e(11_230) }] })
    expect(line(r, 'Progressionsvorbehalt')).toBe(e(10_000))
    expect(r.tariffTax).toBe(progressionTax(e(40_000), e(10_000), 2026).tax)
  })

  test('§ 34 Abs. 2 Nr. 2 EStG: severance pay next to wages', () => {
    const r = computeEst({ year: 2026, persons: [{ employment: { wages: e(41_266), extraordinary: e(50_000) } }] })
    expect(r.taxableIncome).toBe(e(90_000))
    expect(r.tariffTax).toBe(5 * (tariffTax(e(50_000), 2026) - tariffTax(e(40_000), 2026)) + tariffTax(e(40_000), 2026))
  })

  test('§ 9a, § 9 EStG: union dues count on top of the lump sum since 2026', () => {
    const wages = (year: 2025 | 2026) => computeEst({ year, persons: [{ employment: { wages: e(30_000), unionDues: e(300) } }] }).sumOfIncome
    expect(wages(2025)).toBe(e(28_770))
    expect(wages(2026)).toBe(e(28_470))
  })

  test('§ 24b EStG: relief of 4,260 plus 240 euro for a single parent', () => {
    const r = computeEst({ year: 2026, persons: [{ selfEmployed: [e(50_000)] }], children: [{ singleParentMonths: 12 }, { singleParentMonths: 6 }] })
    expect(line(r, 'Alleinerziehende')).toBe(e(-4_380))
  })

  test('§ 10 Abs. 1 Nr. 5 EStG: child care, two thirds up to 4,000 in 2024, 80 % up to 4,800 since 2025', () => {
    const care = (year: 2024 | 2025) => line(computeEst({ year, persons: [{ selfEmployed: [e(50_000)] }], children: [{ childcare: e(9_000) }] }), 'Kinderbetreuung')
    expect(care(2024)).toBe(e(-4_000))
    expect(care(2025)).toBe(e(-4_800))
  })

  test('§ 10b Abs. 1, 2, § 34g EStG: donation limit and party donations 2026', () => {
    const r = computeEst({ year: 2026, persons: [{ selfEmployed: [e(50_000)] }], deductions: { donations: e(15_000), partyDonations: e(4_000) } })
    expect(line(r, 'Zuwendungen')).toBe(e(-10_000))
    expect(r.credits.party).toBe(e(1_650))
    expect(r.taxableIncome).toBe(e(39_300)) // 50,000 - 10,000 - (4,000 - 3,300)
    expect(r.warnings).toHaveLength(1)
  })

  test('§ 13 Abs. 3 EStG: farming allowance up to a sum of 30,700 euro', () => {
    const income = (farming: number) => computeEst({ year: 2026, persons: [{ farming: e(farming) }] }).totalIncome
    expect(income(20_000)).toBe(e(19_100))
    expect(income(30_701)).toBe(e(30_701))
  })

  test('§ 10d EStG: loss carried forward reduces the income', () => {
    const r = computeEst({ year: 2026, persons: [{ selfEmployed: [e(2_000_000)] }], losses: { carryForward: e(5_000_000) } })
    expect(line(r, 'Verlustvortrag')).toBe(e(-1_700_000))
  })

  test('§ 34a EStG in the assessment: retained profit leaves the progressive tariff', () => {
    const r = computeEst({ year: 2026, persons: [{ business: [{ profit: e(400_036), retained: e(100_000) }] }] })
    expect(r.tariffTax).toBe(tariffTax(e(300_000), 2026) + e(28_250))
  })
})
