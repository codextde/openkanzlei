import { beforeAll, describe, expect, test } from 'bun:test'
import { today } from '../../src/core/dates.ts'
import { getClient } from '../../src/server/access.ts'
import type { Client, LegalForm } from '../../src/server/module.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { saveShareholder, shareholders } from '../../src/server/modules/closing/shareholders.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { gewstFigures, kstFigures } from '../../src/server/modules/taxes/corporate.ts'
import { festFigures } from '../../src/server/modules/taxes/fest.ts'
import { gewstForYear, kstForYear, taxesOfFiscalYear } from '../../src/server/modules/taxes/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const e = (euro: number) => Math.round(euro * 100)
const again = (c: Client) => getClient(w.db, c.id)
/** Results by year; books from 2025 on. */
function firm(legalForm: LegalForm, results: number[], more: NonNullable<Parameters<typeof testClient>[1]> = {}): Client {
  const c = testClient(w.db, { name: `Holz Ulm ${legalForm}`, legalForm, tradeTaxRate: 400, fiscalYearStart: '2025-01-01', ...more })
  results.forEach((euro, n) => {
    if (n) addFiscalYear(w.db, c.id, `${2025 + n}-01-01`)
    post(w.db, c.id, [{ date: `${2025 + n}-06-30`, amount: e(Math.abs(euro)), side: euro > 0 ? 'H' : 'S', account: euro > 0 ? '8200' : '4980', contra: '1200' }])
  })
  return c
}
const option = (c: Client, kind: 'option' | 'back', from: string) =>
  w.db.insert('taxReturns', { clientId: c.id, kind: 'other', form: 'corporateOption', year: Number(from.slice(0, 4)), title: 'Option', status: 'filed', data: '{}', filedAt: `${Number(from.slice(0, 4)) - 1}-11-20`, filedData: JSON.stringify({ option: [{ id: '1', values: { kind, from } }] }), createdAt: '2025-11-20', updatedAt: '2025-11-20' })
const losses = (c: Client, year: number) => [kstFigures(w.db, again(c), year).input.lossForward ?? 0, gewstFigures(w.db, again(c), year).input.lossForward ?? 0]
const income = (c: Client, year: number) => [kstForYear(w.db, c.id, year)?.taxableIncome, gewstForYear(w.db, c.id, year)?.taxableIncome]
const store = (c: Client, kind: string, year: number, euro: number) => w.db.insert('taxLosses', { clientId: c.id, kind, year, amount: e(euro), assessed: 1 })
const hints = async (c: Client, kind: string, year: number): Promise<string> => {
  const { id } = await w.call('taxes.open', { clientId: c.id, year, kind })
  return (await w.call('taxes.return', { clientId: c.id, id })).hints.map((h: { text: string }) => h.text).join('\n')
}

describe('§ 1a KStG: die Option nimmt keinen Verlust mit (§§ 25, 23 Abs. 5 UmwStG)', () => {
  test('KG mit 80.000 € Verlust 2025, Option ab 2026, 100.000 € Gewinn: beide Steuern auf 100.000 €', async () => {
    const c = firm('kg', [-80_000, 100_000, 10_000])
    option(c, 'option', '2026-01-01')
    expect(gewstForYear(w.db, c.id, 2025)!.lossForward).toBe(e(80_000))
    expect([losses(c, 2026), income(c, 2026)]).toEqual([[0, 0], [e(100_000), e(100_000)]])
    expect(taxesOfFiscalYear(w.db, c.id, w.db.one("SELECT * FROM fiscalYears WHERE clientId = ? AND start = '2026-01-01'", [c.id])!)).toMatchObject({ kst: { taxableIncome: e(100_000) }, gewst: { taxableIncome: e(100_000) } })
    expect(await hints(c, 'gewst', 2026)).toContain('Der Gewerbeverlust von 80.000,00 € zum 31.12.2025 geht nicht über')
    expect(await hints(c, 'kst', 2026)).toContain('§ 1a Abs. 2 Satz 4 KStG')
  })
  test('auch ein festgestellter Gewerbeverlust bleibt zurück', () => {
    const c = firm('kg', [-80_000, 100_000])
    option(c, 'option', '2026-01-01')
    store(c, 'gewst', 2025, 80_000)
    expect(losses(c, 2026)).toEqual([0, 0])
  })
  test('ein Verlust nach der Option trägt sich vor', () => {
    const c = firm('kg', [-80_000, -30_000, 100_000])
    option(c, 'option', '2026-01-01')
    expect(losses(c, 2027)).toEqual([e(30_000), e(30_000)])
  })
  test('Rückoption: der Verlust der Körperschaft geht unter (§ 1a Abs. 4 KStG, § 18 Abs. 1 Satz 2 UmwStG), der alte lebt nicht auf', async () => {
    const c = firm('kg', [-80_000, -30_000, 100_000, 50_000])
    option(c, 'option', '2026-01-01')
    option(c, 'back', '2027-01-01')
    expect(gewstFigures(w.db, again(c), 2027).input).toMatchObject({ lossForward: 0, legalForm: 'partnership' })
    // 100.000 - 24.500.
    expect(gewstForYear(w.db, c.id, 2027)!.taxableIncome).toBe(e(75_500))
    expect(await hints(c, 'gewst', 2027)).toContain('§ 18 Abs. 1 Satz 2 UmwStG')
  })
  test('Rückoption: auch die Konten nach § 15a EStG fangen neu an', () => {
    const c = firm('kg', [-80_000, 10_000, 5_000])
    saveShareholder(w.db, c, partner('Eva', 1, 1, { role: 'limited' }))
    option(c, 'option', '2026-01-01')
    option(c, 'back', '2027-01-01')
    expect(festFigures(w.db, again(c), 2027).result.partners.map((p) => p.limited?.offset ?? 0)).toEqual([0])
  })
  test('Vorauszahlungen für das Jahr der Option rechnen ohne den Verlust', async () => {
    const c = firm('kg', [-80_000])
    option(c, 'option', '2026-01-01')
    store(c, 'gewst', 2025, 80_000)
    const plan = async (id: number) => (await w.call('taxes.plan', { clientId: id, year: 2026 })).plans.map((p: { tax: string; expected: { main: number }; basis: [string, number][] }) => ({ tax: p.tax, main: p.expected.main, profit: p.basis[0]![1], taxed: p.basis[1]![1] }))
    expect(await plan(c.id)).toMatchObject([{ tax: 'kst', main: 0 }, { tax: 'gewst', main: 0 }])
    const good = firm('kg', [60_000])
    option(good, 'option', '2026-01-01')
    store(good, 'gewst', 2025, 50_000)
    const plans = await plan(good.id)
    expect(plans.map((p: { tax: string }) => p.tax)).toEqual(['kst', 'gewst'])
    for (const p of plans) expect(p.taxed).toBe(p.profit)
  })
})

