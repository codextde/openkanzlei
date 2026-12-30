import { beforeAll, describe, expect, test } from 'bun:test'
import { compareClasses, type Earner } from '../../src/core/tax/taxClass.ts'
import type { Client } from '../../src/server/module.ts'
import { savePackSettings } from '../../src/server/modules/industry/store.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const address = { street: 'Sportweg 1', zip: '89073', city: 'Ulm' }
const open = async (client: Client, form: string, year: number) => (await w.call('taxes.openRequest', { clientId: client.id, form, year })).id as number
const read = (client: Client, id: number) => w.call('taxes.return', { clientId: client.id, id })
const save = (client: Client, id: number, values: Record<string, unknown>) => w.call('taxes.save', { clientId: client.id, id, changes: Object.entries(values).map(([path, value]) => ({ path, value })) })
const offered = async (client: Client) => (await w.call('taxes.requests', { clientId: client.id })).map((r: { form: string }) => r.form)
const levels = (r: { hints: { level: string; text: string }[] }, level: string) => r.hints.filter((h) => h.level === level).map((h) => h.text).join(' ')
const club = async (): Promise<Client> => {
  const c = testClient(w.db, { name: 'SV Ulm e.V.', contact: 'Rolf Roth', legalForm: 'verein', profitMethod: 'euer', registerCourt: 'Ulm', registerNumber: 'VR 720', ...address })
  await w.call('industry.activatePack', { clientId: c.id, pack: 'nonprofit' })
  savePackSettings(w.db, c.id, 'nonprofit', { purposes: 'des Sports', statutes: '2025-02-01', notice: { kind: 'freistellung', office: 'Ulm', taxNumber: '88/001/12345', date: '2025-07-01', period: '2022 bis 2024' } })
  return c
}

describe('Vereine und Stiftungen', () => {
  test('Fragebogen: Satzung und Zweck aus der Gemeinnützigkeit, Zeilen des Vordrucks, Frist', async () => {
    const c = await club()
    expect(await offered(c)).toEqual(['registerBody', 'nvExempt', 'nvSmall', 'clearance'])
    const id = await open(c, 'registerBody', 2026)
    await save(c, id, { 'company/1/start': '2026-04-01', 'forecastFirst/1/receipts': 20_000_00 })
    const r = await read(c, id)
    expect(r.due).toBe('2026-05-04')
    const at = (path: string) => r.suggestions[path]?.value
    expect([at('company/1/name'), at('company/1/statutes'), at('purpose/1/text'), at('purpose/1/exemption'), at('register/1/number'), at('profit/1/method')]).toEqual(['SV Ulm e.V.', '2025-02-01', 'des Sports', '9', 'VR 720', 'euer'])
    // What this questionnaire does not ask is not suggested either.
    expect([at('company/1/legalForm'), at('contact/1/email'), at('founding/1/date')]).toEqual([undefined, undefined, undefined])
    expect([r.lines['company/1/name'].line, r.lines['purpose/1/statute'].line, r.lines['vat/1/small'].line]).toEqual(['2', '55', '82, 83'])
    expect(levels(r, 'check')).toContain('50.000,00')
  })

  test('NV 2 A: Nachweis der Befreiung, nicht für steuerpflichtige Geschäftsbetriebe', async () => {
    const c = await club()
    const id = await open(c, 'nvExempt', 2027)
    const r = await read(c, id)
    expect(r.suggestions['free/1/noticeDate'].value).toBe('2025-07-01')
    expect([levels(r, 'wrong'), r.lines]).toEqual(['', {}])
    await save(c, id, { 'capital/1/trade': true })
    expect(levels(await read(c, id), 'wrong')).toContain('§ 44a Abs. 4 Satz 5')
    const plain = testClient(w.db, { name: 'Freunde e.V.', legalForm: 'verein' })
    expect(levels(await read(plain, await open(plain, 'nvExempt', 2027)), 'wrong')).toContain('Grund der Befreiung')
  })

  test('NV 3 A: 5.000 € Freibetrag, der Sparer-Pauschbetrag geht vorher ab', async () => {
    const c = testClient(w.db, { name: 'Skatfreunde e.V.', legalForm: 'verein' })
    const id = await open(c, 'nvSmall', 2026)
    expect(levels(await read(c, id), 'wrong')).toContain('Einkommen fehlt')
    await save(c, id, { 'expected/1/capital': 4_000_00, 'expected/1/trade': 2_000_00 })
    const low = await read(c, id)
    expect(low.outcome.headline.map((h: { amount: number }) => h.amount)).toEqual([5_000_00, 5_000_00, 0])
    expect(levels(low, 'wrong')).toBe('')
    await save(c, id, { 'expected/1/trade': 2_000_01 })
    expect(levels(await read(c, id), 'wrong')).toContain('Freibetrag')
  })
})

