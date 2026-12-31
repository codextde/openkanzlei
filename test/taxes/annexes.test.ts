import { beforeAll, describe, expect, test } from 'bun:test'
import { type EstYear, tariffTax } from '../../src/core/tax/est.ts'
import type { Client } from '../../src/server/module.ts'
import { annexFields } from '../../src/server/modules/taxes/annexLines.ts'
import { annexes, entriesCsv } from '../../src/server/modules/taxes/entries.ts'
import { estOutcome, estSuggestions } from '../../src/server/modules/taxes/est.ts'
import { estForm, estFormFor } from '../../src/server/modules/taxes/forms/est.ts'
import { allGroups, type Data, groupKey, Reader, type Values } from '../../src/server/modules/taxes/forms/types.ts'
import { hintsFor } from '../../src/server/modules/taxes/hints.ts'
import { expectedDocuments } from '../../src/server/modules/taxes/expected.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let household: Client
beforeAll(async () => {
  w = await world()
  household = testClient(w.db, { name: 'Muster, Eva', legalForm: 'privat' })
})
const e = (euro: number) => Math.round(euro * 100)
const one = (values: Values) => [{ id: '1', values }]
const eva = { 'person:A': one({ firstName: 'Eva', birthDate: '1980-03-04' }) }
const readerOf = (data: Data, year = 2025, client = household) => new Reader(estFormFor(data), data, estSuggestions(w.db, client, year, data))
const est = (data: Data, year: EstYear = 2025) => estOutcome(readerOf({ ...eva, ...data }, year), household, year)
const first = (data: Data, year?: EstYear) => est(data, year).results[0]!
const lineOf = (data: Data, annex: string, label: string, year = 2025) => {
  const row = annexes(readerOf({ ...eva, ...data }, year), year).find((v) => v.title === annex)?.sections.flatMap((s) => s.rows).find((x) => x.label.startsWith(label))
  return row && [row.text, row.at?.line ?? null, row.at?.kz ?? null]
}
const texts = (data: Data, year = 2025) => hintsFor(w.db, { kind: 'est', year, form: null }, household, readerOf({ ...eva, ...data }, year), null, null).map((h) => h.text).join('\n')

describe('§ 23 EStG: "nicht mehr als" zehn Jahre und ein Jahr, §§ 187 Abs. 1, 188 Abs. 2 und 3 BGB', () => {
  const sale = (kind: string, bought: string, sold: string): Data => ({ 'otherRental:A': [], 'other:A': [], 'sale:A': [{ id: 's', values: { object: 'Verkauf', kind, bought, sold, price: e(250_000), cost: e(150_000) } }] })
  const income = (kind: string, bought: string, sold: string, year?: EstYear) => first(sale(kind, bought, sold), year).totalIncome
  test('der Jahrestag selbst zählt noch, der Tag danach nicht mehr', () => {
    const result = first({ ...sale('property', '2015-03-01', '2025-03-01'), 'business:A': [{ id: 'b', values: { name: 'Beratung', kind: 'free', profit: e(50_000) } }] })
    expect(result.totalIncome).toBe(e(150_000))
    expect(result.incomeTax + result.soli).toBe(e(54_935.96))
    expect(income('property', '2015-03-01', '2025-03-02')).toBe(0)
    expect([income('other', '2024-05-10', '2025-05-10'), income('other', '2024-05-10', '2025-05-11')]).toEqual([e(100_000), 0])
    // Without a 29 February the period ends on the last day of the month.
    expect([income('other', '2024-02-29', '2025-02-28'), income('other', '2024-02-29', '2025-03-01')]).toEqual([e(100_000), 0])
  })
  test('der Hinweis auf steuerfrei kommt erst am Tag danach', () => {
    expect(texts(sale('property', '2015-03-01', '2025-03-01'))).not.toContain('steuerfrei und zählt nicht mit')
    expect(texts(sale('property', '2015-03-01', '2025-03-02'))).toContain('steuerfrei und zählt nicht mit')
    expect(texts(sale('other', '2024-05-10', '2025-05-10'))).not.toContain('steuerfrei und zählt nicht mit')
  })
  test('§ 6 Abs. 1 Nr. 1a EStG: das Jahr, in dem die drei Jahre enden, gehört noch dazu', () => {
    const house = (bought: string): Data => ({ rental: [{ id: 'r', values: { name: 'Haus', bought, cost: e(200_000), repairs: e(40_000), rent: e(12_000) } }] })
    expect(texts(house('2022-07-01'))).toContain('§ 6 Abs. 1 Nr. 1a EStG')
    expect(texts(house('2022-01-01'))).toContain('§ 6 Abs. 1 Nr. 1a EStG')
    expect(texts(house('2021-12-31'))).not.toContain('§ 6 Abs. 1 Nr. 1a EStG')
  })
})

