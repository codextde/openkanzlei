import { beforeAll, describe, expect, test } from 'bun:test'
import { planDefaults } from '../../src/core/practice/plan.ts'
import { taxDuties } from '../../src/core/tax/legalForms.ts'
import { type LegalForm, legalForms } from '../../src/server/module.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { kindsFor } from '../../src/server/modules/taxes/returns.ts'
import { gewstForYear, kstForYear } from '../../src/server/modules/taxes/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const make = (legalForm: LegalForm, tradeTaxRate: number | null = null) => testClient(w.db, { name: `Mandant ${legalForm}`, legalForm, tradeTaxRate, fiscalYearStart: '2025-01-01' })
const e = (euro: number) => Math.round(euro * 100)

describe('Rechtsform und Steuer', () => {
  // A profit of 100.000 € in 2025 and a Hebesatz of 400 %, worked out by hand:
  // KSt 15 % of 100.000, after 5.000 of § 24 KStG of 95.000; surcharge 5,5 %.
  // GewSt 3,5 % of 100.000, 95.000 or 75.500 (Messbetrag in full euros), times four.
  type Row = [income: string | null, kst: number | null, soli: number | null, gewst: number | null, withoutRate: boolean, payout: number | null, allTrade: boolean, retained: boolean, option: boolean]
  const table: Record<LegalForm, Row> = {
    einzelunternehmen: ['est', null, null, 10_568, false, null, false, true, false],
    freiberufler: ['est', null, null, null, false, null, false, true, false],
    privat: ['est', null, null, null, false, null, false, false, false],
    gbr: ['fest', null, null, 10_568, false, null, false, true, true],
    ohg: ['fest', null, null, 10_568, false, null, false, true, true],
    kg: ['fest', null, null, 10_568, false, null, false, true, true],
    gmbh_co_kg: ['fest', null, null, 10_568, true, null, false, true, true],
    partg: ['fest', null, null, null, false, null, false, true, true],
    gmbh: ['kst', 15_000, 825, 14_000, true, 25, true, false, false],
    ug: ['kst', 15_000, 825, 14_000, true, 25, true, false, false],
    ag: ['kst', 15_000, 825, 14_000, true, 25, true, false, false],
    eg: ['kst', 15_000, 825, 14_000, true, 25, true, false, false],
    verein: ['kst', 14_250, 783.75, 13_300, true, 25, false, false, false],
    stiftung: ['kst', 14_250, 783.75, 13_300, true, 25, false, false, false],
    bga: ['kst', 14_250, 783.75, 13_300, false, 15, false, false, false],
    kommune: [null, null, null, null, false, null, false, false, false],
  }
  test('jede Rechtsform steht in der Tabelle', () => expect(Object.keys(table).sort()).toEqual(Object.keys(legalForms).sort()))

  for (const [form, [income, kst, soli, gewst, withoutRate, payout, allTrade, retained, option]] of Object.entries(table) as [LegalForm, Row][]) {
    test(form, () => {
      const c = make(form, 400)
      post(w.db, c.id, [{ date: '2025-06-30', amount: e(100_000), side: 'H', account: '8400', contra: '1200', taxKey: '40' }])
      const own = [income, gewst === null ? null : 'gewst'].filter((k) => k !== null)
      expect(kindsFor(w.db, c) as string[]).toEqual(own)
      expect(planDefaults({ ...c, vatMethod: 'none' }, false).returns as string[]).toEqual(own)
      const [body, trade] = [kstForYear(w.db, c.id, 2025), gewstForYear(w.db, c.id, 2025)]
      expect([body?.corporateTax ?? null, body?.soli ?? null, trade?.tax ?? null]).toEqual([kst, soli, gewst].map((n) => (n === null ? null : e(n))))
      expect(kindsFor(w.db, make(form)).includes('gewst')).toBe(withoutRate)
      const duties = taxDuties[form]
      expect<unknown[]>([duties.payout?.percent ?? null, duties.allTrade, duties.retained, duties.option]).toEqual([payout, allTrade, retained, option])
    })
  }
})

test('the board, the menu, the losses and the plan offer the same returns', async () => {
  // Without a rate a partnership or sole trader has no trade tax return here; a corporation always has one (§ 2 Abs. 2 GewStG),
  // a business of a public body only when it aims at profit (§ 2 Abs. 1 GewStDV), and then it has a rate.
  const expected = { einzelunternehmen: ['est'], gbr: ['fest'], gmbh: ['kst', 'gewst'], verein: ['kst', 'gewst'], stiftung: ['kst', 'gewst'], bga: ['kst'], kommune: [] } as const
  const clients = Object.keys(expected).map((form) => make(form as LegalForm))
  const board = await w.call('taxes.board', { year: 2025 })
  for (const c of clients) {
    const kinds: readonly string[] = expected[c.legalForm as keyof typeof expected]
    expect((await w.call('taxes.returns', { clientId: c.id })).kinds).toEqual([...kinds])
    expect(board.rows.filter((r: { clientId: number }) => r.clientId === c.id).map((r: { kind: string }) => r.kind)).toEqual([...kinds])
    expect((await w.call('taxes.losses', { clientId: c.id })).map((l: { kind: string }) => l.kind)).toEqual(kinds.filter((k) => k !== 'fest'))
  }
})

