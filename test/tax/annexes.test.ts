import { describe, expect, test } from 'bun:test'
import { computeEst, type EstInput, type EstResult, tariffTax } from '../../src/core/tax/est.ts'
import { borderWages, exemptWages, foreignTaxCredit, francRate, fromFrancs, progressionWages } from '../../src/core/tax/est/abroad.ts'
import { advanceAmount, afterExemption, fundIncome, fundSale } from '../../src/core/tax/est/funds.ts'
import { belowUsualDays, lettingShare, monumentDeduction } from '../../src/core/tax/est/home.ts'
import { limitedAddition, requestAllowed } from '../../src/core/tax/est/limited.ts'
import { farDistance, mobilityPremium } from '../../src/core/tax/est/mobility.ts'
import { abridgedShare, accountRelease, lumpPayment, moveOut, takenOverPension, yearlyReduction } from '../../src/core/tax/est/pensions.ts'
import { flatTimberCosts, simpleCut, splitTimber, timberTax } from '../../src/core/tax/est/timber.ts'
import { farmProfitOf, flatFarmObstacles, flatFarmProfit } from '../../src/core/tax/farming.ts'

const e = (euro: number) => Math.round(euro * 100)
const step = (result: EstResult, law: string) => result.steps.find((s) => s.law.startsWith(law))?.amount
const single = (person: EstInput['persons'][0], more: Partial<EstInput> = {}): EstResult => computeEst({ year: 2025, persons: [person], ...more })

describe('N-AUS: wages from abroad', () => {
  test('split by days worked, direct parts first (BMF 12.12.2023, form lines 38 to 47)', () => {
    // 60,000 - 2,000 - 3,000 = 55,000; 55 of 220 days = 13,750; plus 3,000 direct
    expect(exemptWages({ total: e(60_000), domestic: e(2_000), days: 220, states: [{ direct: e(3_000), days: 55 }] })).toEqual({ shared: e(55_000), exempt: [e(16_750)], taxable: e(43_250) })
  })
  test('several states, half days, no days', () => {
    expect(exemptWages({ total: e(44_000), domestic: 0, days: 220, states: [{ direct: 0, days: 10.5 }, { direct: 0, days: 20 }] }).exempt).toEqual([e(2_100), e(4_000)])
    expect(exemptWages({ total: e(44_000), domestic: 0, days: 0, states: [{ direct: e(500), days: 0 }] })).toMatchObject({ exempt: [e(500)], taxable: e(43_500) })
    expect(exemptWages({ total: e(44_000), domestic: 0, days: 200, states: [{ direct: 0, days: 220 }] }).taxable).toBe(0)
  })
  test('§ 32b Abs. 2 Satz 1 Nr. 2 EStG: costs and lump sum, example of H 32b EStH', () => {
    // 20,000 at home with costs of 500, 10,000 abroad with costs of 400: nothing beyond the lump sum of 1,230
    expect(progressionWages({ amount: e(10_000), costs: e(400) }, { costs: e(500), usedLumpSum: e(1_230) }, e(1_230)).income).toBe(e(10_000))
    // 1,000 + 1,000 are 770 more than the lump sum
    expect(progressionWages({ amount: e(10_000), costs: e(1_000) }, { costs: e(1_000), usedLumpSum: e(1_230) }, e(1_230)).income).toBe(e(9_230))
    expect(progressionWages({ amount: e(10_000), costs: e(1_000) }, { costs: e(3_000), usedLumpSum: e(1_230) }, e(1_230)).income).toBe(e(9_000))
    // Nothing earned at home: the lump sum is free for the wages abroad
    expect(progressionWages({ amount: e(10_000) }, { costs: 0, usedLumpSum: 0 }, e(1_230))).toEqual({ income: e(8_770), lumpSum: e(1_230) })
    expect(progressionWages({ amount: e(10_000), extraordinary: e(5_000) }, { costs: 0, usedLumpSum: e(1_230) }, e(1_230)).income).toBe(e(11_000))
  })
  test('§ 32b EStG: exempt wages raise the rate on the rest', () => {
    // 43,250 - 1,230 - 36 = 41,984; tax on 58,734 is 13,924 = 23.7068 %; 41,984 x 23.7068 % = 9,953
    const result = single({ employment: { wages: e(43_250), exempt: { amount: e(16_750) } } })
    expect(result.taxableIncome).toBe(e(41_984))
    expect(tariffTax(e(58_734), 2025)).toBe(e(13_924))
    expect(result.incomeTax).toBe(e(9_953))
  })
  test('§ 32b Abs. 2 Nr. 1 EStG: the lump sum is used only once for wages abroad and benefits', () => {
    const result = single({ employment: { exempt: { amount: e(10_000) } }, benefits: e(3_000) })
    expect(step(result, '§ 32b EStG')).toBe(e(8_770 + 3_000))
  })
})