describe('N-AUS', () => {
  const job = { 'job:A': one({ employer: 'Muster GmbH', gross: e(50_000), wageTax: e(9_000) }) }
  const abroad = { employer: 'Muster GmbH', state: 'Polen', basis: 'treaty', certified: e(10_000), days: 220, daysAbroad: 55, proof: true }
  test('split by days replaces what the employer has certified; § 32b EStG on the rest', () => {
    // 50,000 + 10,000 = 60,000; 55 of 220 days are 15,000 exempt, 45,000 taxed; less 1,230 and 36
    const result = first({ ...job, 'abroad:A': one(abroad) })
    expect(result.taxableIncome).toBe(e(45_000 - 1_230 - 36))
    expect(result.steps.find((s) => s.law === '§ 32b EStG')!.amount).toBe(e(15_000))
    expect(lineOf({ ...job, 'abroad:A': one(abroad) }, 'Anlage N-AUS', 'Steuerfreier Lohn')).toEqual(['15.000,00', '47', null])
  })
  test('§ 3c EStG: costs of both jobs go along in proportion', () => {
    // Costs 4,000, of these 2,000 for both: a quarter, 500, leaves § 19 and reduces the exempt income
    const result = first({ ...job, 'costs:A': one({ training: e(4_000) }), 'abroad:A': one({ ...abroad, shared: e(2_000), costs: e(300) }) })
    expect(result.taxableIncome).toBe(e(45_000 - 3_500 - 36))
    expect(result.steps.find((s) => s.law === '§ 32b EStG')!.amount).toBe(e(15_000 - 800))
  })
  test('two states share one job', () => {
    const data: Data = { ...job, 'abroad:A': [{ id: 'a', values: { ...abroad, daysAbroad: 11 } }, { id: 'b', values: { employer: 'Muster GmbH', state: 'Italien', daysAbroad: 22, direct: e(600) } }] }
    // (60,000 - 600) x 11/220 = 2,970 and x 22/220 = 5,940 + 600
    expect(first(data).totalIncome).toBe(e(60_000 - 2_970 - 6_540 - 1_230))
  })
  test('§ 32b Abs. 1 Nr. 4 EStG: wages of an international organisation raise the rate only with a clause for it', () => {
    const office = { ...abroad, basis: 'organisation', certified: null, untaxed: e(30_000), direct: e(30_000), days: null, daysAbroad: null }
    const progression = (values: Values) => first({ ...job, 'abroad:A': one(values) }).steps.find((s) => s.law === '§ 32b EStG')?.amount
    expect(progression(office)).toBeUndefined()
    expect(progression({ ...office, reserve: true })).toBe(e(30_000))
    expect(first({ ...job, 'abroad:A': one(office) }).totalIncome).toBe(e(50_000 - 1_230))
  })
  test('without days everything stays taxable, with a note', () => {
    const result = first({ ...job, 'abroad:A': one({ employer: 'Muster GmbH', certified: e(10_000) }) })
    expect(result.totalIncome).toBe(e(60_000 - 1_230))
    expect(result.warnings.join()).toContain('Arbeitstage')
  })
  test('hints: § 10 Abs. 2 Satz 1 Nr. 1 EStG, insurance on exempt wages, not for the EU', () => {
    expect(texts({ ...job, 'abroad:A': one({ ...abroad, state: 'Brasilien' }) })).toContain('§ 10 Abs. 2')
    expect(texts({ ...job, 'abroad:A': one(abroad) })).not.toContain('§ 10 Abs. 2')
  })
  test('hints: § 50d Abs. 8 EStG, conditions of the Auslandstätigkeitserlass', () => {
    expect(texts({ ...job, 'abroad:A': one({ ...abroad, proof: false }) })).toContain('§ 50d Abs. 8 EStG')
    expect(texts({ ...job, 'abroad:A': one({ ...abroad, basis: 'decree', from: '2025-03-01', to: '2025-04-30', foreignRate: 5 }) })).toMatch(/drei Monate[^]*10 %/)
  })
})

describe('N-Gre and AUS', () => {
  const swiss = { employer: 'Muster AG', country: 'CH', currency: 'CHF', gross: e(100_000), withheld: e(5_000) }
  test('Swiss wages in francs at 106.50 euro, tax of 4.5 % counts like wage tax', () => {
    const result = first({ 'border:A': one(swiss) })
    expect(result.taxableIncome).toBe(e(106_500 - 1_230 - 36))
    // 4.5 % of 106,500 = 4,792.50, rounded up to a full euro (§ 36 Abs. 3 EStG)
    expect(result.withheld.incomeTax).toBe(e(4_793))
    expect(lineOf({ 'border:A': one(swiss) }, 'Anlage N-Gre', 'Steuerpflichtiger Lohn')).toEqual(['106.500,00', '23', '116'])
  })
  test('the rate of 2026 is not published: a note instead of a guess', () => {
    expect(first({ 'border:A': one(swiss) }, 2026).warnings.join()).toContain('Umrechnungskurs für 2026 fehlt')
    expect(first({ 'border:A': one({ ...swiss, rate: 105 }) }, 2026).taxableIncome).toBe(e(105_000 - 1_230 - 36))
  })
  test('hints: 60 nights in Switzerland, 45 days outside the zone in Austria', () => {
    expect(texts({ 'border:A': one({ ...swiss, awayDays: 61 }) })).toContain('60 Tage')
    expect(texts({ 'border:A': one({ ...swiss, awayDays: 60 }) })).not.toContain('60 Tage')
    expect(texts({ 'border:A': one({ country: 'AT', gross: e(50_000), awayDays: 46 }) })).toContain('45 Tage')
  })
  test('§ 34c EStG: credit up to the average rate, or deduction', () => {
    const rent = { rental: one({ owner: 'A', rent: e(40_036) }) }
    const abroad = { state: 'Italien', income: e(10_000), tax: e(5_000) }
    // Taxable 40,000: 7,320; 10,000 of it 1,830
    expect(first({ ...rent, 'foreignIncome:A': one(abroad) }).incomeTax).toBe(e(7_320 - 1_830))
    expect(first({ ...rent, 'foreignIncome:A': one({ ...abroad, treat: 'deduct' }) }).taxableIncome).toBe(e(35_000))
    expect(lineOf({ ...rent, 'foreignIncome:A': one(abroad) }, 'Anlage AUS', 'Gezahlte Steuer')).toEqual(['5.000,00', '12', '109'])
  })
})

