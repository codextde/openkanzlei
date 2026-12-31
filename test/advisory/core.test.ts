import { expect, test } from 'bun:test'
import { calculators, runCalculator, type Values } from '../../src/core/advisory/calc/index.ts'
import { capitalValue, lifeMultiplier, termMultiplier } from '../../src/core/advisory/capital.ts'
import { emptyTransfer } from '../../src/core/advisory/cases.ts'
import { assessInvestment, assessLoan, compareLease, irrYearly } from '../../src/core/advisory/financing.ts'
import { allowance, giftTaxRate, type Item, type Transfer } from '../../src/core/advisory/giftTax.ts'
import { assessScenario } from '../../src/core/advisory/scenario.ts'
import { compareLegalForms, computeVariantYear, defaultLegalForm, retainedRate } from '../../src/core/advisory/legalForm.ts'
import { rate } from '../../src/core/advisory/rating.ts'
import { compulsoryShares, type Family, giftStillCounted, type Relative, showFraction, statutoryHeirs } from '../../src/core/advisory/succession.ts'
import { assetValue, multipleValue, simplifiedValue } from '../../src/core/advisory/valuation.ts'
import { others } from '../../src/server/modules/taxes/forms/estIncome.ts'

const euro = (n: number) => Math.round(n * 100)
const money = (value: number, extra: Partial<Item> = {}): Item => ({ id: 'x', label: 'Geld', kind: 'money', value: euro(value), debts: 0, reserved: null, ...extra })
const transfer = (change: Partial<Transfer>): Transfer => ({ ...emptyTransfer('1'), kind: 'gift', date: '2026-06-01', giver: 'A', receiver: 'B', relation: 'child', items: [], ...change })

test('§ 19 Abs. 3 ErbStG: hardship limits of the official table (H E 19 ErbStH)', () => {
  const limits: [1 | 2 | 3, number[]][] = [[1, [82_600, 334_200, 677_400, 6_888_800, 15_260_800, 29_899_900]], [2, [87_400, 359_900, 749_900, 6_749_900, 14_857_100, 28_437_400]], [3, [10_799_900]]]
  for (const [cls, list] of limits) for (const limit of list) {
    expect(giftTaxRate(euro(limit), cls).hardship).toBe(true)
    expect(giftTaxRate(euro(limit + 100), cls).hardship).toBe(false)
  }
  expect(giftTaxRate(euro(75_000), 1).tax).toBe(euro(5_250))
  expect(giftTaxRate(euro(300_000), 1).tax).toBe(euro(33_000))
  expect(giftTaxRate(euro(100_000), 3).tax).toBe(euro(30_000))
})

test('§ 16 ErbStG: allowances', () => {
  expect([allowance('spouse', 'gift'), allowance('child', 'gift'), allowance('grandchild', 'gift'), allowance('parent', 'death'), allowance('parent', 'gift'), allowance('other', 'gift')].map((n) => n / 100)).toEqual([500_000, 400_000, 200_000, 100_000, 20_000, 20_000])
})

test('§ 14 ErbStG: gifts within ten years share one allowance, later ones get a new one', () => {
  const twice = (second: string) => assessScenario([transfer({ id: '1', date: '2020-01-10', items: [money(400_000)] }), transfer({ id: '2', date: second, items: [money(100_000)] })])
  // 500,000 - 400,000 = 100,000 at 11 %
  expect(twice('2026-01-10').tax).toBe(euro(11_000))
  expect(twice('2030-01-10').tax).toBe(0)
})

test('rented homes count with 90 %, a usufruct lowers the value', () => {
  const house = money(500_000, { kind: 'rented' })
  expect(assessScenario([transfer({ items: [house] })]).transfers[0]!.acquisition).toBe(euro(450_000))
  // Man of 60 in 2026: 12.798 (BMF); 20,000 a year; the part on the exempt tenth is not deductible (§ 10 Abs. 6a).
  const kept = assessScenario([transfer({ items: [{ ...house, reserved: { yearly: euro(20_000), until: 'life', birthDate: '1966-01-01', sex: 'm' } }] })])
  expect(kept.transfers[0]!.acquisition).toBe(euro(450_000 - 20_000 * 12.798 * 0.9))
  expect(kept.tax).toBe(0)
})

test('capital values: tables of the BMF and § 16 BewG', () => {
  expect(lifeMultiplier(60, 'm', '2026-05-01').factor).toBe(12.798)
  expect(lifeMultiplier(65, 'f', '2027-05-01').factor).toBe(12.645)
  expect(termMultiplier(10)).toBe(7.745)
  const capped = capitalValue({ yearly: euro(60_000), until: 'forever' }, '2026-01-01', euro(930_000))
  expect(capped.capped).toBe(true)
  expect(capped.yearly).toBe(euro(50_000))
  expect(capped.value).toBe(euro(930_000))
})