const partner = (firstName: string, numerator: number, denominator: number, more: object = {}) => ({
  name: 'Holz', firstName, role: 'unlimited' as const, person: 'natural' as const, manager: false, numerator, denominator, nominal: null, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null, ...more,
})
const change = (c: Client, legalForm: LegalForm) => w.call('clients.update', { clientId: c.id, legalForm })
const forms = (c: Client, list: { legalForm: LegalForm; until: string }[]) => w.call('taxes.saveForms', { clientId: c.id, list })

describe('Wechsel der Rechtsform in den Stammdaten', () => {
  for (const from of ['einzelunternehmen', 'ohg', 'gmbh_co_kg'] as const) {
    test(`${from} wird GmbH: kein Verlust geht über, 2025 bleibt, was es war`, async () => {
      const c = firm(from, [-80_000, 100_000])
      await change(c, 'gmbh')
      await forms(c, [{ legalForm: from, until: '2025-12-31' }])
      expect([losses(c, 2026), income(c, 2026)]).toEqual([[0, 0], [e(100_000), e(100_000)]])
      expect(kstForYear(w.db, c.id, 2025)).toBeNull()
      const kind = from === 'einzelunternehmen' ? 'est' : 'fest'
      expect((await w.call('taxes.returns', { clientId: c.id })).kinds).toContain(kind)
      expect((await w.call('taxes.open', { clientId: c.id, year: 2025, kind })).id).toBeNumber()
      await expect(w.call('taxes.open', { clientId: c.id, year: 2026, kind })).rejects.toThrow('gibt es bei dieser Rechtsform nicht')
      expect(await hints(c, 'gewst', 2026)).toContain('§ 23 Abs. 5 UmwStG')
    })
  }
  test('GmbH wird KG: der Verlust der GmbH geht unter', async () => {
    const c = firm('gmbh', [-80_000, 100_000])
    await change(c, 'kg')
    await forms(c, [{ legalForm: 'gmbh', until: '2025-12-31' }])
    expect(kstForYear(w.db, c.id, 2025)!.lossForward).toBe(e(80_000))
    expect(gewstForYear(w.db, c.id, 2026)).toMatchObject({ taxableIncome: e(75_500) })
  })
  test('UG wird GmbH: dieselbe Körperschaft, der Verlust bleibt', async () => {
    const c = firm('ug', [-80_000, 100_000])
    await change(c, 'gmbh')
    await forms(c, [{ legalForm: 'ug', until: '2025-12-31' }])
    expect(losses(c, 2026)).toEqual([e(80_000), e(80_000)])
  })
  test('ohne Angabe fragt das Programm und rechnet bis dahin ohne den Verlust; eine Berichtigung stellt ihn wieder her', async () => {
    const now = Number(today().slice(0, 4))
    const c = firm('ohg', [...Array.from({ length: now - 2025 }, () => -80_000), 100_000])
    await change(c, 'gmbh')
    // Changed today, so the old form counts until the end of last year.
    expect(await w.call('taxes.forms', { clientId: c.id })).toMatchObject({ open: true, list: [{ legalForm: 'ohg', until: `${now - 1}-12-31` }] })
    expect(losses(c, now)).toEqual([0, 0])
    expect(await hints(c, 'gewst', now)).toContain('Seit wann gilt die neue Rechtsform?')
    await forms(c, [])
    expect(await w.call('taxes.forms', { clientId: c.id })).toMatchObject({ open: false, list: [] })
    expect(losses(c, now)).toEqual([e(80_000 * (now - 2025)), e(80_000 * (now - 2025))])
  })
  test('ESt des früheren Inhabers: nach dem Wechsel kein Gewinn der GmbH mehr', async () => {
    const c = firm('einzelunternehmen', [50_000, 100_000])
    const { id } = await w.call('taxes.open', { clientId: c.id, year: 2025, kind: 'est' })
    await change(c, 'gmbh')
    await forms(c, [{ legalForm: 'einzelunternehmen', until: '2025-12-31' }])
    const r = await w.call('taxes.return', { clientId: c.id, id })
    expect(r.suggestions['business:A/own/profit'].value).toBe(e(50_000))
    const eva = testClient(w.db, { name: 'Eva Holz', legalForm: 'privat', profitMethod: 'euer', vatMethod: 'none', vatPeriod: 'none' })
    const own = (await w.call('taxes.open', { clientId: eva.id, year: 2026, kind: 'est' })).id
    w.db.update('taxReturns', own, { data: JSON.stringify({ 'business:A': [{ id: 'x', values: { client: c.id } }] }) })
    expect((await w.call('taxes.return', { clientId: eva.id, id: own })).suggestions['business:A/x/profit']).toBeUndefined()
  })
})