describe('AUS: foreign tax', () => {
  test('§ 34c Abs. 1 Satz 2 EStG: example of H 34c (3) EStH 2025', () => {
    // Couple, 101,900 + 5,300 - 6,140 = 101,060; tax 21,758; 21.5297 % of 6,500 = 1,399.43, rounded up to 1,400; paid abroad 2,500
    const result = computeEst({ year: 2025, persons: [{ business: [{ profit: e(101_900) }] }, { rental: [{ income: e(5_300), expenses: 0 }] }], deductions: { other: e(6_140) }, credits: { foreign: [{ state: 'X', income: e(6_500), tax: e(2_500) }] } })
    expect(result.taxableIncome).toBe(e(101_060))
    expect(result.tariffTax).toBe(e(21_758))
    expect(result.credits.foreign).toBe(e(1_400))
    expect(result.incomeTax).toBe(e(20_358))
  })
  test('§ 68a EStDV: every state has its own maximum', () => {
    const [a, b, ...rest] = foreignTaxCredit([{ state: 'Italien', income: e(1_000), tax: e(300) }, { state: 'Spanien', income: e(1_000), tax: e(50) }, { state: 'italien ', income: e(1_000), tax: 0 }], e(20_000), e(100_000))
    expect([a!.credit, b!.credit, rest.length]).toEqual([e(300), e(50), 0])
    expect(foreignTaxCredit([{ state: 'Italien', income: e(1_000), tax: e(300) }], e(20_000), e(100_000))[0]!.credit).toBe(e(200))
    expect(foreignTaxCredit([{ state: 'Italien', income: -e(1_000), tax: e(300) }], e(20_000), e(100_000))[0]!.credit).toBe(0)
  })
  test('§ 34c Abs. 2 EStG: deduction instead of credit', () => {
    expect(single({ rental: [{ income: e(30_000), expenses: 0 }], foreignTaxDeducted: e(1_000) }).totalIncome).toBe(e(29_000))
  })
})

describe('N-Gre: cross-border commuters', () => {
  test('Art. 15a DBA Schweiz: at most 4.5 % of the gross wages count like wage tax', () => {
    expect(borderWages({ country: 'CH', gross: e(100_000), taxFree: e(2_400), additions: e(900), withheld: e(4_600) })).toEqual({ wages: e(98_500), credit: e(4_500) })
    expect(borderWages({ country: 'CH', gross: e(100_000), taxFree: 0, additions: 0, withheld: e(4_400) }).credit).toBe(e(4_400))
    expect(borderWages({ country: 'AT', gross: e(100_000), taxFree: 0, additions: 0, withheld: e(4_400) }).credit).toBe(0)
  })
  test('francs at the yearly average of 2025: 100 CHF = 106.50 euro', () => {
    expect(fromFrancs(e(100_000), francRate(2025)!)).toBe(e(106_500))
    expect(francRate(2026)).toBeUndefined()
  })
  test('wages are taxed here and the Swiss tax reduces the payment', () => {
    // 80,000 - 1,230 - 36 = 78,734
    const result = single({ employment: { border: [{ country: 'CH', gross: e(80_000), taxFree: 0, additions: 0, withheld: e(3_600) }] } })
    expect(result.taxableIncome).toBe(e(78_734))
    expect(result.balance.incomeTax).toBe(tariffTax(e(78_734), 2025) - e(3_600))
  })
})

