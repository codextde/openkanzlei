import { beforeAll, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { IncomeKind } from '../../src/core/closing/ebilanz/master.ts'
import { xml } from '../../src/core/xml.ts'
import { defaultServices } from '../../src/core/practice/fee.ts'
import { getClient } from '../../src/server/access.ts'
import type { Client, LegalForm } from '../../src/server/module.ts'
import { fiscalYears, saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { savePackSettings } from '../../src/server/modules/industry/store.ts'
import { ebilanzOf, instanceOf, masterExtras, masterOf, saveMasterExtras } from '../../src/server/modules/closing/ebilanz.ts'
import { loadTaxonomy } from '../../src/server/modules/closing/taxonomy.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import type { EngagementRow } from '../../src/server/modules/practice/engagements.ts'
import { expectedFee } from '../../src/server/modules/practice/stats.ts'
import { testClient, type World, world } from '../helpers.ts'

const folder = join(import.meta.dir, '../../src/data/ebilanz')
let w: World
beforeAll(async () => void (w = await world()))
const e = (euro: number) => Math.round(euro * 100)
const make = (legalForm: LegalForm, more: NonNullable<Parameters<typeof testClient>[1]> = {}) => testClient(w.db, { name: `Mandant ${legalForm}`, legalForm, tradeTaxRate: 400, vatMethod: 'none', vatPeriod: 'none', profitMethod: 'bilanz', fiscalYearStart: '2025-01-01', ...more })
const again = (c: Client) => getClient(w.db, c.id)
const book = (c: Client, account: string, euro: number, side: 'S' | 'H' = 'H') => post(w.db, c.id, [{ date: '2025-08-01', amount: e(euro), side, account, contra: '1200' }])
const pack = (c: Client) => w.call('industry.activatePack', { clientId: c.id, pack: 'farming' })
const set = (c: Client, kind: string | null, homeOffice: string | null = null) => w.call('taxes.saveIncome', { clientId: c.id, kind, homeOffice })
const fy = (c: Client) => fiscalYears(w.db, c.id)[0]!

describe('E-Bilanz: Einkunftsart der Stammdaten', () => {
  const income = (c: Client) => masterOf(w.db, again(c), fy(c)).income
  const cases: [LegalForm, 'none' | 'pack' | 'farm' | 'free', IncomeKind][] = [
    ['einzelunternehmen', 'none', 'trade'], ['einzelunternehmen', 'pack', 'forestryAndAgriculture'], ['einzelunternehmen', 'free', 'selfEmployment'], ['freiberufler', 'none', 'selfEmployment'], ['partg', 'none', 'selfEmployment'],
    ['gbr', 'pack', 'forestryAndAgriculture'], ['kg', 'farm', 'forestryAndAgriculture'], ['gmbh_co_kg', 'pack', 'trade'], ['gmbh', 'pack', 'trade'], ['verein', 'none', 'trade'],
  ]
  for (const [form, setup, kind] of cases) {
    test(`${form}, ${setup}`, async () => {
      const c = make(form)
      if (setup === 'pack') await pack(c)
      else if (setup !== 'none') await set(c, setup)
      expect(income(c)).toBe(kind)
      expect(masterExtras(again(c), w.db).income).toBe(kind)
    })
  }
  test('die Wahl in der E-Bilanz gilt auch für die Steuererklärungen, und eine unveränderte Angabe legt nichts fest', async () => {
    const c = make('einzelunternehmen')
    await pack(c)
    const kindOf = async () => w.call('taxes.income', { clientId: c.id })
    saveMasterExtras(w.db, again(c), { ...masterExtras(again(c), w.db), business: 'Ackerbau' })
    expect(await kindOf()).toMatchObject({ kind: 'farm', chosen: null })
    expect(masterExtras(again(c), w.db).business).toBe('Ackerbau')
    saveMasterExtras(w.db, again(c), { ...masterExtras(again(c), w.db), income: 'trade' })
    expect(await kindOf()).toMatchObject({ kind: 'trade', chosen: 'trade' })
    expect((await w.call('taxes.returns', { clientId: c.id })).kinds).toEqual(['est', 'gewst'])
    expect(income(c)).toBe('trade')
  })
  test.skipIf(!existsSync(join(folder, 'taxonomy-6.10.json')))('Datensatz: Landwirtschaft steht darin, für Mieten gibt es keinen', async () => {
    const taxonomy = loadTaxonomy(w.db, '6.10')!
    const texts = (c: Client) => ebilanzOf(w.db, again(c), fy(c), taxonomy).findings.filter((f) => f.field === 'income').map((f) => `${f.level} ${f.text}`)
    const c = make('einzelunternehmen', { fiscalYearStart: '2026-01-01' })
    expect(texts(c)).toEqual([])
    await pack(c)
    expect(xml(instanceOf(ebilanzOf(w.db, again(c), fy(c), taxonomy)))).toContain('incomeClassification.forestryAndAgriculture')
    expect(texts(c)).toEqual([])
    await set(c, 'rent')
    expect(texts(c)[0]).toStartWith('error Die Einkünfte sind Vermietung (§ 21 EStG).')
  })
  test('Seiten: E-Bilanz und Anlage EÜR (Zeile 8) zeigen dieselbe Einkunftsart, Speichern ohne Änderung legt nichts fest', async () => {
    const [books, cash] = [make('einzelunternehmen'), make('einzelunternehmen', { profitMethod: 'euer' })]
    for (const c of [books, cash]) await pack(c)
    expect((await w.call('closing.ebilanz', { clientId: books.id, fiscalYearId: fy(books).id })).extras.income).toBe('forestryAndAgriculture')
    const key = { clientId: cash.id, fiscalYearId: fy(cash).id }
    const page = await w.call('closing.eurReturn', key)
    expect(page.extras.income).toBe('forestryAndAgriculture')
    const rows = page.annexes.flatMap((a: { sections: { rows: { kz: string | null; text?: string }[] }[] }) => a.sections.flatMap((s) => s.rows))
    expect(rows.find((r: { kz: string | null }) => r.kz === '103').text).toBe('Einkünfte aus Land- und Forstwirtschaft')
    await w.call('closing.saveEur', { ...key, extras: { ...page.extras, business: 'Milchvieh' } })
    expect(await w.call('taxes.income', { clientId: cash.id })).toMatchObject({ kind: 'farm', chosen: null })
    await w.call('closing.saveEur', { ...key, extras: { ...page.extras, income: 'trade' } })
    expect(await w.call('taxes.income', { clientId: cash.id })).toMatchObject({ kind: 'trade', chosen: 'trade' })
  })
  test('was früher in der E-Bilanz gewählt wurde, bleibt', async () => {
    const c = make('kg')
    saveClientSetting(w.db, c.id, 'ebilanz', { business: 'Forst', income: 'forestryAndAgriculture', houseNo: '', businessId: '', option1a: false })
    expect([income(c), (await w.call('taxes.income', { clientId: c.id })).kind]).toEqual(['forestryAndAgriculture', 'farm'])
    await set(c, 'trade')
    expect(income(c)).toBe('trade')
  })
})

describe('Gebührenvorschlag nach der Einkunftsart (StBVV)', () => {
  const engage = (c: Client, kind: string, more: Record<string, unknown> = {}) => w.call('practice.saveEngagement', { clientId: c.id, year: 2025, kind, title: kind, userId: null, budgetMinutes: 0, billing: 'stbvv', fee: null, ordered: '2025-07-01', ...more })
  type Line = { service: string; auto: number | null; autoHectares: number | null }
  const proposed = async (c: Client, kind: string): Promise<Line[]> => (await w.call('practice.engagement', { id: (await engage(c, kind)).id })).services
  const ids = async (c: Client, kind: string) => (await proposed(c, kind)).map((s) => s.service)

  type Case = [LegalForm, 'none' | 'pack' | 'rent' | 'free', 'bilanz' | 'euer', books: string, accounts: string[], returns: string[]]
  const cases: Case[] = [
    ['einzelunternehmen', 'none', 'bilanz', '33.1', ['35.1.1a', '35.1.3a'], ['24.1.1', '24.1.5']],
    // § 39 Abs. 1: instead of §§ 33 and 35; § 25 names farms itself.
    ['einzelunternehmen', 'pack', 'bilanz', '39.2.1', ['39.3.2', '39.3.3'], ['24.1.1']],
    ['einzelunternehmen', 'pack', 'euer', '39.2.1', ['25.1'], ['24.1.1']],
    ['einzelunternehmen', 'free', 'euer', '33.1', ['25.1'], ['24.1.1']],
    ['freiberufler', 'none', 'euer', '33.1', ['25.1'], ['24.1.1']],
    // § 25 is for profits; rent is § 27.
    ['einzelunternehmen', 'rent', 'euer', '33.1', ['27.1'], ['24.1.1']],
    ['gbr', 'rent', 'euer', '33.1', ['27.1'], ['24.1.2']],
    ['gbr', 'pack', 'bilanz', '39.2.1', ['39.3.2', '39.3.3'], ['24.1.2']],
    ['kg', 'none', 'bilanz', '33.1', ['35.1.1a', '35.1.3a'], ['24.1.2', '24.1.5']],
    ['gmbh', 'pack', 'bilanz', '33.1', ['35.1.1a', '35.1.1b', '35.1.3a'], ['24.1.3', '24.1.5']],
  ]
  for (const [form, setup, profitMethod, books, accounts, returns] of cases) {
    test(`${form}, ${setup}, ${profitMethod}`, async () => {
      const c = make(form, { profitMethod })
      if (setup === 'pack') await pack(c)
      else if (setup !== 'none') await set(c, setup)
      expect([await ids(c, 'bookkeeping'), await ids(c, 'accounts'), await ids(c, 'returns')]).toEqual([[books], accounts, returns])
      expect(defaultServices('returns', (await w.call('practice.offerDefaults', { clientId: c.id })).fees!).map((s) => s.service)).toEqual(returns)
    })
  }
  test('keine Gewerbesteuererklärung ohne Hebesatz eines Einzelnen, aber immer bei einer GmbH (§ 2 Abs. 2 GewStG)', async () => {
    expect(await ids(make('einzelunternehmen', { tradeTaxRate: null }), 'returns')).toEqual(['24.1.1'])
    expect(await ids(make('gmbh', { tradeTaxRate: null }), 'returns')).toEqual(['24.1.3', '24.1.5'])
  })
  test('gemeinnütziger Verein: Gewerbesteuererklärung nur über der Grenze (§ 25 Abs. 1 Nr. 3 Satz 2 GewStDV)', async () => {
    const club = async (euro: number) => {
      const c = make('verein', { profitMethod: 'euer' })
      await w.call('industry.activatePack', { clientId: c.id, pack: 'nonprofit' })
      savePackSettings(w.db, c.id, 'nonprofit', { purposes: 'des Sports', notice: { kind: 'freistellung', office: 'Ulm', taxNumber: '88/001/12345', date: '2024-07-01', period: '2021 bis 2023' } })
      book(c, '5045', euro)
      return ids(c, 'returns')
    }
    expect([await club(45_000), await club(45_001)]).toEqual([['24.1.3'], ['24.1.3', '24.1.5']])
  })
  test('nach der Option des § 1a KStG Körperschaftsteuer statt Feststellung', async () => {
    const c = make('kg', { name: 'Holz Ulm KG', registerNumber: 'HRA 12', registerCourt: 'Ulm' })
    const { id } = await w.call('taxes.openRequest', { clientId: c.id, form: 'corporateOption', year: 2024 })
    await w.call('taxes.save', { clientId: c.id, id, changes: [{ path: 'option/1/consent', value: true }] })
    expect(await ids(c, 'returns')).toEqual(['24.1.2', '24.1.5'])
    await w.call('taxes.markFiled', { clientId: c.id, id, date: '2024-11-20', ticket: null })
    const [returns] = [(await w.call('practice.engagement', { id: (await engage(c, 'returns', { title: 'Neu' })).id })).services]
    expect(returns.map((s: Line) => s.service)).toEqual(['24.1.3', '24.1.5'])
  })
  test('zwei Finanzämter: dazu die gesonderte Feststellung (§ 24 Abs. 1 Nr. 2)', async () => {
    const c = make('einzelunternehmen', { taxOffice: '2801' })
    await set(c, null, '2802')
    expect(await ids(c, 'returns')).toEqual(['24.1.1', '24.1.2', '24.1.5'])
  })
  test('Durchschnittssätze: § 26 mit dem Gewinn nach § 13a EStG', async () => {
    const c = make('einzelunternehmen', { profitMethod: 'euer' })
    await pack(c)
    w.db.insert('farmParcels', { clientId: c.id, name: 'Feld', area: 10, use: 'arable', held: 'own', from: '2020-01-01' })
    w.db.insert('farmAverages', { clientId: c.id, fiscalYearId: fy(c).id, method: 'average', manual: '{}' })
    book(c, '6110', 20_000)
    // 10 ha at 350 €.
    expect(await proposed(c, 'accounts')).toMatchObject([{ service: '26.1', auto: e(3_500) }])
  })
  test('Miete: der höhere Betrag aus Einnahmen und Kosten der Bücher', async () => {
    const c = make('gbr', { profitMethod: 'euer' })
    book(c, '8105', 30_000)
    book(c, '4360', 4_000, 'S')
    expect(await proposed(c, 'accounts')).toMatchObject([{ service: '27.1', auto: e(30_000) }])
  })

  const farm = async () => {
    const c = make('einzelunternehmen')
    await pack(c)
    for (const [use, held, area] of [['arable', 'own', 100], ['forest', 'own', 20], ['grass', 'out', 40], ['waste', 'own', 7]] as const) w.db.insert('farmParcels', { clientId: c.id, name: use, area, use, held, from: '2020-01-01' })
    book(c, '6110', 240_000)
    book(c, '4900', 50_000, 'S')
    book(c, '1800', 30_000, 'S')
    book(c, '1890', 5_000)
    return c
  }
  test('§ 39 Abs. 5 und 6: Betriebsfläche und Jahresumsatz mit Privateinlagen, beim Abschluss über 100.000 € zur Hälfte', async () => {
    const c = await farm()
    // 240,000 / 160 ha = 1,500 € a hectare: 100 x 1.5 + 20 / 2 + 40 / 4 = 170 ha; land nobody uses does not count.
    expect(await proposed(c, 'bookkeeping')).toMatchObject([{ service: '39.2.1', auto: e(245_000), autoHectares: 170 }])
    // 100,000 + 145,000 / 2.
    expect(await proposed(c, 'accounts')).toMatchObject([{ service: '39.3.2', auto: e(172_500), autoHectares: 170 }, { service: '39.3.3', auto: e(172_500), autoHectares: 170 }])
    // Costs 280,000 + withdrawals 30,000 are more than 245,000.
    const dear = await farm()
    book(dear, '4900', 230_000, 'S')
    expect(await proposed(dear, 'bookkeeping')).toMatchObject([{ auto: e(310_000) }])
  })
  test('die Buchführung einer Landwirtschaft ist eine Jahresgebühr: einmal nach dem letzten Monat, nicht zwölfmal', async () => {
    const c = await farm()
    const { id } = await engage(c, 'bookkeeping', { start: '2025-01-01', due: '2025-12-31', status: 'working' })
    const unbilled = async (until: string) => ((await w.call('practice.unbilled', { until })) as { clientId: number; items: string[]; warnings: number }[]).find((x) => x.clientId === c.id)
    expect(await unbilled('2025-11')).toBeUndefined()
    expect(await unbilled('2025-12')).toMatchObject({ items: ['Laufende Buchführung Land- und Forstwirtschaft 2025'], warnings: 0 })
    const { id: invoice } = await w.call('practice.createInvoice', { clientId: c.id, engagementIds: [id], until: '2025-12' })
    // Table D (Anlage 4, July 2025): 793 for 170 ha, 1,728 up to 245,000 €; middle of 3/10 to 20/10.
    const [line] = (await w.call('practice.invoice', { id: invoice })).lines
    expect(line).toMatchObject({ service: '39.2.1', quantity: 1, hectares: 170, value: e(245_000), fullFee: e(2_521), amount: 289_915, period: null })
    // § 9 Abs. 2 StBVV: both values stand on the invoice.
    expect(line.detail).toBe('11,5/10 von 2.521,00 € (Tabelle D, Betriebsfläche 170 ha, Wert 245.000,00 €)')
    expect(await unbilled('2026-03')).toBeUndefined()
    expect(expectedFee(w.db, w.db.one<EngagementRow>('SELECT * FROM engagements WHERE id = ?', [id])!)).toBe(289_915)
  })
})