const person = (name: string, children: Relative[] = [], alive = true): Relative => ({ name, alive, children })
const family = (change: Partial<Family>): Family => ({ spouse: null, regime: 'gains', children: [], mother: person('Mutter', [], false), father: person('Vater', [], false), grandparents: { mother: 0, father: 0 }, ...change })
const shares = (f: Family) => statutoryHeirs(f).map((h) => `${h.name} ${showFraction(h.share)}`)

test('statutory succession, §§ 1924 to 1931, 1371 BGB', () => {
  const two = [person('Anna'), person('Ben')]
  expect(shares(family({ spouse: 'E', children: two }))).toEqual(['E 1/2', 'Anna 1/4', 'Ben 1/4'])
  expect(shares(family({ spouse: 'E', regime: 'separate', children: [person('Anna')] }))).toEqual(['E 1/2', 'Anna 1/2'])
  expect(shares(family({ spouse: 'E', regime: 'separate', children: two }))).toEqual(['E 1/3', 'Anna 1/3', 'Ben 1/3'])
  expect(shares(family({ children: [person('Anna'), person('Ben', [person('Cem'), person('Dana')], false)] }))).toEqual(['Anna 1/2', 'Cem 1/4', 'Dana 1/4'])
  expect(shares(family({ spouse: 'E', mother: person('Mutter'), father: person('Vater', [person('Bruder')], false) }))).toEqual(['E 3/4', 'Mutter 1/8', 'Bruder 1/8'])
  expect(shares(family({ spouse: 'E' }))).toEqual(['E 1'])
})

test('compulsory shares are half, for the spouse without the extra quarter', () => {
  const f = family({ spouse: 'E', children: [person('Anna'), person('Ben')] })
  expect(compulsoryShares(f).map((h) => `${h.name} ${showFraction(h.share)}`)).toEqual(['E 1/8', 'Anna 1/8', 'Ben 1/8'])
  expect([giftStillCounted(0, false), giftStillCounted(4, false), giftStillCounted(10, false), giftStillCounted(12, true)]).toEqual([1, 0.6, 0, 1])
})

test('simplified earnings value, §§ 200 to 203 BewG', () => {
  const year = (name: string, profit: number) => ({ name, profit: euro(profit), adjustments: {} })
  const r = simplifiedValue({ years: [year('2023', 100_000), year('2024', 110_000), year('2025', 120_000)], outside: 0, holdings: 0, young: 0, assetValue: 0 })
  // 110,000 less 30 % = 77,000 × 13.75
  expect([r.average, r.value, r.floor]).toEqual([euro(77_000), euro(1_058_750), false])
  expect(simplifiedValue({ years: [year('2025', 10_000)], outside: 0, holdings: 0, young: 0, assetValue: euro(200_000) }).floor).toBe(true)
  expect(multipleValue({ label: 'EBIT', basis: euro(100_000), low: 4, high: 6, entity: true, source: '' }, euro(50_000))).toEqual({ low: euro(350_000), high: euro(550_000) })
  expect(assetValue([{ label: 'a', side: 'asset', book: 100, market: 150 }, { label: 'b', side: 'debt', book: 40, market: null }])).toEqual({ assets: 150, debts: 40, hidden: 50, value: 110 })
})

test('financing: effective rate, net present value, internal rate', () => {
  const loan = assessLoan({ id: '1', name: '', amount: euro(100_000), rate: 6, kind: 'annuity', months: 60, grace: 0, payout: 100, fees: 0, grant: 0, fixed: 0 })
  expect(loan.payment).toBe(euro(1_933.28))
  expect(loan.effective!).toBeCloseTo(((1 + 0.06 / 12) ** 12 - 1) * 100, 2)
  expect(irrYearly([-1000_00, 500_00, 500_00, 500_00])!).toBeCloseTo(23.375, 3)
  const plain = assessInvestment({ amount: 1000_00, flows: [500_00, 500_00, 500_00], residual: 0, rate: 10, tax: 0, life: 0 })
  expect(plain.npv).toBe(243_43)
  expect(plain.payback).toBe(2)
  // 0 % interest: leasing for the price less the residual costs the same as buying.
  const ways = compareLease({ price: euro(24_000), months: 48, life: 6, declining: 0, tax: 0, rate: 0, residual: euro(8_000), lease: { special: 0, monthly: euro(16_000 / 48), months: 48, buyout: null }, loan: { down: 0, rate: 0, months: 48, final: 0 } })
  expect(Math.max(...ways.map((w) => w.present)) - Math.min(...ways.map((w) => w.present))).toBeLessThan(100)
})