test('Ausländische Gesellschaft: Verbindung zu Deutschland und Gründungsstaat', async () => {
  const c = testClient(w.db, { name: 'Baltic Trade Ltd.', legalForm: 'gmbh', ...address })
  expect(await offered(c)).toEqual(['registerCompany', 'registerForeign', 'exemption48b', 'clearance'])
  const id = await open(c, 'registerForeign', 2026)
  const r = await read(c, id)
  expect(r.suggestions['company/1/legalForm']).toBeUndefined()
  expect(levels(r, 'wrong')).toContain('Verbindung zu Deutschland')
  await save(c, id, { 'inland/1/site': 'Lager in Ulm', 'home/1/state': 'Irland', 'company/1/start': '2026-05-04', 'activity/1/text': 'Handel' })
  const filled = await read(c, id)
  expect([levels(filled, 'wrong'), filled.due]).toEqual(['', '2026-06-05'])
  expect(levels(filled, 'check')).toContain('§ 123 AO')
})

describe('Steuerklassenwechsel, §§ 38b, 39f EStG', () => {
  const earner = (euro: number): Earner => ({ gross: euro * 100, insured: true, private: null, supplement: 2.9, childless: false, saxony: false })
  test('Faktor: Y durch X, drei Stellen ohne Rundung, und nur unter 1', () => {
    const r = compareClasses(2026, earner(60_000), earner(24_000))
    expect(r.factor).toBe(Math.floor((r.splitting * 1000) / r.pairs['four-four'].total) / 1000)
    // The factor brings the tax of the two together to what the splitting tariff takes, never above it.
    expect(r.pairs.factor.total).toBeLessThanOrEqual(r.splitting)
    expect(r.splitting - r.pairs.factor.total).toBeLessThan(15_00)
    expect(compareClasses(2026, earner(40_000), earner(40_000)).factor).toBeNull()
    expect([r.pairs['three-five'].a < r.pairs['four-four'].a, r.pairs['three-five'].b > r.pairs['four-four'].b]).toEqual([true, true])
  })
  test('Antrag: Frist 30. November, Vergleich, wer unterschreiben muss', async () => {
    const c = testClient(w.db, { name: 'Paar, Petra', legalForm: 'privat' })
    const id = await open(c, 'taxClass', 2026)
    await save(c, id, { 'wish/1/now': 'four-four', 'wish/1/want': 'factor' })
    const empty = await read(c, id)
    expect([empty.due, empty.outcome]).toEqual(['2026-11-30', null])
    expect(levels(empty, 'wrong')).toContain('Jahreslohn beider')
    await save(c, id, { 'income:A/1/gross': 60_000_00, 'income:B/1/gross': 24_000_00, 'income:A/1/supplement': 2.9, 'income:B/1/supplement': 2.9 })
    const r = await read(c, id)
    expect(r.outcome.headline.map((h: { label: string }) => h.label)).toEqual(['Lohnsteuer mit III und V', 'Lohnsteuer mit V und III', 'Lohnsteuer mit IV und IV', 'Lohnsteuer mit IV und IV, Faktor 0,931', 'Einkommensteuer auf beide Löhne, geschätzt'])
    expect(levels(r, 'tip')).toContain('III und V')
    expect([r.lines['wish/1/want'].line, r.lines['income:B/1/gross'].line, r.lines['person:B/1/firstName'].line]).toEqual(['18', '32', '13'])
    await save(c, id, { 'wish/1/alone': true })
    expect(levels(await read(c, id), 'wrong')).toContain('§ 38b Abs. 3')
    await save(c, id, { 'wish/1/now': 'three-five', 'wish/1/want': 'four-four' })
    expect(levels(await read(c, id), 'wrong')).toBe('')
  })
})