describe('KAP-INV: funds without German withholding', () => {
  test('§ 18 InvStG: 70 % of the base rate, 2025 2.53 % (form: 1.771 %)', () => {
    expect(advanceAmount({ first: e(100_000), last: e(110_000), distributions: 0 }, 2025)).toBe(e(1_771))
    expect(advanceAmount({ first: e(100_000), last: e(110_000), distributions: 0 }, 2024)).toBe(e(1_603))
    expect(advanceAmount({ first: e(100_000), last: e(110_000), distributions: 0 }, 2026)).toBe(e(2_240))
    expect(advanceAmount({ first: e(100_000), last: e(110_000), distributions: e(500) }, 2025)).toBe(e(1_271))
    expect(advanceAmount({ first: e(100_000), last: e(110_000), distributions: e(1_771) }, 2025)).toBe(0)
  })
  test('§ 18 Abs. 1 Satz 3 InvStG: never more than the value has grown', () => {
    expect(advanceAmount({ first: e(100_000), last: e(101_000), distributions: 0 }, 2025)).toBe(e(1_000))
    // Growth of 1,000 with the 400 paid out, less these 400
    expect(advanceAmount({ first: e(100_000), last: e(100_600), distributions: e(400) }, 2025)).toBe(e(600))
    expect(advanceAmount({ first: e(100_000), last: e(90_000), distributions: 0 }, 2025)).toBe(0)
  })
  test('§ 18 Abs. 2 InvStG: one twelfth less for every full month before the purchase', () => {
    expect(advanceAmount({ first: e(100_000), last: e(110_000), distributions: 0, bought: 4 }, 2025)).toBe(e(1_328.25))
    expect(advanceAmount({ first: e(100_000), last: e(110_000), distributions: 0, bought: 1 }, 2025)).toBe(e(1_771))
  })
  test('§ 20 InvStG: partial exemption by kind of fund', () => {
    expect((['equity', 'mixed', 'property', 'foreignProperty', 'other'] as const).map((kind) => afterExemption(e(1_000), kind))).toEqual([700, 850, 400, 200, 1_000].map(e))
    expect(afterExemption(-e(1_000), 'equity')).toBe(-e(700))
  })
  test('§ 19 Abs. 1 InvStG: gain less all Vorabpauschalen, exemption afterwards', () => {
    // 20,000 - 15,000 - 50 - 300 = 4,650; 70 % = 3,255
    expect(fundSale({ kind: 'equity', price: e(20_000), cost: e(15_000), costs: e(50), advances: e(300) })).toEqual({ gain: e(4_650), taxable: e(3_255), old: 0 })
  })
  test('§ 56 Abs. 3 InvStG: the gain up to 2017 is taxed at the sale, in full', () => {
    expect(fundSale({ kind: 'equity', price: e(20_000), cost: e(15_000), oldCost: e(12_000), costs: 0, advances: 0 })).toEqual({ gain: e(5_000), taxable: e(3_500), old: e(3_000) })
  })
  test('BFH 25.11.2025, VIII R 15/22: a loss that gives back the taxed rise is not cut', () => {
    // 58,317.71 - 54,029.34 = 4,288.37 in full; 1,204.61 less 30 % = 843.23
    const sale = fundSale({ kind: 'equity', price: e(58_317.71) - e(5_492.98), cost: e(58_317.71), oldCost: e(54_029.34), oldGain: e(6_089.87), costs: 0, advances: 0 })
    expect(sale).toEqual({ gain: -e(5_492.98), taxable: -(e(4_288.37) + e(843.23)), old: e(6_089.87) })
  })
  test('§ 56 Abs. 6 InvStG: allowance of 100,000 euro, gains and losses not offset (BMF 21.05.2019 Rz. 56.104)', () => {
    const sale = (gain: number) => ({ kind: 'other' as const, price: e(50_000 + gain), cost: e(50_000), costs: 0, advances: 0, protected: true })
    const funds = fundIncome({ items: [], sales: [sale(11_000), sale(-9_000)] })
    expect(funds).toMatchObject({ allowance: e(11_000), allowanceLeft: e(89_000), total: -e(9_000) })
    // With 6,000 euro of other income: 6,000 - 9,000 = -3,000
    expect(e(6_000) + funds.total).toBe(-e(3_000))
    expect(fundIncome({ items: [], sales: [sale(11_000)], allowanceUsed: e(99_500) })).toMatchObject({ allowance: e(500), allowanceLeft: 0, total: e(10_500) })
    // The allowance covers what the partial exemption leaves: 700 of 1,000
    expect(fundIncome({ items: [], sales: [{ ...sale(1_000), kind: 'equity' }] })).toMatchObject({ allowance: e(700), total: 0 })
  })
  test('§ 20 Abs. 6 Satz 2, 3 EStG: what is left of a loss is named, not lost', () => {
    expect(single({ capital: { other: -e(3_000) } }).warnings.join()).toContain('3.000,00 €')
  })
  test('funds join the other capital income and its allowance (§ 20 Abs. 9 EStG)', () => {
    // 5,000 x 70 % + 1,000 = 4,500, less 1,000 = 3,500 at 25 %
    const result = single({ capital: { other: e(1_000), funds: { items: [{ kind: 'equity', distributions: e(4_000), advance: e(1_000) }], sales: [] } } }, { capitalMode: 'flat' })
    expect(result.capitalTax).toBe(e(875))
  })
})