test('legal forms: taxes of the company from the law', () => {
  const i = { ...defaultLegalForm, multiplier: 400 }
  const gmbh = (year: number) => computeVariantYear('gmbhKeep', i, year, i.profit)
  // 150,000 - 84,000 salary - 3,500 costs = 62,500; 15 % KSt, from 2028 one point less a year (§ 23 KStG)
  expect(gmbh(2027).corporateTax).toBe(euro(9_375))
  expect(gmbh(2028).corporateTax).toBe(euro(8_750))
  expect(gmbh(2032).corporateTax).toBe(euro(6_250))
  // (150,000 - 24,500) × 3.5 % = 4,392 (full euros) × 400 %
  expect(computeVariantYear('sole', i, 2027, i.profit).tradeTax).toBe(euro(17_568))
  expect([2027, 2028, 2030, 2032].map(retainedRate)).toEqual([2825, 2700, 2600, 2500])
  for (const v of compareLegalForms(i)) for (const y of v.years) expect(Math.abs(y.profit - y.burden - y.provision - y.privateNet - y.kept)).toBeLessThanOrEqual(2)
})

test('rating: best and worst figures give the ends of the scale, missing ones do not count', () => {
  expect(rate({ equityRatio: 60, debtYears: 0, interestCover: 20, margin: 20, liquidity2: 300, dso: 5 }).score).toBe(100)
  expect(rate({ equityRatio: -10, debtYears: 30, interestCover: 0, margin: -5, liquidity2: 20, dso: 120 }).score).toBe(0)
  // Without a balance sheet only two of six figures are left, too few for a score.
  expect(rate({ margin: 20, interestCover: 20 }).score).toBeNull()
  expect(rate({ margin: 20, interestCover: 20, equityRatio: 60 }).score).toBe(100)
  expect(rate({}).score).toBeNull()
})

const run = (id: string, values: Values) => runCalculator(calculators.find((c) => c.id === id)!, values)
const amounts = (id: string, values: Values) => run(id, values).lines.map((l) => l.value)
test('§ 23 Abs. 1 Satz 1 Nr. 1 Satz 4 EStG: a home sold because of a divorce is free, in all open cases', () => {
  // 390,000 - 9,000 - (280,000 - 0) = 101,000 within ten years
  const home = { bought: '2020-05-04', sold: '2026-11-30', cost: euro(280_000), write: 0, price: euro(390_000), selling: euro(9_000), rate: 42 }
  const taxed = (use: string) => run('spekulation', { ...home, use }).lines.find((l) => l.label === 'Davon steuerpflichtig')
  expect(taxed('rented')!.value).toBe(euro(101_000))
  expect(taxed('divorce')!.value).toBe(0)
  expect(taxed('divorce')!.how).toContain('Satz 4')
  expect(taxed('always')!.how).toContain('Satz 3')
  // The form does not promise more: lived in until the separation, and sold as part or consequence of the divorce.
  expect(others.groups[0]!.hint).toMatch(/nur, wenn sie bis dahin selbst bewohnt war und der Verkauf Teil oder Folge der Scheidungsfolgenvereinbarung/)
})
test('calculators against the law', () => {
  // § 9 Abs. 1 Satz 3 Nr. 4 EStG from 2026: 0.38 euro from the first kilometre
  expect(amounts('pendler', { year: '2026', km: 24, days: 150, home: 0 })).toContain(euro(1_368))
  // 1 % and 0.03 % per kilometre of the list price
  expect(amounts('firmenwagen', { user: 'employee', price: euro(48_500), drive: 'fuel', km: 18, days: 15 })).toContain(euro(261.9))
  expect(amounts('kaufnebenkosten', { price: euro(420_000), state: 'BW' })).toContain(euro(21_000))
  expect(amounts('kaufnebenkosten', { price: euro(420_000), state: 'NW' })).toContain(euro(27_300))
  // § 850c ZPO, table from 1 July 2025: 1,555.00 free, 7/10 of the rest
  expect(amounts('pfaendung', { net: euro(2_600), date: '2026-03-31' })).toContain(euro(731.5))
  expect(amounts('kommanditist', { capital: euro(40_000), result: -euro(65_000) })).toEqual(expect.arrayContaining([euro(25_000)]))
  expect(amounts('fuenfzehnprozent', { building: euro(240_000) })).toContain(euro(36_000))
})
test('every calculator runs with its start values and names its law', () => {
  for (const c of calculators) {
    const r = runCalculator(c, {})
    expect(r.lines.length).toBeGreaterThan(0)
    expect(c.law.length).toBeGreaterThan(5)
    for (const l of r.lines) expect(typeof l.value === 'number' && !Number.isFinite(l.value)).toBe(false)
  }
})