describe('KAP-INV and KAP-BET', () => {
  test('Vorabpauschale of the year before, partial exemption, line by kind of fund', () => {
    const data = { 'fund:A': one({ name: 'Weltfonds', kind: 'equity', first: e(100_000), last: e(110_000) }) }
    // Return 2026: 1,771 for 2025; 70 % = 1,239.70, less 1,000 = 239.70 at 25 %
    expect(lineOf(data, 'Anlage KAP-INV', 'Vorabpauschale', 2026)).toEqual(['1.771,00', '9', '320'])
    const result = first(data, 2026)
    expect(result.steps.find((s) => s.law.startsWith('§§ 16, 18'))!.amount).toBe(e(1_239.7))
    // Return 2025: 1,603 for 2024
    expect(lineOf(data, 'Anlage KAP-INV', 'Vorabpauschale', 2025)![0]).toBe('1.603,00')
  })
  test('value and distributions of the year before come from last year’s return', () => {
    const investor = testClient(w.db, { name: 'Depot Muster', legalForm: 'privat' })
    const old: Data = { ...eva, 'fund:A': one({ name: 'Weltfonds', kind: 'equity', last: e(100_000), distributions: e(500) }) }
    w.db.insert('taxReturns', { clientId: investor.id, year: 2025, kind: 'est', status: 'working', data: JSON.stringify(old), createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' })
    const next = readerOf({ ...eva, 'fund:A': one({ name: 'Weltfonds', kind: 'equity', last: e(110_000) }) }, 2026, investor).list('fund', 'A')[0]!
    // 1.771 % of 100,000 less 500
    expect([next.money('first'), next.money('paidBefore'), next.money('advance')]).toEqual([e(100_000), e(500), e(1_271)])
  })
  test('bought in the year before: twelfths', () => {
    expect(lineOf({ 'fund:A': one({ kind: 'mixed', first: e(100_000), last: e(110_000), bought: '2025-04-15' }) }, 'Anlage KAP-INV', 'Vorabpauschale', 2026)).toEqual(['1.328,25', '10', '321'])
  })
  test('sale of units bought before 2018 and before 2009', () => {
    const sale = { name: 'Alt', kind: 'equity', bought: '2012-05-01', sold: '2025-06-01', price: e(20_000), cost: e(15_000), oldCost: e(12_000) }
    const step = (data: Data, law: string) => first(data).steps.find((s) => s.law.startsWith(law))?.amount
    expect(step({ 'fundSale:A': one(sale) }, '§§ 19')).toBe(e(3_500))
    expect(step({ 'fundSale:A': one(sale) }, '§ 56 Abs. 3')).toBe(e(3_000))
    expect(step({ 'fundSale:A': one({ ...sale, bought: '2008-05-01', oldCost: null }) }, '§ 56 Abs. 6 Satz 1')).toBe(-e(3_500))
    expect(lineOf({ 'fundSale:A': one(sale) }, 'Anlage KAP-INV', 'Gewinn oder Verlust')).toEqual(['5.000,00', '14', '330'])
  })
  test('KAP-BET joins the certificates of the banks', () => {
    // 6,000 - 1,000 = 5,000 at 25 %, less 1,500 withheld
    const data = { 'sharedCapital:A': one({ name: 'Erbengemeinschaft', income: e(6_000), stocks: e(2_000), tax: e(1_500) }) }
    const result = est(data).results[0]!
    expect(result.withheld.incomeTax).toBe(e(1_500))
    expect(result.steps.find((s) => s.law === '§ 20 Abs. 6 EStG')!.amount).toBe(e(6_000))
    expect(lineOf(data, 'Anlage KAP-BET', 'Kapitalertragsteuer')).toEqual(['1.500,00', '29', '290'])
    expect(lineOf(data, 'Anlage KAP-BET', 'Kapitalertragsteuer', 2026)).toEqual(['1.500,00', '26', '290'])
  })
})

describe('R-AV/bAV and R-AUS', () => {
  const old = { 'person:A': one({ firstName: 'Eva', birthDate: '1955-03-04' }) }
  const taxed = (values: Values) => first({ ...old, 'provisionPay:A': one({ payer: 'Kasse', amount: e(10_000), ...values }) }).totalIncome + e(102)
  test('§ 22 Nr. 5 EStG: every number of the notice', () => {
    expect(taxed({ kind: 'full' })).toBe(e(10_000))
    // Start 2015: 70 % (§ 22 Nr. 1 Satz 3 Buchst. a Doppelbuchst. aa EStG)
    expect(taxed({ kind: 'basic', start: '2015-04-01' })).toBe(e(7_000))
    // 60 years old: 22 %
    expect(taxed({ kind: 'life', start: '2015-04-01' })).toBe(e(2_200))
    // Ten full years from 1 April 2015 to 31 March 2025: 12 %
    expect(taxed({ kind: 'term', start: '2015-04-01', end: '2025-03-31' })).toBe(e(1_200))
    expect(taxed({ kind: 'lump', contributions: e(6_000), half: true })).toBe(e(2_000))
    // Start 2015: 24 %, at most 1,800, plus 540; 102 of its own, none of § 9a Satz 1 Nr. 3
    expect(taxed({ kind: 'fund', startYear: 2015 })).toBe(e(10_000 - 1_800 - 540 - 102 + 102))
  })
  test('§ 92a EStG: housing account spread to the 85th birthday', () => {
    // Born 4 March 1955, start 1 April 2022 at 67: 18 years
    const data = { ...old, 'housing:A': one({ account: e(36_000), start: '2022-04-01' }) }
    expect(first(data).totalIncome).toBe(e(2_000 - 102))
    expect(lineOf(data, 'Anlage R-AV / bAV', 'Verminderungsbetrag')).toEqual(['2.000,00', '21', '512'])
    expect(first({ ...old, 'housing:A': one({ kind: 'release', account: e(10_000) }) }).totalIncome).toBe(e(7_000 - 102))
  })
  test('foreign pension: taxed here, or exempt with progression', () => {
    const pension = { payer: 'PVA', country: 'Österreich', kind: 'statutory', amount: e(10_000), start: '2015-04-01', taxFree: e(3_000) }
    expect(first({ ...old, 'foreignPension:A': one(pension) }).totalIncome).toBe(e(7_000 - 102))
    const exempt = first({ ...old, 'foreignPension:A': one({ ...pension, taxed: 'there' }) })
    expect(exempt.totalIncome).toBe(0)
    expect(exempt.steps.find((s) => s.law === '§ 32b EStG')!.amount).toBe(e(7_000 - 102))
    expect(lineOf({ ...old, 'foreignPension:A': one(pension) }, 'Anlage R-AUS', 'Rente im Jahr')).toEqual(['10.000,00', '5', '351'])
  })
})

describe('V-FeWo, V-Sonstige, FW', () => {
  const flat = { owner: 'A', use: 'holiday', rent: e(12_000), interest: e(9_000), letOnly: e(1_000), daysOwn: 30, daysLet: 150, daysEmpty: 185 }
  test('BMF 8.10.2004: costs by days', () => {
    // Own use at any time: 150 of 180 days are 7,500, plus 1,000
    expect(first({ rental: one({ ...flat, ownUse: 'anytime' }) }).totalIncome).toBe(e(12_000 - 7_500 - 1_000))
    expect(first({ rental: one({ ...flat, ownUse: 'none', daysOwn: 0 }) }).totalIncome).toBe(e(2_000))
    expect(first({ rental: one({ ...flat, ownUse: 'anytime', forecast: 'negative' }) }).totalIncome).toBe(0)
    expect(lineOf({ rental: one({ ...flat, ownUse: 'anytime' }) }, 'Anlage V-FeWo', 'Tage vermietet', 2026)).toEqual(['150', '10', null])
  })
  test('hints: forecast needed with own use and from 25 % below the usual days', () => {
    expect(texts({ rental: one({ ...flat, ownUse: 'anytime' }) })).toContain('Prognose')
    expect(texts({ rental: one({ ...flat, ownUse: 'none', daysOwn: 0, usualDays: 200, averageDays: 150 }) })).toContain('25 %')
    expect(texts({ rental: one({ ...flat, ownUse: 'none', daysOwn: 0, usualDays: 200, averageDays: 151 }) })).not.toContain('25 %')
  })
  test('subletting stands on V-Sonstige', () => {
    const data = { 'otherRental:A': one({ name: 'Zimmer', kind: 'sublet', income: e(6_000), costs: e(4_500) }) }
    expect(first(data).totalIncome).toBe(e(1_500))
    expect(lineOf(data, 'Anlage V-Sonstige', 'Überschuss')).toEqual(['1.500,00', '31', '866'])
    expect(lineOf({ 'partnership:A': one({ kind: 'rent', profit: e(800) }) }, 'Anlage V-Sonstige', 'Anteil am Ergebnis')).toEqual(['800,00', '6', '856'])
  })
  test('§ 10f EStG: 9 % of the costs less grants, own share, ten years', () => {
    const house = { address: 'Marktplatz 1', completed: 2020, cost: e(120_000), grants: e(20_000), share: 50 }
    const data = { rental: one({ owner: 'A', rent: e(50_036) }), monument: one(house) }
    expect(first(data).taxableIncome).toBe(e(50_000 - 4_500))
    expect(first({ ...data, monument: one({ ...house, empty: true }) }).taxableIncome).toBe(e(50_000))
    expect(lineOf(data, 'Anlage FW', 'Abzug in diesem Jahr')).toEqual(['4.500,00', '12', '69'])
  })
})

describe('L, 13a and 34b', () => {
  test('§ 13a EStG over two fiscal years; the second one comes from last year', () => {
    const farmer = testClient(w.db, { name: 'Hof Muster', legalForm: 'privat' })
    const at = (hectares: number): Data => ({ ...eva, 'farm:A': one({ name: 'Hof', hectares }) })
    // 20 ha x 350 = 7,000 for 2025/26, half of it in each year
    w.db.insert('taxReturns', { clientId: farmer.id, year: 2025, kind: 'est', status: 'working', data: JSON.stringify(at(20)), createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' })
    const next = readerOf(at(10), 2026, farmer).list('farm', 'A')[0]!
    expect([next.money('ending'), next.money('endingShare'), next.money('beginning'), next.money('beginningShare')]).toEqual([e(7_000), e(3_500), e(3_500), e(1_750)])
    // 5,250 less the allowance of § 13 Abs. 3 EStG
    expect(estOutcome(readerOf(at(10), 2026, farmer), farmer, 2026).results[0]!.totalIncome).toBe(e(5_250 - 900))
  })
  test('special uses and limits', () => {
    const data: Data = { 'farm:A': one({ hectares: 10, year: 'calendar' }), 'farmUse:A': [{ id: 'a', values: { kind: 'asparagus', quantity: 0.2 } }, { id: 'b', values: { kind: 'wine', quantity: 0.7 } }] }
    // 3,500 + 2 x 1,000 - 900
    expect(first(data).totalIncome).toBe(e(4_600))
    expect(texts(data)).toContain('§ 13a EStG')
    expect(lineOf(data, 'Anlage L', 'Davon in diesem Kalenderjahr')).toEqual(['5.500,00', '10', '75'])
  })
  test('sale of the farm counts in full in the year it happens (§ 4a Abs. 2 Nr. 1 Satz 2, § 14 EStG)', () => {
    expect(first({ 'farm:A': one({ method: 'books', beginning: e(20_000), saleGain: e(50_000), saleTariff: 'none' }) }).sumOfIncome).toBe(e(60_000))
  })
  test('§ 34b EStG: example of H 34b.4 EStH with § 51 EStDV, half a fiscal year', () => {
    const storm = { income: e(24_000), flat: true, ordinary: 100, calamity: 500, hectares: 40 }
    const farm = { 'farm:A': one({ method: 'cash', year: 'calendar', beginning: e(80_000) }) }
    expect(lineOf({ ...farm, 'timber:A': one(storm) }, 'Anlage 34b', 'Einkünfte zum halben')).toEqual(['3.600,00', '41', '52'])
    expect(lineOf({ ...farm, 'timber:A': one({ ...storm, share: 50 }) }, 'Anlage 34b', 'Einkünfte zu einem Viertel')).toEqual(['2.700,00', '42', '51'])
    // 80,000 - 36 = 79,964: 22,672 = 28.3527 %. Rest 70,964: 18,892. 3,600 x 14.17635 % + 5,400 x 7.088175 % = 893.10
    expect([tariffTax(e(79_964), 2025), tariffTax(e(70_964), 2025)]).toEqual([e(22_672), e(18_892)])
    expect(first({ ...farm, 'timber:A': one(storm) }).incomeTax).toBe(e(18_892 + 893))
  })
})

describe('Mobilitätsprämie', () => {
  const data: Data = { 'job:A': one({ gross: e(12_500) }), 'commute:A': one({ days: 150, km: 40, car: true }) }
  test('§ 101 EStG on application, a tip without it', () => {
    expect(first({ ...data, 'mobility:A': one({ claimed: true }) }).balance.total).toBe(-e(113.4))
    expect(first(data).balance.total).toBe(0)
    expect(texts(data)).toContain('Mobilitätsprämie')
    expect(texts({ ...data, 'job:A': one({ gross: e(40_000) }) })).not.toContain('Mobilitätsprämie')
  })
})

describe('Steuerpflicht: ESt 1 C and § 1 Abs. 3 EStG', () => {
  const rent = { rental: one({ owner: 'A', rent: e(20_000) }) }
  test('switch to limited liability changes calculation and main form', () => {
    const data = { ...eva, ...rent, residence: one({ status: 'limited', country: 'Schweiz' }), donation: one({ amount: e(100) }) }
    // 20,000 - 100 + 12,096 = 31,996: 4,876
    expect(first(data).incomeTax).toBe(tariffTax(e(31_996), 2025))
    const titles = annexes(readerOf(data), 2025).map((v) => v.title)
    expect(titles).toContain('Hauptvordruck ESt 1 C')
    expect(titles).not.toContain('Hauptvordruck ESt 1 A')
    expect(lineOf(data, 'Hauptvordruck ESt 1 C', 'Vorname')).toEqual(['Eva', '8', null])
  })
  test('§ 50 Abs. 1 Satz 4 EStG: no advice on reliefs that do not apply', () => {
    const data: Data = {
      'job:A': one({ employer: 'Muster GmbH', gross: e(50_000), wageTax: e(9_000), health: e(4_000), church: e(500) }),
      'business:A': one({ name: 'Praxis', profit: e(90_000) }), child: one({ name: 'Ida', birthDate: '2000-05-01' }),
      household: one({ name: 'Maler', labour: e(9_000) }), donation: one({ amount: e(500) }),
    }
    const advice = ['Kirchensteuer fehlt', 'Basisrente', 'ist volljährig', 'Handwerkerlohn zählt']
    const full = texts(data)
    for (const text of advice) expect(full).toContain(text)
    const limited = texts({ ...data, residence: one({ status: 'limited' }) })
    for (const text of advice) expect(limited).not.toContain(text)
    expect(limited).toContain('Zuwendungsbestätigung')
  })
  test('spouses with limited liability are never assessed together', () => {
    const both = est({ ...rent, 'person:B': one({ firstName: 'Max' }), residence: one({ status: 'limited' }) })
    expect([both.joint, both.results.length]).toEqual([false, 2])
  })
  test('§ 1 Abs. 3 EStG: allowed up to 10 % or the basic allowance, otherwise limited', () => {
    const at = (foreign: number, more: Values = {}) => first({ ...rent, residence: one({ status: 'request', foreign: e(foreign), ...more }) })
    // Within 12,096: basic allowance, and the rate of the whole income (§ 32b Abs. 1 Nr. 5 EStG)
    const rate = Math.floor((tariffTax(e(19_964 + 12_096), 2025) / e(19_964 + 12_096)) * 1e6)
    expect(at(12_096).incomeTax).toBe(Math.floor((19_964 * rate) / 1e6) * 100)
    const refused = at(12_097)
    expect(refused.incomeTax).toBe(e(4_906))
    expect(refused.warnings.join()).toContain('§ 1 Abs. 3 EStG')
    // Half the price level: 6,048
    expect(at(6_049, { quarters: '2' }).warnings.join()).toContain('6.048 €')
    expect(at(6_049, { state: 'TR' }).warnings.join()).toContain('6.048 €')
    expect(at(6_049, { state: 'CH' }).incomeTax).toBe(at(6_049).incomeTax)
  })
  test('§ 1a EStG: splitting with a spouse abroad only within the EU', () => {
    const couple = (more: Values) => est({ ...rent, 'person:B': one({ firstName: 'Max' }), residence: one({ status: 'request', foreignSpouse: e(20_000), ...more }) })
    // Both together 20,000 abroad, at most 24,192
    expect(couple({ eu: true }).joint).toBe(true)
    expect(couple({}).joint).toBe(false)
  })
  test('moving during the year: income from abroad raises the rate (§ 32b Abs. 1 Nr. 2 EStG)', () => {
    const result = first({ ...rent, residence: one({ status: 'part', until: '2025-06-30', foreign: e(30_000) }) })
    expect(result.steps.find((s) => s.law === '§ 32b EStG')!.amount).toBe(e(30_000))
  })
})

describe('every field', () => {
  test('of the new annexes has its line on a field that exists', () => {
    const fields = new Set(allGroups(estForm).flatMap((g) => g.fields.map((f) => `${g.id}.${f.id}`)))
    expect(annexFields().filter((name) => !fields.has(name))).toEqual([])
    const annexIds = new Set(Object.keys(estForm.forms))
    expect(allGroups(estForm).flatMap((g) => [g.form, ...g.fields.map((f) => f.form ?? g.form)]).filter((id) => !annexIds.has(id))).toEqual([])
  })
  test('of the new annexes changes the result when the entry around it is filled in', () => {
    const base: Data = {
      ...eva, 'person:A': one({ firstName: 'Eva', birthDate: '1955-03-04' }), 'job:A': one({ employer: 'Muster GmbH', gross: e(60_000) }), 'costs:A': one({ training: e(5_000) }), 'bank:A': one({ income: e(20_000), tax: e(5_000) }), rental: one({ owner: 'A', rent: e(20_000), use: 'holiday', ownUse: 'anytime', daysOwn: 20, daysLet: 100, daysEmpty: 245, interest: e(3_000) }),
      'capital:A': one({ forwardStocks: e(1_100) }), residence: one({ foreign: e(1_000) }), 'abroad:A': one({ employer: 'Muster GmbH', days: 200, daysAbroad: 50, certified: e(5_000), untaxed: e(1_000), domestic: e(500), direct: e(400), extraordinary: e(5_000), costs: e(300), shared: e(1_000) }),
      'border:A': one({ country: 'CH', gross: e(50_000), taxFree: e(1_000), additions: e(500), extraordinary: e(2_000), withheld: e(2_000), pensionOwn: e(3_000), pensionEmployer: e(26_344), otherInsurance: e(500) }), 'foreignIncome:A': one({ state: 'Italien', income: e(3_000), tax: e(500) }),
      'farm:A': one({ hectares: 10, livestock: 30, timber: e(5_000), standing: e(2_000), replanting: e(500), specialGains: e(1_000), side: e(2_000), rents: e(700), interest: e(50), saleGain: e(9_000) }), 'timber:A': one({ income: e(5_000), standing: e(2_000), costs: e(1_000), ordinary: 50, calamity: 300, allowedCut: 100 }), 'otherRental:A': one({ kind: 'land', income: e(2_000), costs: e(300) }),
      'fund:A': one({ kind: 'equity', distributions: e(800), first: e(100_000), last: e(101_000), paidBefore: e(200) }), 'fundSale:A': one({ kind: 'equity', bought: '2012-01-01', price: e(9_000), cost: e(10_000), costs: e(50), advances: e(100), oldCost: e(8_000) }), 'fundAllowance:A': one({ certified: e(2_000), used: e(90_000) }),
      'sharedCapital:A': one({ income: e(3_000), stocks: e(1_000), lossOther: e(200), lossStocks: e(300), untaxed: e(1_000), untaxedStocks: e(400), tariff: e(500), tax: e(750), soli: e(41), church: e(10), foreign: e(30) }), 'provisionPay:A': one({ kind: 'basic', amount: e(9_000), start: '2020-05-01', taxFree: e(1_800) }), 'housing:A': one({ account: e(36_000), start: '2022-04-01' }), 'foreignPension:A': one({ kind: 'statutory', amount: e(4_000), start: '2020-05-01', taxFree: e(800) }), monument: one({ completed: 2020, cost: e(100_000), grants: e(5_000) }),
    }
    const outcome = (data: Data) => JSON.stringify(est(data).results.map((x) => [x.steps, x.balance]))
    // While the growth of a fund is the limit, distributions do not matter; a second one has grown enough.
    const bases = [base, { ...base, 'fund:A': one({ ...base['fund:A']![0]!.values, last: e(120_000) }) }]
    // gainFunds counts from 2027 (test/taxes/calc.test.ts).
    const known = new Set(['base', 'contributions', 'gainFunds'])
    const dead: string[] = []
    for (const g of allGroups(estForm).filter((x) => ['residence', 'abroad', 'border', 'foreignIncome', 'farm', 'timber', 'otherRental', 'fund', 'fundSale', 'fundAllowance', 'sharedCapital', 'provisionPay', 'housing', 'foreignPension', 'monument'].includes(x.id))) {
      for (const f of g.fields.filter((x) => x.type === 'money' && !x.info && !known.has(x.id) && x.id !== 'foreignSpouse')) {
        const key = groupKey(g, g.perPerson ? 'A' : null)
        const works = bases.some((from) => [e(100), -e(100)].some((step) => {
          const data = structuredClone(from)
          const values = data[key]![0]!.values
          values[f.id] = readerOf(from).list(g.id, g.perPerson ? 'A' : undefined)[0]!.money(f.id) + step
          return outcome(data) !== outcome(from)
        }))
        if (!works) dead.push(`${g.id}.${f.id}`)
      }
    }
    expect(dead).toEqual([])
  })
  test('expected documents name what the new entries need', () => {
    const r = readerOf({ ...eva, 'abroad:A': one({ state: 'Polen' }), 'border:A': one({ employer: 'Muster AG' }), 'fund:A': one({ name: 'Weltfonds' }), 'provisionPay:A': one({ payer: 'Kasse' }), monument: one({ address: 'Marktplatz 1' }) })
    const keys = expectedDocuments({ kind: 'est', year: 2025 }, household, r).map((d) => d.key)
    expect(keys).toEqual(expect.arrayContaining(['abroad:A:1', 'border:A:1', 'funds:A', 'provisionPay:A:1', 'monument:1']))
  })
})

describe('Anlage 34a', () => {
  const trade: Data = { 'business:A': [{ id: 'b', values: { name: 'Werk', kind: 'trade', profit: e(240_000) } }] }
  const annex = (values: Values): Data => ({ 'retained:A': [{ id: 'r', values: { name: 'Werk', ...values } }] })
  test('Beispiel 3 des BMF-Schreibens vom 12.3.2025: höchstens 233.647 €', () => {
    const data = { ...trade, ...annex({ profit: e(200_000), tradeTax: e(40_000), withdrawals: e(60_000), taxable: e(240_000), wanted: e(300_000) }) }
    const result = first(data)
    expect(result.retained[0]).toMatchObject({ limit: e(233_647), favoured: e(233_647) })
    expect(result.tariffTax).toBe(tariffTax(e(240_000 - 36 - 233_647), 2025) + Math.floor((233_647 * 28.25) / 100) * 100)
    expect(result.warnings.join()).toContain('über dem nicht entnommenen Gewinn')
    expect(lineOf(data, 'Anlage 34a', 'Entnahmen')).toEqual(['60.000,00', '12', '24'])
  })
  test('der offene Betrag kommt aus der Erklärung des Vorjahres und wird bei Entnahme mit 25 % besteuert', async () => {
    const client = testClient(w.db, { name: 'Werk, Udo', legalForm: 'privat' })
    const open = (year: number) => w.call('taxes.open', { clientId: client.id, year, kind: 'est' })
    const old = await open(2024)
    const fill = async (id: number, values: [string, string, Values][]) => {
      const changes = values.flatMap(([key, item, v]) => Object.entries(v).map(([field, value]) => ({ path: `${key}/${item}/${field}`, value })))
      await w.call('taxes.save', { clientId: client.id, id, changes })
    }
    const add = async (key: string) => (await w.call('taxes.addEntry', { clientId: client.id, id: old.id, key })).item as string
    const [business, annex34a, usa] = [await add('business:A'), await add('retained:A'), await add('thirdCountry:A')]
    await fill(old.id, [['business:A', business, { name: 'Werk', kind: 'trade', profit: e(300_036) }], ['retained:A', annex34a, { name: 'Werk', profit: e(300_036), taxable: e(300_036), wanted: e(60_000) }], ['thirdCountry:A', usa, { state: 'USA', kind: '6a', income: e(-2_000) }]])
    const { id } = await open(2025)
    await fill(id, [['business:A', business, { profit: e(8_000) }], ['retained:A', annex34a, { profit: e(8_000), withdrawals: e(50_000) }]])
    const { suggestions, outcome } = await w.call('taxes.return', { clientId: client.id, id })
    expect(suggestions[`retained:A/${annex34a}/before`]).toMatchObject({ value: e(42_117.75), source: 'Eigene Berechnung für 2024' })
    expect(suggestions[`thirdCountry:A/${usa}/before`].value).toBe(e(2_000))
    expect(outcome.steps.find((x: { label: string }) => x.label === 'Nachversteuerung nicht entnommener Gewinne').amount).toBe(e(10_500))
    expect(outcome.steps.find((x: { label: string }) => x.label.startsWith('Werk: nachversteuerungspflichtiger')).amount).toBe(e(117.75))
  })
  test('Gewinn, Entnahmen, Einlagen und Gewerbesteuer kommen aus der Bilanz des Betriebs', () => {
    const shop = testClient(w.db, { name: 'Bilanzbetrieb', legalForm: 'einzelunternehmen', profitMethod: 'bilanz', fiscalYearStart: '2025-01-01', tradeTaxRate: 400 })
    const own = shop.chart === 'skr03'
    const book = (date: string, account: string, amount: number, side: 'S' | 'H') => post(w.db, shop.id, [{ date, amount, side, account, contra: own ? '1200' : '1800', taxKey: '40' }])
    book('2025-05-02', own ? '8400' : '4400', e(100_000), 'H')
    book('2025-06-02', own ? '4320' : '7610', e(9_000), 'S')
    book('2025-07-02', own ? '1800' : '2100', e(30_000), 'S')
    book('2025-08-02', own ? '1890' : '2180', e(4_000), 'H')
    const entry = readerOf({ ...eva, ...annex({ client: shop.id }) }).list('retained', 'A')[0]!
    expect(['profit', 'tradeTax', 'withdrawals', 'deposits'].map((f) => entry.money(f))).toEqual([e(91_000), e(9_000), e(30_000), e(4_000)])
  })
})

describe('Verluste außerhalb von EU und EWR, § 2a EStG', () => {
  test('ein Ferienhaus in den USA mindert den Lohn nicht', () => {
    const job: Data = { 'job:A': one({ gross: e(60_000) }) }
    const loss: Data = { 'otherRental:A': one({ kind: 'other', income: e(2_000), costs: e(9_000) }), 'thirdCountry:A': one({ state: 'USA', kind: '6a', income: e(-7_000) }) }
    expect(first({ ...job, ...loss }).incomeTax).toBe(first(job).incomeTax)
    expect(first({ ...job, ...loss }).foreignLosses[0]).toMatchObject({ left: e(7_000) })
    expect(lineOf(loss, 'Anlage AUS', 'Ergebnis im Jahr')).toEqual(['-7.000,00', '31', null])
    expect(texts({ 'thirdCountry:A': one({ state: 'Österreich', income: e(-100) }) })).toContain('gehört zu EU oder EWR')
  })
})

describe('Steuerabzug nach § 50a EStG, § 50 Abs. 2 EStG', () => {
  const show = { payer: 'Festspiele', kind: 'show', income: e(20_000), costs: e(4_000), tax: e(3_000), soli: e(165) }
  const away = (values: Values = {}): Data => ({ residence: one({ status: 'limited', country: 'Italien', ...values }) })
  const file = (values: Values, home?: Values) => first({ ...away(home), 'withheld:A': one({ ...show, ...values }) })
  test('ohne Antrag ist die Steuer mit dem Abzug erledigt', () => {
    expect(file({})).toMatchObject({ sumOfIncome: 0, incomeTax: 0, balance: { total: 0 } })
  })
  test('auf Antrag für Staatsangehörige der EU: 16.000 € nach Kosten, der Abzug zählt', () => {
    // § 50 Abs. 1 Satz 2 EStG: the basic allowance is added to the taxable income
    const result = file({ how: 'request' }, { euNational: true })
    expect(result.taxableIncome).toBe(e(16_000))
    expect(result.tariffTax).toBe(tariffTax(e(16_000 + 12_096), 2025))
    expect(result.balance.total).toBe(result.incomeTax + result.soli - e(3_165))
    expect(lineOf({ ...away({ euNational: true }), 'withheld:A': one({ ...show, how: 'request' }) }, 'Hauptvordruck ESt 1 C', 'Einbehaltene Steuer')).toEqual(['3.000,00', '33', '147'])
  })
  test('nicht für Lizenzen und nicht ohne EU-Staatsangehörigkeit', () => {
    expect(file({ how: 'request', kind: 'rights' }, { euNational: true }).balance.total).toBe(0)
    const result = file({ how: 'request' })
    expect(result.balance.total).toBe(0)
    expect(result.warnings.join()).toContain('§ 50 Abs. 2 EStG')
  })
  test('neben Arbeitslohn erhöht das Erledigte den Steuersatz, beim Betrieb zählt nur der Abzug', () => {
    const wage: Data = { ...away(), 'job:A': one({ gross: e(40_000) }) }
    expect(first({ ...wage, 'withheld:A': one(show) }).incomeTax).toBeGreaterThan(first(wage).incomeTax)
    const shop: Data = { ...away(), 'business:A': one({ kind: 'trade', profit: e(30_000) }) }
    expect(first({ ...shop, 'withheld:A': one({ ...show, how: 'business' }) }).balance.total).toBe(first(shop).balance.total - e(3_165))
  })
})

describe('Tarifermäßigung für Land- und Forstwirte, § 32c EStG', () => {
  const farm: Data = { 'farm:A': one({ name: 'Hof', method: 'books', year: 'calendar', beginning: e(90_000) }) }
  const request: Data = { ...farm, 'farmAverage:A': one({ claimed: true, carryBack: true, farming2023: e(10_000), positive2023: e(10_000), taxable2023: e(9_964), farming2024: e(20_000), positive2024: e(20_000), taxable2024: e(19_964) }) }
  test('10.000, 20.000 und 90.000 €: 6.013 € weniger', () => {
    expect(first(farm).farm).toMatchObject({ income: e(90_000), reduction: 0 })
    expect(first(request).farm.reduction).toBe(e(6_013))
    expect(first(request).incomeTax).toBe(first(farm).incomeTax - e(6_013))
    expect(texts(farm)).toContain('§ 32c EStG')
  })
  test('nur 2025, und nicht mit Einkünften in einem einzigen Jahr', () => {
    expect(first(request, 2026).farm.reduction).toBe(0)
    expect(est(request, 2026).warnings.join()).toContain('nur mit der Erklärung für 2025')
    expect(est({ ...farm, 'farmAverage:A': one({ claimed: true }) }).warnings.join()).toContain('mindestens zwei der drei Jahre')
  })
  test('2024 kommt aus der eigenen Erklärung und wird mit dem Durchschnitt neu gerechnet', async () => {
    const client = testClient(w.db, { name: 'Hof, Anna', legalForm: 'privat' })
    const { id } = await w.call('taxes.open', { clientId: client.id, year: 2024, kind: 'est' })
    const { item } = await w.call('taxes.addEntry', { clientId: client.id, id, key: 'farm:A' })
    await w.call('taxes.save', { clientId: client.id, id, changes: Object.entries({ name: 'Hof', method: 'books', year: 'calendar', beginning: e(20_000) }).map(([field, value]) => ({ path: `farm:A/${item}/${field}`, value })) })
    const { farming2024: _f, positive2024: _p, taxable2024: _t, ...typed } = request['farmAverage:A']![0]!.values
    const reader = readerOf({ ...eva, ...farm, 'farmAverage:A': one(typed) }, 2025, client)
    const entry = reader.one('farmAverage', 'A')
    // 20,000 less 900 (§ 13 Abs. 3 EStG) less 36
    expect(entry.money('taxable2024')).toBe(e(19_064))
    expect(entry.money('part2024')).toBe(tariffTax(e(19_064), 2024))
    // With 40,000 the allowance of § 13 Abs. 3 is gone
    expect(entry.money('average2024')).toBe(tariffTax(e(39_964), 2024))
  })
})

// Hilfe zu den Formularen in Mein ELSTER, est_ufa_10 for 2025 and 2026
test('Zeilen, die nur die Hilfe von Mein ELSTER nennt', () => {
  const data: Data = { support: [{ id: 'u', values: { name: 'Mutter', paid: e(6_000), ownIncome: e(1_200), months: 12 } }], loss: one({ forward: e(5_000), back: e(1_000) }), 'costs:A': one({ household: e(4_000) }) }
  for (const year of [2025, 2026]) {
    expect(lineOf(data, 'Anlage Unterhalt', 'Gezahlt', year)).toEqual(['6.000,00', '15', null])
    expect(lineOf(data, 'Anlage Unterhalt', 'Eigene Einkünfte', year)).toEqual(['1.200,00', '31–40', null])
    expect(lineOf(data, 'Anlage N-Doppelte Haushaltsführung', 'Doppelte', year)).toEqual(['4.000,00', '13–34', null])
    expect(lineOf(data, 'Verlustabzug', 'Verlustvortrag', year)).toEqual(['5.000,00', '17', null])
    expect(lineOf(data, 'Verlustabzug', 'Verlustrücktrag', year)).toEqual(['1.000,00', null, null])
  }
  const csv = entriesCsv(annexes(readerOf({ ...eva, ...data }), 2025))
  expect(csv).toContain('"Anlage Sonstiges";"Verluste";"17"')
  expect(csv).toContain('"Verluste";"nicht bekannt";;"Verlustrücktrag aus Folgejahren"')
})