describe('R-AV/bAV and R-AUS: pensions with their own rules', () => {
  test('§ 55 Abs. 2 EStDV: annuities that end, part years cut off (R 22.4 Abs. 4 EStR)', () => {
    // H 22.4 EStH: 8 years 9 %, 6 years 7 %
    expect([8, 6, 8.9, 1].map((years) => abridgedShare(years, 40))).toEqual([9, 7, 9, 0])
    // 74 years: 57 % for a child of 5, from the age of 6 on the table for life annuities; at 40 that is 38 %
    expect([abridgedShare(74, 5), abridgedShare(74, 40), abridgedShare(79, 1)]).toEqual([57, 38, 59])
    // From the age of 80 on the table for life annuities applies to 8 years: 8 %
    expect([abridgedShare(8, 79), abridgedShare(8, 80)]).toEqual([9, 8])
    expect(abridgedShare(80, 0)).toBe(59)
  })
  test('§ 22 Nr. 5 Satz 11 EStG: allowances of a pension taken over by a fund', () => {
    // Start 2005: 40 %, at most 3,000, plus 900; 12,000 - 3,900 - 102 = 7,998
    expect(takenOverPension({ amount: e(12_000), startYear: 2005 })).toBe(e(7_998))
    expect(takenOverPension({ amount: e(50), startYear: 2005 })).toBe(0)
  })
  test('§ 20 Abs. 1 Nr. 6 Satz 2 EStG: half of the gain', () => {
    expect([lumpPayment(e(50_000), e(30_000), false), lumpPayment(e(50_000), e(30_000), true)]).toEqual([e(20_000), e(10_000)])
  })
  test('§ 92a Abs. 2, § 22 Nr. 5 Satz 5, 6 EStG: housing account', () => {
    expect(yearlyReduction(e(36_000), 67)).toBe(e(2_000))
    expect(yearlyReduction(e(36_000), 85)).toBe(e(36_000))
    expect(accountRelease(e(10_000))).toBe(e(7_000))
    expect([10, 11, 20, 21].map((years) => moveOut(e(10_000), years))).toEqual([e(4_500), e(3_000), e(3_000), 0])
  })
  test('§ 9a Satz 1 Nr. 3 EStG: one lump sum of 102 euro, none for a pension with its own', () => {
    const one = { label: 'Riester', law: '§ 22 Nr. 5 Satz 1 EStG', taxable: e(3_000) }
    expect(single({ provisions: [one, one] }).totalIncome).toBe(e(5_898))
    expect(single({ provisions: [{ ...one, ownLumpSum: true }] }).totalIncome).toBe(e(3_000))
  })
  test('§ 22 Nr. 5 Satz 13 EStG: a small pension paid at once gets the one-fifth rule', () => {
    const result = single({ rental: [{ income: e(30_036), expenses: 0 }], provisions: [{ label: 'Kleinbetragsrente', law: '§ 22 Nr. 5 Satz 13 EStG', taxable: e(10_102), fifth: true }] })
    const base = tariffTax(e(30_000), 2025)
    // Taxable 40,000 with 10,102 extraordinary: rest 29,898
    expect(result.taxableIncome).toBe(e(40_000))
    expect(result.incomeTax).toBe(tariffTax(e(29_898), 2025) + 5 * (tariffTax(e(29_898 + 2_020.4), 2025) - tariffTax(e(29_898), 2025)))
    expect(result.incomeTax).toBeGreaterThan(base)
  })
})

