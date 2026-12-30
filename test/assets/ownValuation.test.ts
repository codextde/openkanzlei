import { beforeAll, describe, expect, test } from 'bun:test'
import type { BookPlan } from '../../src/core/assets/depreciation.ts'
import { type OwnValuation, ownPlan } from '../../src/core/assets/ownValuation.ts'
import type { Client } from '../../src/server/module.ts'
import { depreciationDue } from '../../src/server/modules/assets/due.ts'
import { testClient, type World, world } from '../helpers.ts'

const bank: OwnValuation = { name: 'Bankbewertung', method: 'main', rate: null, life: 'percent', value: 150 }
const spare: OwnValuation = { name: 'Ersatzplanung', method: 'declining', rate: 2000, life: 'years', value: 8 }

describe('plan that follows from a valuation of the firm', () => {
  const main: BookPlan = { method: { kind: 'linear', months: 120 }, residual: 100 }
  test('method and life change, the rest stays', () => {
    expect(ownPlan(bank, 'movable', main)).toEqual({ method: { kind: 'linear', months: 180 }, residual: 100 })
    expect(ownPlan(spare, 'movable', main)).toEqual({ method: { kind: 'declining', months: 96, rate: 2000, switch: true }, residual: 100 })
  })
  test('special depreciation (§ 7g EStG) stays in the tax books', () => {
    const reduced: BookPlan = { ...main, special: { kind: 'sme', shares: { 2026: 4000 } }, reduction: 5_000_00 }
    expect(ownPlan(bank, 'movable', reduced)).toEqual({ method: { kind: 'linear', months: 180 }, residual: 100 })
  })
  test('land, buildings and what is written off at once follow the main plan', () => {
    expect(ownPlan(bank, 'land', { method: { kind: 'none' } })).toBeNull()
    expect(ownPlan(bank, 'building', { method: { kind: 'building', rate: 300 } })).toBeNull()
    for (const kind of ['immediate', 'pool'] as const) expect(ownPlan(spare, 'movable', { method: { kind } })).toBeNull()
    // A fixed life also reaches computers of one year; a share of nothing does not.
    expect(ownPlan(spare, 'movable', { method: { kind: 'digital' } })?.method).toMatchObject({ kind: 'declining', months: 96 })
    expect(ownPlan(bank, 'movable', { method: { kind: 'digital' } })).toBeNull()
  })
  test('taken over with 40 of 120 months left', () => {
    const taken = { ...main, takeover: { value: 4_000_00, monthsLeft: 40 } }
    // Half as long again: 60. Eight years, of which 80 months have passed: 16.
    expect([ownPlan(bank, 'movable', taken)?.takeover, ownPlan(spare, 'movable', taken)?.takeover]).toEqual([{ value: 4_000_00, monthsLeft: 60 }, { value: 4_000_00, monthsLeft: 16 }])
  })
})