describe('Gewerbeverlust einer Personengesellschaft bleibt bei ihren Gesellschaftern (§ 10a Satz 4, 5 GewStG)', () => {
  test('OHG wird GmbH & Co. KG mit denselben Personen: alles bleibt', async () => {
    const c = firm('ohg', [-80_000, 100_000])
    for (const name of ['Eva', 'Max']) saveShareholder(w.db, c, partner(name, 1, 2))
    saveShareholder(w.db, c, partner('Verwaltungs GmbH', 0, 1, { person: 'corporation', firstName: null, name: 'Holz Verwaltungs GmbH', since: '2026-01-01' }))
    await change(c, 'gmbh_co_kg')
    await forms(c, [{ legalForm: 'ohg', until: '2025-12-31' }])
    const { input, result } = gewstFigures(w.db, again(c), 2026)
    expect([input.lossForward, input.lossShare, result.taxableIncome]).toEqual([e(80_000), undefined, 0])
  })
  test('wer ausscheidet, nimmt seinen Teil mit; wer eintritt, zieht nichts ab', async () => {
    const c = firm('ohg', [-200_000, 100_000])
    for (const name of ['Eva', 'Max']) saveShareholder(w.db, c, partner(name, 1, 2))
    const max = shareholders(w.db, c.id).find((s) => s.firstName === 'Max')!
    saveShareholder(w.db, c, { ...max, until: '2025-12-31' }, max.id)
    saveShareholder(w.db, c, partner('Ida', 1, 2, { since: '2026-01-01' }))
    const r = gewstFigures(w.db, again(c), 2026)
    // Eva brings half of the loss, and it may only reduce her half of the income: 100.000 - 50.000 - 24.500.
    expect([r.input.lossForward, r.input.lossShare]).toEqual([e(100_000), 50])
    expect([r.result.taxableIncome, r.result.lossForward]).toEqual([e(25_500), e(50_000)])
    expect(await hints(c, 'gewst', 2026)).toContain('Max Holz')
  })
  test('ein Einzelner nimmt Partner auf: sein Verlust mindert nur seinen Anteil, den die Seite erfragt', async () => {
    const c = firm('einzelunternehmen', [-80_000, 100_000])
    await change(c, 'ohg')
    await forms(c, [{ legalForm: 'einzelunternehmen', until: '2025-12-31' }])
    expect(await hints(c, 'gewst', 2026)).toContain('Anteil des früheren Inhabers')
    const { id } = await w.call('taxes.open', { clientId: c.id, year: 2026, kind: 'gewst' })
    await w.call('taxes.save', { clientId: c.id, id, changes: [{ path: 'loss/1/share', value: 50 }] })
    // Half of 100.000 € less the loss, then the allowance.
    expect(gewstForYear(w.db, c.id, 2026)).toMatchObject({ taxableIncome: e(25_500), lossForward: e(30_000) })
  })
  test('der letzte Gesellschafter führt allein weiter: nur sein Teil geht über', async () => {
    const c = firm('ohg', [-80_000, 100_000])
    saveShareholder(w.db, c, partner('Eva', 1, 4))
    saveShareholder(w.db, c, partner('Max', 3, 4, { until: '2025-12-31' }))
    await change(c, 'einzelunternehmen')
    await forms(c, [{ legalForm: 'ohg', until: '2025-12-31' }])
    expect(gewstFigures(w.db, again(c), 2026).input.lossForward).toBe(e(20_000))
  })
})
