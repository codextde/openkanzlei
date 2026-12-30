import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { addFiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { limitView } from '../../src/server/modules/industry/nonprofit/limits.ts'
import { savePackSettings } from '../../src/server/modules/industry/store.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { planBody } from '../../src/server/modules/taxes/bodyTax.ts'
import { gewstForYear, kstForYear, taxesOfFiscalYear } from '../../src/server/modules/taxes/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const e = (euro: number) => Math.round(euro * 100)
const book = (c: Client, year: number, rows: [account: string, euro: number, side: 'H' | 'S'][]) => post(w.db, c.id, rows.map(([account, euro, side]) => ({ date: `${year}-12-10`, amount: e(euro), side, account, contra: '1200', taxKey: '40' })))
const notice = { kind: 'freistellung', office: 'Ulm', taxNumber: '88/001/12345', date: '2024-07-01', period: '2021 bis 2023' }

async function body(overrides: Parameters<typeof testClient>[1] = {}, facts: object | null = notice): Promise<Client> {
  const c = testClient(w.db, { name: 'SV Ulm e.V.', legalForm: 'verein', profitMethod: 'euer', tradeTaxRate: 400, fiscalYearStart: '2025-01-01', ...overrides })
  addFiscalYear(w.db, c.id, '2026-01-01')
  await w.call('industry.activatePack', { clientId: c.id, pack: 'nonprofit' })
  savePackSettings(w.db, c.id, 'nonprofit', { purposes: 'des Sports', notice: facts })
  return c
}
/** Dues 30.000 €, rent 6.000 €, courses 8.000 € and a business with the given income and costs of 20.000 €. */
const year = (c: Client, y: number, income: number) => book(c, y, [['5000', 30_000, 'H'], ['5064', 24_000, 'S'], ['5021', 6_000, 'H'], ['5036', 8_000, 'H'], ['5045', income, 'H'], ['5095', 20_000, 'S']])
async function open(c: Client, y: number, kind = 'kst') {
  const { id } = await w.call('taxes.open', { clientId: c.id, year: y, kind })
  return { id, read: () => w.call('taxes.return', { clientId: c.id, id }), save: (values: Record<string, unknown>) => w.call('taxes.save', { clientId: c.id, id, changes: Object.entries(values).map(([path, value]) => ({ path, value })) }) }
}
const texts = (r: { hints: { level: string; text: string }[] }, level: string) => r.hints.filter((h) => h.level === level).map((h) => h.text).join(' ')

describe('Befreite Körperschaften, § 5 Abs. 1 Nr. 9 KStG, § 3 Nr. 6 GewStG', () => {
  test('bis zur Grenze des § 64 Abs. 3 AO bleibt alles frei, mit dem Betrag des Jahres', async () => {
    const c = await body()
    year(c, 2025, 45_000)
    year(c, 2026, 50_000)
    for (const y of [2025, 2026]) {
      expect(kstForYear(w.db, c.id, y)).toMatchObject({ taxableIncome: 0, corporateTax: 0, soli: 0, warnings: [] })
      expect(gewstForYear(w.db, c.id, y)).toMatchObject({ taxableIncome: 0, tax: 0 })
    }
    const r = await (await open(c, 2025)).read()
    expect([r.suggestions['legal/1/status'], r.suggestions['legal/1/noticeDate'].value, r.suggestions['legal/1/noticePeriod'].value]).toEqual([{ value: 'charity', source: 'Angaben zur Gemeinnützigkeit' }, '2024-07-01', '2021 bis 2023'])
    expect(r.outcome.steps.find((s: { law: string }) => s.law === '§ 64 Abs. 3 AO')).toMatchObject({ amount: -e(25_000) })
    expect(texts(r, 'wrong')).toBe('')
  })

  test('darüber zählt nur der Geschäftsbetrieb, nach 5.000 € Freibetrag, wie auf der Vereinsseite', async () => {
    const c = await body()
    year(c, 2025, 45_001)
    // 25.001 - 5.000 = 20.001: 15 % are 3.000, surcharge 165. Trade: 25.000 - 5.000 = 20.000, 700, times four.
    const [kst, gewst] = [kstForYear(w.db, c.id, 2025)!, gewstForYear(w.db, c.id, 2025)!]
    expect(kst).toMatchObject({ taxableIncome: e(20_001), corporateTax: e(3_000), soli: e(165) })
    expect(gewst).toMatchObject({ tradeIncome: e(25_001), taxableIncome: e(20_000), tax: e(2_800) })
    const page = limitView(w.db, c, fiscalYears(w.db, c.id).find((fy) => fy.end === '2025-12-31')!).business.tax
    expect([page.corporateTax, page.surcharge, page.tradeTax]).toEqual([kst.corporateTax, kst.soli, gewst.tax])
    // A payment of the tax out of the business does not change it, on neither page.
    const before = [kst.corporateTax, gewst.tax]
    book(c, 2025, [['2200', 1_000, 'S']])
    const entry = w.db.value<number>("SELECT max(id) FROM entries WHERE clientId = ?", [c.id])!
    await w.call('industry.npAssignEntries', { clientId: c.id, entryIds: [entry], target: 'geschaeft' })
    expect([kstForYear(w.db, c.id, 2025)!.corporateTax, gewstForYear(w.db, c.id, 2025)!.tax]).toEqual(before)
    const again = limitView(w.db, c, fiscalYears(w.db, c.id).find((fy) => fy.end === '2025-12-31')!).business.tax
    expect([again.corporateTax, again.tradeTax]).toEqual(before)
  })

  test('die Rückstellung und die Planung rechnen genauso', async () => {
    const c = await body()
    year(c, 2025, 40_000)
    const fy = fiscalYears(w.db, c.id).find((x) => x.end === '2025-12-31')!
    expect(taxesOfFiscalYear(w.db, c.id, fy)).toMatchObject({ kst: { corporateTax: 0, soli: 0 }, gewst: { tax: 0 } })
    const { plans } = await w.call('taxes.plan', { clientId: c.id, year: 2025 })
    expect(plans.map((p: { tax: string; expected: { main: number } }) => [p.tax, p.expected.main])).toEqual([['kst', 0], ['gewst', 0]])
    const over = await body()
    year(over, 2025, 45_001)
    expect((await w.call('taxes.plan', { clientId: over.id, year: 2025 })).plans.map((p: { expected: { main: number } }) => p.expected.main)).toEqual([e(3_000), e(2_800)])
  })

  test('die Planung rechnet Monat für Monat weiter, den laufenden Monat nur einmal', async () => {
    const c = await body()
    const fair = (y: number, months: number[], euro: number) => post(w.db, c.id, months.flatMap((m) => [{ date: `${y}-${String(m).padStart(2, '0')}-10`, amount: e(euro), side: 'H' as const, account: '5045', contra: '1200', taxKey: '40' }, { date: `${y}-${String(m).padStart(2, '0')}-11`, amount: e(1_000), side: 'S' as const, account: '5095', contra: '1200', taxKey: '40' }]))
    const all = Array.from({ length: 12 }, (_, i) => i + 1)
    fair(2025, all, 3_000)
    fair(2025, [12], 6_000)
    fair(2026, all.slice(0, 11), 4_000)
    // Half of December is booked already.
    fair(2026, [12], 2_000)
    const months = all.map((m) => `2026-${String(m).padStart(2, '0')}`)
    // Eleven months of 4.000, then December like last year (9.000) or like the average (4.000); costs of 1.000 for each fair.
    expect(planBody(w.db, c, 2026, { until: '2026-11', months, method: 'lastYear' })).toMatchObject({ income: e(53_000), profit: e(40_000) })
    expect(planBody(w.db, c, 2026, { until: '2026-11', months, method: 'average' })).toMatchObject({ income: e(48_000), profit: e(36_000) })
    expect(planBody(w.db, c, 2026, { until: '2026-12', months, method: 'year' })).toMatchObject({ income: e(46_000), profit: e(34_000) })
  })

  test('ohne Bescheid fragt die Seite und rechnet sichtbar ohne Befreiung', async () => {
    const c = await body({}, null)
    year(c, 2025, 40_000)
    const kst = await open(c, 2025)
    const r = await kst.read()
    expect(r.suggestions['legal/1/status']).toBeUndefined()
    expect(texts(r, 'wrong')).toContain('Ist die Körperschaft gemeinnützig?')
    expect(kstForYear(w.db, c.id, 2025)!.warnings[0]).toContain('Steuerpflicht offen')
    expect(gewstForYear(w.db, c.id, 2025)!.warnings[0]).toContain('Steuerpflicht offen')
    // Answered with a notice, it is exempt, and next year knows it too.
    await kst.save({ 'legal/1/status': 'charity', 'legal/1/notice': 'freistellung', 'legal/1/noticeDate': '2024-07-01', 'legal/1/noticePeriod': '2021 bis 2023' })
    expect(texts(await kst.read(), 'wrong')).toBe('')
    expect([kstForYear(w.db, c.id, 2025)!.corporateTax, gewstForYear(w.db, c.id, 2025)!.tax]).toEqual([0, 0])
    expect((await (await open(c, 2026)).read()).suggestions['legal/1/status']).toEqual({ value: 'charity', source: 'Körperschaftsteuer 2025' })
  })

  test('ein Bescheid, der das Jahr nicht belegt, genügt nicht', async () => {
    const c = await body({}, { ...notice, date: '2019-03-01', period: '2016 bis 2018' })
    year(c, 2025, 40_000)
    const r = await (await open(c, 2025)).read()
    expect(texts(r, 'wrong')).toContain('Der Bescheid vom 01.03.2019 für 2016 bis 2018 belegt die Befreiung für 2025 nicht')
    const statutes = await body({}, { ...notice, kind: 'satzung', date: '2025-02-01', period: null })
    year(statutes, 2025, 40_000)
    expect(kstForYear(w.db, statutes.id, 2025)!.corporateTax).toBe(0)
  })

  test('gGmbH: kein Freibetrag bei der Körperschaftsteuer, 5.000 € bei der Gewerbesteuer', async () => {
    const c = await body({ name: 'Kultur Ulm gGmbH', legalForm: 'gmbh', profitMethod: 'bilanz' })
    year(c, 2025, 45_001)
    expect(kstForYear(w.db, c.id, 2025)).toMatchObject({ taxableIncome: e(25_001), corporateTax: e(3_750) })
    expect(gewstForYear(w.db, c.id, 2025)!.tax).toBe(e(2_800))
    const asked = testClient(w.db, { name: 'Jugend Ulm gGmbH', fiscalYearStart: '2025-01-01' })
    expect(texts(await (await open(asked, 2025)).read(), 'wrong')).toContain('gemeinnützig')
    const plain = testClient(w.db, { name: 'Handel Ulm GmbH', fiscalYearStart: '2025-01-01' })
    expect(texts(await (await open(plain, 2025)).read(), 'wrong')).not.toContain('Steuerpflicht')
  })
})

describe('Steuerpflichtige Vereine, Stiftungen und Genossenschaften', () => {
  test('ideeller Bereich ohne Einkommen, Vermögensverwaltung ohne Gewerbesteuer', async () => {
    const c = await body({}, null)
    year(c, 2025, 40_000)
    const kst = await open(c, 2025)
    await kst.save({ 'legal/1/status': 'taxable' })
    // Rent 6.000, courses 8.000 and business 20.000, less 5.000: 29.000. Trade tax without the rent: 28.000 - 5.000.
    expect(kstForYear(w.db, c.id, 2025)).toMatchObject({ taxableIncome: e(29_000), corporateTax: e(4_350), warnings: [] })
    expect(gewstForYear(w.db, c.id, 2025)).toMatchObject({ tradeIncome: e(28_000), taxableIncome: e(23_000), tax: e(3_220) })
    expect((await (await open(c, 2026)).read()).suggestions['legal/1/status']).toEqual({ value: 'taxable', source: 'Körperschaftsteuer 2025' })
  })

  test('Stiftung mit den Konten der Stiftungsbuchhaltung', async () => {
    const c = testClient(w.db, { name: 'Familienstiftung Ulm', legalForm: 'stiftung', vatMethod: 'none', vatPeriod: 'none', fiscalYearStart: '2025-01-01' })
    await w.call('industry.activatePack', { clientId: c.id, pack: 'church' })
    book(c, 2025, [['5422', 30_000, 'H'], ['5428', 1_000, 'S'], ['5426', 12_000, 'S'], ['5427', 500, 'S']])
    await (await open(c, 2025)).save({ 'legal/1/status': 'taxable' })
    // Grants under the statutes are not deductible: 28.500 less 5.000. The costs of the office are no loss of a business.
    expect(kstForYear(w.db, c.id, 2025)!.taxableIncome).toBe(e(23_500))
    expect(gewstForYear(w.db, c.id, 2025)).toMatchObject({ tradeIncome: 0, lossForward: 0, warnings: [] })
  })

  test('Genossenschaft: Rückvergütung nach § 22 KStG, 15.000 € nach § 25 KStG, sonst kein Freibetrag', async () => {
    const c = testClient(w.db, { name: 'Obst Ulm eG', legalForm: 'eg', tradeTaxRate: 400, fiscalYearStart: '2025-01-01' })
    book(c, 2025, [['8400', 100_000, 'H'], ['4900', 55_000, 'S']])
    const kst = await open(c, 2025)
    expect(kstForYear(w.db, c.id, 2025)!.taxableIncome).toBe(e(45_000))
    await kst.save({ 'legal/1/refunds': e(55_000) })
    expect(texts(await kst.read(), 'wrong')).toContain('§ 22')
    await kst.save({ 'legal/1/memberShare': 60, 'legal/1/sideProfit': e(20_000) })
    expect(kstForYear(w.db, c.id, 2025)!.taxableIncome).toBe(e(52_000))
    await kst.save({ 'legal/1/farming': true })
    expect(kstForYear(w.db, c.id, 2025)!.taxableIncome).toBe(e(37_000))
  })
})