describe('V-FeWo and FW', () => {
  test('BMF 8.10.2004 Rz. 21 to 23: empty days', () => {
    const days = { own: 30, let: 150, empty: 185 }
    expect(lettingShare({ ...days, use: 'reserved' })).toEqual({ num: 335, den: 365 })
    expect(lettingShare({ ...days, use: 'anytime' })).toEqual({ num: 150, den: 180 })
    // Extent unknown: half of the 185 days for each side, 242.5 of 365
    expect(lettingShare({ ...days, use: 'unknown' })).toEqual({ num: 485, den: 730 })
    expect(lettingShare({ ...days, own: 0, use: 'none' })).toEqual({ num: 1, den: 1 })
    expect(lettingShare({ own: 10, let: 0, empty: 355, use: 'anytime' }).num).toBe(0)
  })
  test('BFH IX R 23/24: 25 % below the usual days', () => {
    expect([belowUsualDays(75, 100), belowUsualDays(76, 100), belowUsualDays(0, 0)]).toEqual([true, false, false])
  })
  test('§ 10f EStG: 9 % for ten years', () => {
    const cost = { cost: e(100_000), completed: 2016 }
    expect([2015, 2016, 2025, 2026].map((year) => monumentDeduction(cost, year))).toEqual([0, e(9_000), e(9_000), 0])
    expect(monumentDeduction({ ...cost, old: true }, 2025)).toBe(e(10_000))
  })
  test('§ 10f EStG: deducted next to the lump sum of § 10c EStG', () => {
    expect(single({ rental: [{ income: e(50_000), expenses: 0 }] }, { deductions: { monument: e(9_000) } }).taxableIncome).toBe(e(40_964))
  })
})

