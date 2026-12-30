import { beforeAll, describe, expect, test } from 'bun:test'
import { planDefaults } from '../../src/core/practice/plan.ts'
import { type Client, type LegalForm, legalForms } from '../../src/server/module.ts'
import { addFiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { plannedFor } from '../../src/server/modules/practice/plan.ts'
import { gewstForYear, taxesOfFiscalYear } from '../../src/server/modules/taxes/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const e = (euro: number) => Math.round(euro * 100)
const make = (legalForm: LegalForm, more: NonNullable<Parameters<typeof testClient>[1]> = {}) => testClient(w.db, { name: `Mandant ${legalForm}`, legalForm, tradeTaxRate: 400, vatMethod: 'none', vatPeriod: 'none', profitMethod: 'euer', fiscalYearStart: '2025-01-01', ...more })
const sale = (c: Client, date: string, euro: number, account = '8200') => post(w.db, c.id, [{ date, amount: e(euro), side: 'H', account, contra: '1200' }])
const pack = (c: Client) => w.call('industry.activatePack', { clientId: c.id, pack: 'farming' })
const set = (c: Client, kind: string | null, homeOffice: string | null = null) => w.call('taxes.saveIncome', { clientId: c.id, kind, homeOffice })
const open = async (c: Client, kind: string, year = 2025) => {
  const { id } = await w.call('taxes.open', { clientId: c.id, year, kind })
  return w.call('taxes.return', { clientId: c.id, id })
}
const kinds = async (c: Client) => (await w.call('taxes.returns', { clientId: c.id })).kinds
const texts = (r: { hints: { text: string }[] }) => r.hints.map((h) => h.text)

describe('Einkunftsart nach Rechtsform, Branche, Büchern und Festlegung (§ 2 Abs. 1 EStG)', () => {
  // How the client is set up, what the books say, the returns with a Hebesatz of 400 %, and what the return calls it.
  type Case = [form: LegalForm, setup: 'pack' | 'rents' | 'none' | 'farm' | 'rent' | 'capital' | 'free' | 'trade', kind: string | null, returns: string[]]
  const cases: Case[] = [
    ['einzelunternehmen', 'none', 'trade', ['est', 'gewst']], ['einzelunternehmen', 'pack', 'farm', ['est']], ['einzelunternehmen', 'rents', 'rent', ['est']], ['einzelunternehmen', 'farm', 'farm', ['est']], ['einzelunternehmen', 'rent', 'rent', ['est']], ['einzelunternehmen', 'capital', 'capital', ['est']], ['einzelunternehmen', 'free', 'free', ['est']],
    ['freiberufler', 'none', 'free', ['est']],
    ['gbr', 'none', 'trade', ['fest', 'gewst']], ['gbr', 'pack', 'farm', ['fest']], ['gbr', 'rents', 'rent', ['fest']], ['gbr', 'capital', 'capital', ['fest']], ['gbr', 'free', 'free', ['fest']],
    ['ohg', 'none', 'trade', ['fest', 'gewst']], ['ohg', 'pack', 'farm', ['fest']], ['ohg', 'rent', 'rent', ['fest']],
    ['kg', 'none', 'trade', ['fest', 'gewst']], ['kg', 'pack', 'farm', ['fest']], ['kg', 'rents', 'rent', ['fest']],
    // Trade by its form alone, unless a limited partner who is a person manages it (§ 15 Abs. 3 Nr. 2 EStG).
    ['gmbh_co_kg', 'pack', 'trade', ['fest', 'gewst']], ['gmbh_co_kg', 'rents', 'trade', ['fest', 'gewst']], ['gmbh_co_kg', 'farm', 'farm', ['fest']], ['gmbh_co_kg', 'rent', 'rent', ['fest']],
    ['partg', 'none', 'free', ['fest']],
    // § 8 Abs. 2 KStG: whatever a company does is trade.
    ['gmbh', 'pack', null, ['kst', 'gewst']], ['ug', 'rents', null, ['kst', 'gewst']], ['ag', 'none', null, ['kst', 'gewst']], ['eg', 'pack', null, ['kst', 'gewst']],
    ['verein', 'none', null, ['kst', 'gewst']], ['stiftung', 'none', null, ['kst', 'gewst']], ['bga', 'none', null, ['kst', 'gewst']], ['kommune', 'none', null, []], ['privat', 'none', null, ['est']],
  ]
  test('jede Rechtsform kommt vor', () => expect([...new Set(cases.map(([form]) => form))].sort()).toEqual(Object.keys(legalForms).sort() as LegalForm[]))
  for (const [form, setup, kind, returns] of cases) {
    test(`${form}, ${setup}`, async () => {
      const c = make(form)
      if (setup === 'pack') await pack(c)
      else if (setup === 'rents') sale(c, '2025-05-05', 20_000, '8105')
      else if (setup !== 'none') await set(c, setup)
      const income = await w.call('taxes.income', { clientId: c.id })
      expect([income?.kind ?? null, (await kinds(c)) as string[]]).toEqual([kind, returns])
      expect(gewstForYear(w.db, c.id, 2025) !== null).toBe(returns.includes('gewst'))
      expect(taxesOfFiscalYear(w.db, c.id, fiscalYears(w.db, c.id)[0]!).gewst !== null).toBe(returns.includes('gewst'))
    })
  }
  test('wählen lässt sich nur, was die Rechtsform zulässt', async () => {
    for (const form of ['gmbh', 'freiberufler', 'verein'] as const) await expect(set(make(form), 'farm')).rejects.toThrow('nicht frei wählbar')
    const c = make('einzelunternehmen')
    await pack(c)
    await set(c, 'trade')
    expect(await kinds(c)).toEqual(['est', 'gewst'])
    await set(c, null)
    expect(await kinds(c)).toEqual(['est'])
    await expect(open(c, 'gewst')).rejects.toThrow('Die Einkünfte sind Land- und Forstwirtschaft (§ 13 EStG).')
  })
  test('GbR mit Verkäufen neben der Landwirtschaft: bis 3 % und 24.500 € unschädlich, darüber alles Gewerbe (§ 15 Abs. 3 Nr. 1 EStG)', async () => {
    const c = make('gbr')
    await pack(c)
    sale(c, '2025-08-01', 97_000, '6110')
    sale(c, '2025-08-02', 3_000, '8200')
    expect((await w.call('taxes.income', { clientId: c.id })).kind).toBe('farm')
    sale(c, '2025-08-03', 1_000, '8200')
    expect((await w.call('taxes.income', { clientId: c.id })).kind).toBe('trade')
  })
})

describe('Landwirtschaft eines Einzelnen (§§ 4a, 13 EStG)', () => {
  /** July to June, 30.000 € and 20.000 € of profit: 15.000 € and 10.000 € in 2025. */
  const farmer = async (more: Parameters<typeof make>[1] = {}) => {
    const c = make('einzelunternehmen', { name: 'Hof Lindner', fiscalYearStart: '2024-07-01', ...more })
    addFiscalYear(w.db, c.id, '2025-07-01')
    await pack(c)
    sale(c, '2024-09-10', 30_000, '6110')
    sale(c, '2025-09-10', 20_000, '6110')
    return c
  }
  test('Anlage L mit beiden Wirtschaftsjahren, Freibetrag § 13 Abs. 3, keine Gewerbesteuer', async () => {
    const c = await farmer()
    const r = await open(c, 'est')
    expect(r.data['business:A']).toBeUndefined()
    const farm = (field: string) => r.suggestions[`farm:A/own/${field}`]?.value
    expect(['method', 'year', 'ending', 'endingShare', 'beginning', 'beginningShare'].map(farm)).toEqual(['cash', 'july', e(30_000), e(15_000), e(20_000), e(10_000)])
    const step = (law: string) => r.outcome.steps.find((s: { law: string }) => s.law.startsWith(law))?.amount
    expect(step('§ 13 Abs. 3')).toBe(-e(900))
    expect(r.outcome.est.totalIncome).toBe(e(24_100))
    expect(r.outcome.steps.some((s: { law: string }) => s.law.startsWith('§ 35 '))).toBe(false)
    expect(r.lines['farm:A/own/beginningShare'].line).toBe('8')
    // § 149 Abs. 2 Satz 2, Abs. 3 AO: with an adviser 31 July of the second year after.
    expect(r.due).toBe('2027-07-31'.replace('07-31', '08-02'))
    expect([gewstForYear(w.db, c.id, 2025), await kinds(c)]).toEqual([null, ['est']])
    expect(texts(r).some((t) => t.includes('§ 32c'))).toBe(true)
  })
  test('2026 zählt das neue Wirtschaftsjahr zur Hälfte; ohne es sagt die Seite, dass es fehlt', async () => {
    const c = await farmer()
    const r = await open(c, 'est', 2026)
    expect(r.suggestions['farm:A/own/endingShare'].value).toBe(e(10_000))
    expect(texts(r).some((t) => t.includes('Für 2026 fehlt ein Wirtschaftsjahr'))).toBe(true)
  })
  test('Fristenplan ohne Gewerbesteuer', async () => {
    const c = await farmer()
    expect(plannedFor(w.db, c, 2027).filter((d) => d.kind === 'return' || d.kind === 'payment').map((d) => d.ref.split(':')[2]!).filter((k) => k === 'gewst')).toEqual([])
    expect(planDefaults({ ...c, tradeTaxRate: null }, false).tradeTax).toBe(false)
  })
  test('Vorauszahlungen: Eine Ernte im neuen Wirtschaftsjahr wird nicht auf zwölf Monate hochgerechnet', async () => {
    const c = await farmer({ name: 'Hof Plan' })
    addFiscalYear(w.db, c.id, '2026-07-01')
    sale(c, '2026-08-20', 9_000, '6110')
    await open(c, 'est', 2026)
    const { plans } = await w.call('taxes.plan', { clientId: c.id, year: 2026 })
    expect(plans.map((p: { tax: string }) => p.tax)).toEqual(['est'])
    // The year 2025/26 with 20.000 € stands for both halves.
    expect(plans[0].basis[0]).toEqual(['Gewinn Hof Plan, Anteile zweier Wirtschaftsjahre', e(20_000)])
  })
  test('Durchschnittssätze kommen aus der Branche', async () => {
    const c = await farmer()
    for (const fy of fiscalYears(w.db, c.id)) await w.call('industry.farmSaveAverage', { clientId: c.id, fiscalYearId: fy.id, method: 'average', manual: { wood: 0, standingWood: 0, replanting: 0, services: 0, gains: 0, rent: e(1_200), capital: 0, fishing: 0, bees: 0, sheep: 0, profit: null } })
    await w.call('industry.farmSaveParcel', { clientId: c.id, parcel: { name: 'Acker', municipality: null, district: null, field: null, parcel: null, area: 10, use: 'arable', held: 'own', partner: null, rent: null, from: '2020-07-01', until: null, notes: null } })
    const r = await open(c, 'est')
    // 10 ha at 350 € and 1.200 € of rent, half of each year.
    expect(['method', 'hectares', 'ending', 'beginningShare'].map((f) => r.suggestions[`farm:A/own/${f}`]?.value)).toEqual(['flat', 10, e(4_700), e(2_350)])
    expect(r.outcome.est.totalIncome).toBe(e(3_800))
  })
  test('Laden und Landwirtschaft in denselben Büchern: § 13 für den Hof, § 15 mit Gewerbesteuer für den Rest', async () => {
    const c = make('einzelunternehmen', { name: 'Hofladen Schmitt' })
    await pack(c)
    sale(c, '2025-06-01', 60_000)
    sale(c, '2025-06-02', 20_000, '6110')
    const [fy] = fiscalYears(w.db, c.id)
    await w.call('industry.farmSaveAverage', { clientId: c.id, fiscalYearId: fy!.id, method: 'alone', manual: { wood: 0, standingWood: 0, replanting: 0, services: 0, gains: 0, rent: 0, capital: 0, fishing: 0, bees: 0, sheep: 0, profit: null } })
    const r = await open(c, 'est')
    expect([r.suggestions['business:A/own/profit'].value, r.suggestions['farm:A/own/beginningShare'].value]).toEqual([e(60_000), e(20_000)])
    // (60.000 - 24.500) at 3,5 % is 1.242 in full euros, at 400 %
    expect(gewstForYear(w.db, c.id, 2025)!.tax).toBe(e(4_968))
    expect(r.suggestions['business:A/own/paid'].value).toBe(e(4_968))
  })
  test('ein alter Eintrag als Gewerbe fällt auf', async () => {
    const c = await farmer()
    const r = await open(c, 'est')
    const { item } = await w.call('taxes.addEntry', { clientId: c.id, id: r.id, key: 'business:A' })
    await w.call('taxes.save', { clientId: c.id, id: r.id, changes: [{ path: `business:A/${item}/client`, value: c.id }, { path: `business:A/${item}/kind`, value: 'trade' }] })
    expect(texts(await w.call('taxes.return', { clientId: c.id, id: r.id })).some((t) => t.startsWith('Hof Lindner: Die Einkünfte sind Land- und Forstwirtschaft (§ 13 EStG)'))).toBe(true)
  })
  test('Gesellschaft: Feststellung nach § 13 für das Kalenderjahr', async () => {
    const c = await farmer({ legalForm: 'gbr', name: 'Hof GbR' })
    const r = await open(c, 'fest')
    expect(['kind', 'profit', 'ending', 'beginning'].map((f) => r.suggestions[`result/1/${f}`]?.value)).toEqual(['farm', e(25_000), e(15_000), e(10_000)])
  })
})

describe('Vermögensverwaltung (§§ 20, 21 EStG)', () => {
  test('Mieten eines Einzelnen gehen in die Anlage V, Zinsen in die Anlage KAP', async () => {
    const house = make('einzelunternehmen', { name: 'Haus Ott' })
    sale(house, '2025-04-01', 12_000, '8105')
    post(w.db, house.id, [{ date: '2025-04-02', amount: e(2_000), side: 'S', account: '4980', contra: '1200' }])
    const r = await open(house, 'est')
    expect(['income', 'costs', 'result'].map((f) => r.suggestions[`otherRental:A/own/${f}`]?.value)).toEqual([e(12_000), e(2_000), e(10_000)])
    expect(r.outcome.est.totalIncome).toBe(e(10_000))
    const money = make('einzelunternehmen', { name: 'Geld Ott' })
    sale(money, '2025-04-01', 5_000, '2650')
    await set(money, 'capital')
    expect((await open(money, 'est')).suggestions['bank:A/own/income'].value).toBe(e(5_000))
  })
})

describe('Gesonderte Feststellung für eine Person (§ 180 Abs. 1 Satz 1 Nr. 2 Buchst. b AO)', () => {
  test('Einzelunternehmen, freier Beruf und Landwirtschaft können sie abgeben, Vermietung nicht', async () => {
    const shop = make('einzelunternehmen', { name: 'Laden Ott', contact: 'Ina Ott' })
    sale(shop, '2025-06-01', 60_000)
    expect((await w.call('taxes.returns', { clientId: shop.id })).also).toEqual(['fest'])
    const r = await open(shop, 'fest')
    expect(['kind', 'profit'].map((f) => r.suggestions[`result/1/${f}`].value)).toEqual(['trade', e(60_000)])
    expect(['base', 'paid'].map((f) => r.suggestions[`trade/1/${f}`].value)).toEqual([e(1_242), e(4_968)])
    expect([r.outcome.partners, r.outcome.incomes]).toEqual([[], [{ kind: 'trade', amount: e(60_000) }]])
    expect(texts(r).some((t) => t.includes('mindestens zwei Beteiligte'))).toBe(false)
    const doctor = make('freiberufler')
    sale(doctor, '2025-06-01', 80_000)
    expect((await open(doctor, 'fest')).suggestions['result/1/kind'].value).toBe('free')
    const house = make('einzelunternehmen')
    await set(house, 'rent')
    await expect(open(house, 'fest')).rejects.toThrow('Die Erklärung „Gesonderte Feststellung“ gibt es')
    await expect(open(make('gmbh'), 'fest')).rejects.toThrow('gibt es bei dieser Rechtsform nicht')
  })
  test('ESt 1 D mit den Zeilen des Jahres; die Einkommensteuer übernimmt den festgestellten Gewinn', async () => {
    const c = make('einzelunternehmen', { name: 'Werk Ott', taxOffice: '2801', taxNumber: '28123/45678' })
    sale(c, '2025-06-01', 60_000)
    const r = await open(c, 'fest')
    await w.call('taxes.save', { clientId: c.id, id: r.id, changes: [{ path: 'owner/1/office', value: 'Stuttgart I' }, { path: 'result/1/profit', value: e(61_000) }, { path: 'credits/1/donations', value: e(200) }] })
    const now = await w.call('taxes.return', { clientId: c.id, id: r.id })
    expect([now.lines['owner/1/office'].line, now.lines['credits/1/donations'].line]).toEqual(['24', '3–8'])
    const est = await open(c, 'est')
    const own = (f: string) => est.suggestions[`business:A/own/${f}`]?.value
    expect([own('profit'), own('assessed'), own('taxNumber')]).toEqual([e(61_000), true, '28123/45678'])
    expect([est.lines['business:A/own/profit'].line, est.lines['business:A/own/taxNumber'].line]).toEqual(['13', '13'])
    const file = await (await w.fetch(`taxes/${c.id}/${r.id}/entry-aid.csv`)).text()
    expect(file).toContain('Hauptvordruck ESt 1 D')
  })
  test('verschiedene Finanzämter: Hinweis und fällige Erklärung', async () => {
    const c = make('einzelunternehmen', { name: 'Atelier Ott', taxOffice: '2801' })
    sale(c, '2025-06-01', 60_000)
    expect(await kinds(c)).toEqual(['est', 'gewst'])
    await set(c, null, '2884')
    expect(await kinds(c)).toEqual(['est', 'gewst', 'fest'])
    expect((await w.call('taxes.board', { year: 2025 })).rows.filter((x: { clientId: number }) => x.clientId === c.id).map((x: { kind: string }) => x.kind)).toContain('fest')
    const needed = (r: { hints: { text: string }[] }) => texts(r).some((t) => t.includes('„Gesonderte Feststellung“ fehlt für 2025'))
    const est = await open(c, 'est')
    expect(needed(est)).toBe(true)
    await open(c, 'fest')
    expect(needed(await w.call('taxes.return', { clientId: c.id, id: est.id }))).toBe(false)
  })
  test('auch wenn Inhaber und Betrieb zwei Mandanten sind', async () => {
    const shop = make('einzelunternehmen', { name: 'Laden Fuchs', taxOffice: '2801' })
    sale(shop, '2025-06-01', 60_000)
    const owner = make('privat', { name: 'Eva Fuchs', taxOffice: '2884' })
    const r = await open(owner, 'est')
    const { item } = await w.call('taxes.addEntry', { clientId: owner.id, id: r.id, key: 'business:A' })
    await w.call('taxes.save', { clientId: owner.id, id: r.id, changes: [{ path: `business:A/${item}/client`, value: shop.id }] })
    expect(texts(await w.call('taxes.return', { clientId: owner.id, id: r.id })).some((t) => t.startsWith('Laden Fuchs: Für den Betrieb'))).toBe(true)
    expect((await w.call('taxes.income', { clientId: shop.id })).owners).toMatchObject([{ id: owner.id, taxOffice: '2884' }])
  })
})