test('nobody can start an income tax return for a municipality', async () => {
  const town = make('kommune')
  await expect(w.call('taxes.open', { clientId: town.id, year: 2025, kind: 'est' })).rejects.toThrow('gibt es bei dieser Rechtsform nicht')
  await expect(w.call('taxes.startReturns', { year: 2025, items: [{ clientId: town.id, kind: 'est' }] })).rejects.toThrow('gibt es bei dieser Rechtsform nicht')
})

describe('§ 1a KStG: Personengesellschaft, die wie eine Kapitalgesellschaft besteuert wird', () => {
  test('ab dem Jahr der Option Körperschaftsteuer statt Feststellung, ohne Freibetrag bei der Gewerbesteuer', async () => {
    const c = testClient(w.db, { name: 'Holz Ulm KG', legalForm: 'kg', tradeTaxRate: 400, fiscalYearStart: '2025-01-01', registerNumber: 'HRA 12', registerCourt: 'Ulm' })
    addFiscalYear(w.db, c.id, '2026-01-01')
    for (const y of [2025, 2026]) post(w.db, c.id, [{ date: `${y}-06-30`, amount: e(100_000), side: 'H', account: '8400', contra: '1200', taxKey: '40' }])
    const { id } = await w.call('taxes.openRequest', { clientId: c.id, form: 'corporateOption', year: 2025 })
    const read = () => w.call('taxes.return', { clientId: c.id, id })
    expect((await read()).due).toBe('2025-11-30')
    expect((await read()).hints.filter((h: { level: string }) => h.level === 'wrong').map((h: { text: string }) => h.text)).toEqual(['Die Zustimmung der Gesellschafter fehlt.'])
    await w.call('taxes.save', { clientId: c.id, id, changes: [{ path: 'option/1/consent', value: true }] })
    expect(kstForYear(w.db, c.id, 2026)).toBeNull()
    await w.call('taxes.markFiled', { clientId: c.id, id, date: '2025-11-20', ticket: null })
    expect([kstForYear(w.db, c.id, 2025), gewstForYear(w.db, c.id, 2025)!.tax]).toEqual([null, e(10_568)])
    expect([kstForYear(w.db, c.id, 2026)!.corporateTax, gewstForYear(w.db, c.id, 2026)!.tax]).toEqual([e(15_000), e(14_000)])
    await expect(w.call('taxes.open', { clientId: c.id, year: 2026, kind: 'fest' })).rejects.toThrow('gibt es bei dieser Rechtsform nicht')
    await w.call('taxes.open', { clientId: c.id, year: 2026, kind: 'kst' })
    await w.call('taxes.open', { clientId: c.id, year: 2025, kind: 'fest' })
    const holders = [{ name: 'Eva Holz', street: '', city: '', numerator: 1, denominator: 1, church: false }]
    const pay = (paidOn: string) => w.call('taxes.previewDistribution', { clientId: c.id, profitYear: 2025, resolvedOn: paidOn, paidOn, amount: e(1_000), holders })
    expect((await pay('2026-05-10')).holders[0].capitalTax).toBe(e(250))
    await expect(pay('2025-12-10')).rejects.toThrow('nur bei Kapitalgesellschaften')
  })
})

describe('Ausschüttungen und Einkunftsart', () => {
  const holders = [{ name: 'Eva Holz', street: '', city: '', numerator: 1, denominator: 1, church: false }]
  const pay = (id: number) => w.call('taxes.previewDistribution', { clientId: id, profitYear: 2025, resolvedOn: '2026-05-10', paidOn: '2026-05-10', amount: e(1_000), holders })
  test('25 % bei GmbH, Genossenschaft und steuerpflichtiger Stiftung, keine bei Betrieb gewerblicher Art und Personen', async () => {
    for (const form of ['gmbh', 'eg', 'stiftung'] as const) expect((await pay(make(form).id)).holders[0].capitalTax).toBe(e(250))
    await expect(pay(make('bga').id)).rejects.toThrow('15 % Kapitalertragsteuer')
    for (const form of ['kg', 'einzelunternehmen'] as const) await expect(pay(make(form).id)).rejects.toThrow('nur bei Kapitalgesellschaften')
  })
  test('Gesellschaften ohne Gewerbesteuer: Vermietung, Landwirtschaft oder freier Beruf', async () => {
    const kind = async (id: number) => {
      const { id: row } = await w.call('taxes.open', { clientId: id, year: 2025, kind: 'fest' })
      return (await w.call('taxes.return', { clientId: id, id: row })).suggestions['result/1/kind'].value
    }
    const house = make('gbr')
    post(w.db, house.id, [{ date: '2025-06-30', amount: e(9_000), side: 'H', account: '8105', contra: '1200', taxKey: '40' }])
    const farm = make('gbr')
    await w.call('industry.activatePack', { clientId: farm.id, pack: 'farming' })
    expect([await kind(house.id), await kind(farm.id), await kind(make('partg').id), await kind(make('gmbh_co_kg').id)]).toEqual(['rent', 'farm', 'free', 'trade'])
  })
})