describe('34b: timber', () => {
  test('§ 34b Abs. 2, 3 EStG: examples of H 34b.4 EStH', () => {
    expect(splitTimber({ income: e(180_000), ordinary: 800, calamity: 5_200 })).toEqual({ normal: e(24_000), half: e(156_000), quarter: 0 })
    expect(splitTimber({ income: e(180_000), ordinary: 800, calamity: 5_200, allowedCut: 1_000 })).toEqual({ normal: e(24_000), half: e(30_000), quarter: e(126_000) })
    expect(splitTimber({ income: e(100_000), ordinary: 800, calamity: 2_200, allowedCut: 1_000 })).toEqual({ normal: e(26_666), half: e(33_334), quarter: e(40_000) })
    expect(splitTimber({ income: -e(5_000), ordinary: 800, calamity: 2_200 })).toEqual({ normal: -e(5_000), half: 0, quarter: 0 })
  })
  test('§ 51 EStDV, R 34b.6 Abs. 3 EStR: flat costs and 5 cubic metres per hectare', () => {
    const income = e(24_000) - flatTimberCosts(e(24_000), 0)
    expect(income).toBe(e(10_800))
    expect(simpleCut(40)).toBe(200)
    expect(simpleCut(51)).toBeUndefined()
    expect(splitTimber({ income, ordinary: 100, calamity: 500, allowedCut: simpleCut(40) })).toEqual({ normal: e(1_800), half: e(3_600), quarter: e(5_400) })
    expect(flatTimberCosts(0, e(1_000))).toBe(e(200))
  })
  test('§ 34b Abs. 3 EStG: half and a quarter of the average rate', () => {
    // 25.33 %: 30,000 x 12.665 % = 3,799.50; 126,000 x 6.3325 % = 7,978.95; together 11,778
    expect(timberTax(e(30_000), e(126_000), 253_300)).toBe(e(11_778))
    // 180,000 - 36 = 179,964: tax 64,672 = 35.9360 %. Rest 23,964: 2,653. 30,000 x 17.968 % + 126,000 x 8.984 % = 16,710
    const result = single({ farming: e(180_000), timber: { income: e(180_000), half: e(30_000), quarter: e(126_000) } })
    expect(tariffTax(e(179_964), 2025)).toBe(e(64_672))
    expect(tariffTax(e(23_964), 2025)).toBe(e(2_653))
    expect(result.incomeTax).toBe(e(2_653 + 16_710))
  })
  test('R 34b.5 EStR: no more than the taxable income is favoured', () => {
    const result = single({ farming: e(40_000), timber: { income: e(60_000), half: 0, quarter: e(60_000) } })
    // Everything at a quarter of the average rate
    const rate = Math.floor((tariffTax(e(39_964), 2025) / e(39_964)) * 1e6)
    expect(result.incomeTax).toBe(Math.floor((39_964 * rate) / 4e6) * 100)
  })
})

describe('Mobilitätsprämie', () => {
  const trip = { days: 150, km: 40, byCar: true }
  test('§ 101 EStG: 0.38 euro from the 21st kilometre on', () => {
    expect(farDistance(trip, 2025)).toBe(e(1_140))
    expect(farDistance({ ...trip, km: 20.9 }, 2025)).toBe(0)
    // 4,500 euro without a car: 4,500 - 220 x 6 = 3,180
    expect(farDistance({ days: 220, km: 100 }, 2025)).toBe(e(3_180))
    // Tickets are deducted instead of the allowance
    expect(farDistance({ ...trip, publicTransport: e(3_000) }, 2025)).toBe(0)
  })
  test('§ 101 Satz 2, 3 EStG: beyond the lump sum, up to the basic allowance', () => {
    // 900 + 1,140 = 2,040, 810 more than 1,230
    const claim = { wages: e(1_140), costs: e(2_040), business: 0 }
    expect(mobilityPremium([claim], e(1_230), e(11_000), e(12_096))).toEqual({ base: e(810), premium: e(113.4) })
    expect(mobilityPremium([claim], e(1_230), e(11_500), e(12_096))).toEqual({ base: e(596), premium: e(83.44) })
    expect(mobilityPremium([claim], e(1_230), e(12_096), e(12_096)).premium).toBe(0)
    expect(mobilityPremium([{ wages: 0, costs: 0, business: e(300) }], e(1_230), 0, e(12_096)).premium).toBe(e(42))
  })
  test('§ 105 Abs. 1 Satz 2 EStG: at least 10 euro', () => {
    const premium = (business: number) => mobilityPremium([{ wages: 0, costs: 0, business: e(business) }], e(1_230), 0, e(12_096)).premium
    expect([premium(71), premium(71.43)]).toEqual([0, e(10)])
  })
  test('§ 105 Abs. 1 Satz 3 EStG: paid out with the assessment', () => {
    // 12,500 - 2,040 - 36 = 10,424; 12,096 - 10,424 = 1,672, so 810 count
    const result = single({ employment: { wages: e(12_500), commuting: [trip] }, mobility: { business: 0 } })
    expect(result.mobilityPremium).toBe(e(113.4))
    expect(result.incomeTax).toBe(0)
    expect(result.balance.total).toBe(-e(113.4))
  })
})