describe('in the register', () => {
  let w: World
  let c: Client
  let years: { id: number; name: string }[]
  let machine: number
  const call = (name: string, input: object = {}): Promise<any> => w.call(`assets.${name}`, { clientId: c.id, ...input })
  const settings = { lowValueGone: true, firstNumber: 1001, ifrs: true, ifrsTaxRate: 30, own: { own1: bank, own2: spare } }
  const value = async (book: string) => (await call('list', { fiscalYearId: years[0]!.id, book })).map((a: any) => [a.name, a.depreciation, a.value])
  beforeAll(async () => {
    w = await world()
    c = testClient(w.db)
    years = w.db.all("SELECT id, name FROM fiscalYears WHERE clientId = ? AND name = '2026'", [c.id])
    machine = (await call('save', { asset: { name: 'Presse', account: '0210', acquired: '2026-01-10', cost: 12_000_00, plans: { hgb: { method: { kind: 'linear', months: 120 } } } } })).id
    await call('save', { asset: { name: 'Acker', account: '0065', type: 'land', acquired: '2026-01-10', cost: 50_000_00, plans: { hgb: { method: { kind: 'none' } } } } })
    await call('saveSettings', settings)
  })

  test('two of them beside the four others, by hand', async () => {
    // 12.000 over 10 years, over 15 years, and a fifth of the book value.
    expect((await value('hgb')).toSorted()).toEqual([['Acker', 0, 50_000_00], ['Presse', 1_200_00, 10_800_00]])
    expect((await value('own1')).toSorted()).toEqual([['Acker', 0, 50_000_00], ['Presse', 800_00, 11_200_00]])
    expect((await value('own2')).toSorted()).toEqual([['Acker', 0, 50_000_00], ['Presse', 2_400_00, 9_600_00]])
    const report = await call('report', { name: 'bewertungen', fiscalYearId: years[0]!.id, book: 'hgb' })
    expect(report.columns.map((x: any) => x.label).filter((l: string) => l.endsWith('Buchwert'))).toEqual(['Handelsrecht, Buchwert', 'Steuerrecht, Buchwert', 'IFRS, Buchwert', 'Kalkulatorisch, Buchwert', 'Bankbewertung, Buchwert', 'Ersatzplanung, Buchwert'])
    expect(report.rows.find((r: any) => r.cells[1] === 'Presse').cells.slice(2)).toEqual([12_000_00, 1_200_00, 10_800_00, 1_200_00, 10_800_00, 1_200_00, 10_800_00, 1_200_00, 10_800_00, 800_00, 11_200_00, 2_400_00, 9_600_00])
    for (const format of ['pdf', 'xlsx']) expect((await w.fetch(`assets/${c.id}/reports/bewertungen?year=${years[0]!.id}&format=${format}`)).status).toBe(200)
    expect((await call('report', { name: 'spiegel', fiscalYearId: years[0]!.id, book: 'own1' })).subtitle).toStartWith('Bankbewertung')
  })

  test('the sheet shows them, the ledger never does', async () => {
    const { books } = await call('asset', { id: machine, fiscalYearId: years[0]!.id })
    expect(books.map((b: any) => b.book)).toEqual(['hgb', 'tax', 'ifrs', 'own1', 'own2'])
    expect(books.find((b: any) => b.book === 'own1').years).toHaveLength(15)
    expect([...new Set(depreciationDue(w.db, c.id, years[0]!.id).map((d) => d.book))]).toEqual(['all'])
    expect((await w.fetch(`assets/${c.id}/plan/${machine}?book=own2&format=xlsx`)).status).toBe(200)
  })

  test('one asset goes its own way, without tax privileges; a valuation taken away takes its plans along', async () => {
    const { asset } = await call('asset', { id: machine, fiscalYearId: years[0]!.id })
    const save = (own1: object) => call('save', { id: machine, asset: { ...asset, plans: { ...asset.plans, own1 } } })
    await expect(save({ method: { kind: 'linear', months: 60 }, special: { kind: 'sme', shares: { 2026: 4000 } } })).rejects.toThrow('Bankbewertung')
    await save({ method: { kind: 'linear', months: 60 } })
    expect((await value('own1')).find((r: any) => r[0] === 'Presse')).toEqual(['Presse', 2_400_00, 9_600_00])
    await call('saveSettings', { ...settings, own: { own2: spare } })
    expect((await call('asset', { id: machine, fiscalYearId: years[0]!.id })).asset.plans.own1).toBeUndefined()
    expect((await call('asset', { id: machine, fiscalYearId: years[0]!.id })).books.map((b: any) => b.book)).toEqual(['hgb', 'tax', 'ifrs', 'own2'])
  })

  test('a life or a rate must be there, and no name twice', async () => {
    await expect(call('saveSettings', { ...settings, own: { own1: { ...bank, value: null } } })).rejects.toThrow('Nutzungsdauer')
    await expect(call('saveSettings', { ...settings, own: { own1: { ...spare, rate: null } } })).rejects.toThrow('Satz')
    await expect(call('saveSettings', { ...settings, own: { own1: { ...bank, name: 'IFRS' } } })).rejects.toThrow('gibt es schon')
  })
})