describe('L and 13a: farming', () => {
  test('§ 13a Abs. 4, 6 EStG, Anlage 1a: land, livestock, special uses', () => {
    // 18 x 350 = 6,300; (40 - 25) x 300 = 4,500; asparagus above 0.1 ha 1,000; wine at 0.16 ha nothing
    const farm = { hectares: 18, livestock: 40, specialUses: [{ kind: 'asparagus' as const, quantity: 0.2 }, { kind: 'wine' as const, quantity: 0.16 }] }
    expect(flatFarmProfit(farm).profit).toBe(e(11_800))
    expect(flatFarmProfit({ hectares: 10.55, livestock: 25 }).profit).toBe(e(3_692.5))
    expect(flatFarmProfit({ hectares: 0, livestock: 25.5 }).profit).toBe(e(150))
  })
  test('§ 13a Abs. 3, 5, 7 EStG: timber, special gains, side receipts, rents', () => {
    // 10,800 + 3,000 + 40 % of 5,000 + 1,200 + 15
    expect(flatFarmProfit({ hectares: 0, livestock: 0, timber: e(24_000), specialGains: e(3_000), sideReceipts: e(5_000), rents: e(1_200), capital: e(15) }).profit).toBe(e(17_015))
  })
  test('§ 13a Abs. 1 EStG: limits', () => {
    expect(flatFarmObstacles({ hectares: 20, livestock: 50, forest: 50, specialUses: [{ kind: 'wine', quantity: 0.66 }] })).toEqual([])
    expect(flatFarmObstacles({ hectares: 20.01, livestock: 50.1, forest: 50.1, specialUses: [{ kind: 'wine', quantity: 0.67 }] })).toHaveLength(4)
  })
  test('§ 4a Abs. 2 Nr. 1 EStG, § 8c EStDV: two fiscal years in one calendar year', () => {
    expect(farmProfitOf(e(12_000), e(18_000), 'july')).toEqual({ ending: e(6_000), beginning: e(9_000) })
    expect(farmProfitOf(e(12_000), e(18_000), 'may')).toEqual({ ending: e(4_000), beginning: e(12_000) })
    expect(farmProfitOf(e(12_000), e(18_000), 'september')).toEqual({ ending: e(8_000), beginning: e(6_000) })
    expect(farmProfitOf(e(12_000), e(18_000), 'october')).toEqual({ ending: e(9_000), beginning: e(4_500) })
    expect(farmProfitOf(e(12_000), e(18_000), 'calendar')).toEqual({ ending: 0, beginning: e(18_000) })
  })
  test('§ 13 Abs. 3 EStG: allowance of 900 euro up to 30,700 euro of income', () => {
    expect(single({ farming: e(20_000) }).totalIncome).toBe(e(19_100))
    expect(single({ farming: e(30_700) }).totalIncome).toBe(e(29_800))
    expect(single({ farming: e(30_701) }).totalIncome).toBe(e(30_701))
  })
})

describe('ESt 1 C: limited tax liability', () => {
  const limited = (person: EstInput['persons'][0], more: Partial<EstInput> = {}) => single(person, { liability: 'limited', ...more })
  test('§ 50 Abs. 1 Satz 2 EStG: no basic allowance on rents', () => {
    // 20,000 + 12,096 = 32,096
    const result = limited({ rental: [{ income: e(20_000), expenses: 0 }] })
    expect(result.taxableIncome).toBe(e(20_000))
    expect(result.incomeTax).toBe(e(4_906))
  })
  test('§ 50 Abs. 1 Satz 2, 5 EStG: basic allowance for wages', () => {
    // 30,000 - 1,230 - 36 = 28,734: above 12,096, nothing is added
    expect(limited({ employment: { wages: e(30_000) } }).incomeTax).toBe(tariffTax(e(28_734), 2025))
    // Wages 8,000 - 1,230 = 6,770, less 36 = 6,734; 12,096 - 6,734 = 5,362 is added to 16,734
    const mixed = limited({ employment: { wages: e(8_000) }, rental: [{ income: e(10_000), expenses: 0 }] })
    expect(mixed.taxableIncome).toBe(e(16_734))
    expect(mixed.incomeTax).toBe(tariffTax(e(22_096), 2025))
    expect(limitedAddition(e(12_096), e(6_770), e(36))).toBe(e(5_362))
  })
  test('§ 50 Abs. 1 Satz 6 EStG: lump sums by months', () => {
    // 15,000 - 615 - 18
    expect(limited({ employment: { wages: e(15_000), months: 6 } }).taxableIncome).toBe(e(14_367))
  })
  test('§ 50 Abs. 1 Satz 3 EStG: exempt income raises the rate, applied without the addition', () => {
    const rate = Math.floor((tariffTax(e(42_096), 2025) / e(42_096)) * 1e6)
    expect(limited({ rental: [{ income: e(20_000), expenses: 0 }], foreignExempt: e(10_000) }).incomeTax).toBe(Math.floor((20_000 * rate) / 1e6) * 100)
  })
  test('§ 50 Abs. 1 Satz 4, 5 EStG: no personal relief, provision only up to the wages', () => {
    const personal: Partial<EstInput> = { widowSplitting: true, children: [{ months: 12 }], burdens: { general: e(20_000) }, credits: { craftsmen: e(5_000) }, deductions: { churchTaxPaid: e(900), other: e(500) } }
    const plain = limited({ rental: [{ income: e(20_000), expenses: 0 }] })
    const result = limited({ rental: [{ income: e(20_000), expenses: 0 }], church: { state: 'BW', denomination: 'ev' }, insurance: { health: e(4_000) }, disability: { degree: 80 } }, personal)
    expect([result.incomeTax, result.churchTax, result.taxableIncome]).toEqual([plain.incomeTax, 0, plain.taxableIncome])
    expect(result.warnings).toHaveLength(1)
    // Wages of 2,000 leave 770; 5,000 of health insurance count up to there
    expect(limited({ employment: { wages: e(2_000) }, insurance: { health: e(5_000) } }).taxableIncome).toBe(0)
  })
  test('§ 10b EStG stays, § 16 Abs. 4 EStG does not', () => {
    expect(limited({ rental: [{ income: e(20_000), expenses: 0 }] }, { deductions: { donations: e(500) } }).taxableIncome).toBe(e(19_500))
    expect(limited({ business: [{ profit: 0, saleGain: e(40_000), saleAllowance: true }] }).totalIncome).toBe(e(40_000))
  })
  test('§ 50 Abs. 2 Satz 1 EStG: capital income with withholding is settled', () => {
    const result = limited({ rental: [{ income: e(20_000), expenses: 0 }], capital: { other: e(5_000), withheldTax: e(1_250) } })
    expect([result.incomeTax, result.balance.incomeTax]).toEqual([e(4_906), e(4_906)])
  })
  test('§ 1 Abs. 3 Satz 2 EStG: 90 % taxed in Germany or the rest within the basic allowance', () => {
    const basicAllowance = e(12_096)
    expect(requestAllowed({ german: e(180_000), foreign: e(20_000), basicAllowance }).allowed).toBe(true)
    expect(requestAllowed({ german: e(179_999), foreign: e(20_001), basicAllowance }).allowed).toBe(false)
    expect(requestAllowed({ german: e(5_000), foreign: e(12_096), basicAllowance }).allowed).toBe(true)
    expect(requestAllowed({ german: e(5_000), foreign: e(12_096), basicAllowance, quarters: 2 })).toEqual({ allowed: false, limit: e(6_048) })
    expect(requestAllowed({ german: e(5_000), foreign: e(24_192), basicAllowance, persons: 2 }).allowed).toBe(true)
  })
})
