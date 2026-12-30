import { describe, expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { balances, commitBatch, getEntry, post, reverseEntry, verifyChain } from '../../src/server/modules/ledger/service.ts'
import { hgbStatement, position } from '../../src/server/modules/reports/service.ts'
import { testClient, world } from '../helpers.ts'
import { person } from '../admin/actors.ts'

const w = await world()
const { db, call } = w
const none = { parent: null, type: null, groupName: null, responsible: null, space: null, staff: null, start: null, end: null, partnerId: null, planRevenue: null, planCost: null, status: null, note: null }
const cost = (account: string, amount: number, more: Partial<EntryInput> = {}): EntryInput => ({ date: '2026-03-10', amount, side: 'S', account, contra: '1200', ...more })

/** Building and vans (general), workshop, office, sales, and two jobs. */
async function company() {
  const c = testClient(db)
  const clientId = c.id
  const fy = fiscalYearAt(db, clientId, '2026-03-01')!
  const center = (nr: string, name: string, more: object) => call('costing.saveCenter', { clientId, dimension: 1, nr, name, ...none, ...more })
  await center('10', 'Gebäude', { area: 'general' })
  await center('20', 'Fuhrpark', { area: 'general', space: 50 })
  await center('30', 'Werkstatt', { area: 'production', space: 300 })
  await center('40', 'Büro', { area: 'admin', space: 100 })
  await center('50', 'Vertrieb', { area: 'sales', space: 50 })
  for (const nr of ['A1', 'A2']) await call('costing.saveCenter', { clientId, dimension: 2, nr, name: `Auftrag ${nr}`, ...none })
  const range = { clientId, fiscalYearId: fy.id, from: '2026-01-01', to: '2026-12-31' }
  return { c, clientId, fy, range }
}
const lock = (clientId: number) => {
  for (const { id } of db.all<{ id: number }>("SELECT id FROM batches WHERE clientId = ? AND status = 'open'", [clientId])) commitBatch(db, clientId, id)
}

describe('Zuordnung', () => {
  test('eine festgeschriebene Buchung bleibt, wie sie ist; die Kostenstelle steht daneben', async () => {
    const { clientId, fy, range } = await company()
    const [id] = post(db, clientId, [cost('4210', 100_000)])
    lock(clientId)
    const before = getEntry(db, clientId, id!)
    expect((await call('costing.openLines', { ...range, dimension: 1 })).map((l: any) => [l.account, l.amount, l.locked])).toEqual([['4210', 100_000, true]])

    await call('costing.assign', { clientId, entries: [id], cost1: '30' })
    expect(getEntry(db, clientId, id!)).toEqual(before)
    expect(verifyChain(db, clientId, fy.id)).toEqual({ checked: 1, brokenAt: null })
    expect(await call('costing.openLines', { ...range, dimension: 1 })).toEqual([])
    expect((await call('costing.sheet', { ...range, dimension: 1, nr: '30' })).costTotal.actual).toBe(100_000)

    // And on to another one: the first centre is empty again.
    await call('costing.assign', { clientId, entries: [id], cost1: '40' })
    expect((await call('costing.sheet', { ...range, dimension: 1, nr: '30' })).costTotal.actual).toBe(0)
    expect((await call('costing.sheet', { ...range, dimension: 1, nr: '40' })).costTotal.actual).toBe(100_000)
  })

  test('eine offene Buchung mit einem Ziel wird selbst geändert', async () => {
    const { clientId } = await company()
    const [id] = post(db, clientId, [cost('4210', 100_000)])
    await call('costing.assign', { clientId, entries: [id], cost1: '30' })
    expect(getEntry(db, clientId, id!).cost1).toBe('30')
    expect(db.value('SELECT COUNT(*) FROM costAssignments WHERE entryId = ?', [id!])).toBe(0)
  })

  test('aufgeteilt auf drei Stellen bleibt die Summe auf den Cent gleich', async () => {
    const { clientId, range } = await company()
    const [id] = post(db, clientId, [cost('4210', 100_001)])
    await call('costing.assign', { clientId, entries: [id], split: [{ cost1: '30', cost2: null, share: 1 }, { cost1: '40', cost2: null, share: 1 }, { cost1: '50', cost2: null, share: 1 }] })
    const { primary } = await call('costing.bab', range)
    expect(primary.total).toBe(100_001)
    expect(Object.values(primary.values as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(100_001)
    // The list of entries and the sheet divide alike.
    for (const nr of ['30', '40', '50']) {
      const [part] = await call('costing.sheetEntries', { ...range, dimension: 1, nr })
      expect(part).toMatchObject({ amount: (await call('costing.sheet', { ...range, dimension: 1, nr })).costTotal.actual, share: 33.3 })
    }
    // A split that names only cost units keeps the centres the entry had.
    const [other] = post(db, clientId, [cost('4120', 50_000, { cost1: '30' })])
    await call('costing.assign', { clientId, entries: [other], split: [{ cost2: 'A1', share: 60 }, { cost2: 'A2', share: 40 }] })
    expect(await call('costing.entryKeys', { clientId, id: other })).toEqual([{ cost1: '30', cost2: 'A1', share: 60 }, { cost1: '30', cost2: 'A2', share: 40 }])
  })

  test('Regel je Konto gilt für neue Buchungen, ein Storno nimmt die Aufteilung mit', async () => {
    const { clientId, range } = await company()
    const { id: keyId } = await call('costing.saveKey', { clientId, name: 'Fläche', kind: 'space', unit: null, shares: {} })
    await call('costing.saveRule', { clientId, account: '4210', cost1: null, cost2: null, keyId })
    const [id] = post(db, clientId, [cost('4210', 100_000)])
    // 50, 300, 100 and 50 of 500 m².
    const bab = await call('costing.bab', range)
    expect(bab.primary.values).toMatchObject({ 20: 10_000, 30: 60_000, 40: 20_000, 50: 10_000 })
    lock(clientId)
    reverseEntry(db, clientId, id!)
    const after = await call('costing.bab', range)
    expect(after.primary.total).toBe(0)
    expect(Object.values(after.primary.values).every((v) => v === 0)).toBe(true)
  })

  test('was es nicht gibt, wird mit Grund abgelehnt', async () => {
    const { clientId } = await company()
    const [id] = post(db, clientId, [cost('4210', 100_000, { cost1: '30' })])
    await expect(call('costing.assign', { clientId, entries: [id], cost1: '99' })).rejects.toThrow('99')
    await expect(call('costing.removeCenter', { clientId, dimension: 1, nr: '30' })).rejects.toThrow()
    await expect(call('costing.saveCenter', { clientId, dimension: 1, nr: '30', name: 'Werkstatt', ...none, parent: '30' })).rejects.toThrow('unter sich selbst')
  })
})

describe('BAB', () => {
  test('Umlage im Stufenleiterverfahren, Zuschlagssätze und Abstimmung mit der BWA', async () => {
    const { clientId, range } = await company()
    post(db, clientId, [
      cost('4210', 100_000, { cost1: '10' }), cost('4530', 40_000, { cost1: '20' }), cost('4910', 30_000, { cost1: '40' }), cost('4600', 20_000, { cost1: '50' }),
      cost('4120', 200_000, { cost1: '30', cost2: 'A1' }), cost('3000', 300_000, { cost2: 'A1' }),
    ])
    const { id: space } = await call('costing.saveKey', { clientId, name: 'Fläche', kind: 'space', unit: null, shares: {} })
    const { id: km } = await call('costing.saveKey', { clientId, name: 'Kilometer', kind: 'quantity', unit: 'km', shares: { 30: 3, 50: 1 } })
    const step = { clientId, method: 'step', percent: null, price: null, active: true }
    await call('costing.saveAllocation', { ...step, name: 'Gebäude', sender: '10', keyId: space, position: 1 })
    await call('costing.saveAllocation', { ...step, name: 'Fuhrpark', sender: '20', keyId: km, position: 2 })
    await call('costing.run', { clientId, from: '2026-03', to: '2026-03' })
    const bab = await call('costing.bab', range)
    // By hand. Building 1.000 by m² 50:300:100:50 gives 100, 600, 200, 100. Vans 400 + 100 = 500 as 3:1 gives 375 and 125.
    expect(bab.final.values).toEqual({ 10: 0, 20: 0, 30: 97_500, 40: 50_000, 50: 42_500 })
    expect(bab.final.total).toBe(190_000)
    // Production 975 on wages 2.000 is 48,75 %. Cost of production 3.000 + 2.000 + 975 = 5.975: office 500 is 8,37 %, sales 425 is 7,11 %.
    expect(bab.rates.production).toBeCloseTo(48.75, 2)
    expect(bab.rates.admin).toBeCloseTo(8.37, 2)
    expect(bab.rates.sales).toBeCloseTo(7.11, 2)
    expect(bab.check).toMatchObject({ bwa: 690_000, total: 690_000 })

    expect((await call('costing.runs', { clientId, fiscalYearId: range.fiscalYearId })).map((r: any) => [r.month, Boolean(r.stale)])).toEqual([['2026-03', false]])
    post(db, clientId, [cost('4210', 5_000, { cost1: '10' })])
    expect((await call('costing.runs', { clientId, fiscalYearId: range.fiscalYearId }))[0].stale).toBeTruthy()
    await call('costing.undoRun', { clientId, from: '2026-03', to: '2026-03' })
    expect((await call('costing.bab', range)).final.values[10]).toBe(105_000)
  })

  test('kalkulatorische Kosten ändern die Kostenrechnung, nicht die Bilanz', async () => {
    const { clientId, fy, range } = await company()
    post(db, clientId, [cost('4210', 100_000, { cost1: '10' })])
    const books = () => ({ profit: position(hgbStatement(db, clientId, fy), 'guv.17')!.amount, rent: balances(db, clientId, fy).get('4210')!.balance })
    const before = books()
    // 120.000 in 10 years are 1.000 a month; 5 % on 60.000 are 250 a month.
    const item = { clientId, rate: null, years: null, start: '2026-01', end: null, active: true }
    await call('costing.saveImputed', { ...item, kind: 'depreciation', name: 'Maschinen', base: 12_000_000, years: 10, cost1: '30' })
    await call('costing.saveImputed', { ...item, kind: 'interest', name: 'Kapital', base: 6_000_000, rate: 5, cost1: '40' })
    expect(await call('costing.postImputed', { clientId, from: '2026-01', to: '2026-03' })).toEqual({ entries: 6, amount: 375_000 })
    expect(await call('costing.postImputed', { clientId, from: '2026-01', to: '2026-03' })).toEqual({ entries: 0, amount: 0 })
    expect(books()).toEqual(before)
    const bab = await call('costing.bab', range)
    expect(bab.primary.values).toMatchObject({ 10: 100_000, 30: 300_000, 40: 75_000 })
    expect(bab.check).toMatchObject({ bwa: 100_000, imputed: 375_000, total: 475_000 })
    // Taken back after they were locked: by reversals, and they can be booked again.
    lock(clientId)
    await call('costing.undoImputed', { clientId, from: '2026-01', to: '2026-03' })
    expect((await call('costing.bab', range)).primary.total).toBe(100_000)
    expect((await call('costing.postImputed', { clientId, from: '2026-01', to: '2026-01' })).entries).toBe(2)
  })
})

test('Deckungsbeitrag je Kostenträger und Projekt mit Gemeinkosten', async () => {
  const { clientId, range } = await company()
  await call('costing.saveCenter', { clientId, dimension: 2, nr: 'A1', name: 'Auftrag A1', ...none, planRevenue: 900_000, planCost: 500_000 })
  post(db, clientId, [
    { date: '2026-03-05', amount: 1_190_000, side: 'S', account: '10001', contra: '8400', cost2: 'A1', doc1: '1' },
    cost('3400', 357_000, { cost2: 'A1' }), cost('4120', 200_000, { cost1: '30', cost2: 'A1' }), cost('4210', 100_000, { cost1: '10' }),
  ])
  await call('costing.saveSettings', { clientId, wages: ['4120'], interest: false, rates: { material: 10, production: 50, admin: 0, sales: 0 } })
  const { rows } = await call('costing.margins', range)
  const sums = rows.filter((r: any) => r.kind === 'sum').map((r: any) => [r.values.A1, r.total])
  // Income 10.000, material 3.000, wages 2.000; the rent belongs to no order.
  expect(sums).toEqual([[1_000_000, 1_000_000], [700_000, 700_000], [500_000, 500_000], [500_000, 400_000]])
  const [project] = await call('costing.projects', { clientId })
  // Overhead 10 % of 3.000 and 50 % of 2.000.
  expect(project).toMatchObject({ nr: 'A1', revenue: 1_000_000, material: 300_000, wages: 200_000, overhead: 130_000, result: 370_000 })
  expect(project.used).toBeCloseTo(126, 1)
})

test('nichts zählt doppelt: die Ergebnisse aller Aufträge geben das Ergebnis des Betriebs', async () => {
  const { clientId, range } = await company()
  const sale = (nr: string, amount: number) => ({ date: '2026-03-05', amount, side: 'S' as const, account: '1200', contra: '8400', cost2: nr })
  post(db, clientId, [
    sale('A1', 11_900_000), sale('A2', 5_950_000), cost('3400', 2_380_000, { cost2: 'A1' }), cost('3400', 1_190_000, { cost2: 'A2' }),
    cost('4120', 2_000_000, { cost1: '30', cost2: 'A1' }), cost('4120', 1_000_000, { cost1: '30', cost2: 'A2' }),
    // Social cost once as overhead of the workshop and once booked straight on an order, with a centre as well.
    cost('4130', 300_000, { cost1: '30' }), cost('4130', 400_000, { cost1: '30', cost2: 'A1' }), cost('4910', 500_000, { cost1: '40' }), cost('4600', 250_000, { cost1: '50' }),
  ])
  const bab = await call('costing.bab', range)
  expect([bab.primary.total, bab.direct.wages.total, bab.direct.other.total, bab.direct.material]).toEqual([1_050_000, 3_000_000, 400_000, 3_000_000])
  expect(bab.check.total).toBe(bab.check.bwa)
  await call('costing.saveSettings', { clientId, wages: ['4120'], interest: false, rates: bab.rates })
  const all = await call('costing.projects', { clientId })
  // Turnover 150.000 less 74.500 of cost; the rates are rounded to a hundredth of a percent.
  const total = all.reduce((n: number, p: any) => n + p.result, 0)
  expect(Math.abs(total - (15_000_000 - 7_450_000))).toBeLessThan(1_000)
  // The sheet shows the split booking of A1 once.
  await call('costing.assign', { clientId, entries: [db.value('SELECT id FROM entries WHERE clientId = ? AND contra = ? OR clientId = ? AND account = ? ORDER BY id LIMIT 1', [clientId, '4130', clientId, '4130'])], split: [{ cost1: '30', cost2: 'A1', share: 50 }, { cost1: '30', cost2: 'A2', share: 50 }] })
  expect((await call('costing.sheetEntries', { ...range, dimension: 1, nr: '30', account: '4130' })).map((e: any) => [e.amount, e.share]).sort()).toEqual([[300_000, null], [400_000, null]])
})

describe('Rechte', () => {
  test('Buchungen, Schlüssel und Pläne eines anderen Mandanten sind nicht erreichbar', async () => {
    const mine = await company()
    const other = await company()
    const [foreign] = post(db, other.clientId, [cost('4210', 100_000)])
    const { id: keyId } = await call('costing.saveKey', { clientId: other.clientId, name: 'Fläche', kind: 'space', unit: null, shares: {} })
    const { clientId } = mine
    await expect(call('costing.assign', { clientId, entries: [foreign], cost1: '30' })).rejects.toThrow()
    await expect(call('costing.entryKeys', { clientId, id: foreign })).rejects.toThrow()
    await expect(call('costing.saveRule', { clientId, account: '4210', cost1: null, cost2: null, keyId })).rejects.toThrow()
    await expect(call('costing.saveAllocation', { clientId, method: 'step', percent: null, price: null, active: true, name: 'X', sender: '10', keyId, position: 1 })).rejects.toThrow()
    await expect(call('costing.removeKey', { clientId, id: keyId })).rejects.toThrow()
    await expect(call('costing.bab', { ...mine.range, fiscalYearId: other.fy.id })).rejects.toThrow()
    expect((await w.fetch(`costing/${clientId}/bab?fy=${other.fy.id}&from=2026-01-01&to=2026-12-31`)).status).toBeGreaterThanOrEqual(400)
  })

  test('wer nur lesen darf, ändert nichts, und wer den Mandanten nicht hat, sieht nichts', async () => {
    const { clientId, range } = await company()
    const reader = await person(w, { email: 'leser@test.example', clients: [{ clientId, perms: { rewe: 'read' } }] })
    expect((await reader.call('costing.centers', { clientId, dimension: 1 })).length).toBe(5)
    await expect(reader.call('costing.run', { clientId, from: '2026-01', to: '2026-01' })).rejects.toThrow('Recht')
    await expect(reader.call('costing.plans', { clientId })).rejects.toThrow('Recht')
    const other = testClient(db)
    await expect(reader.call('costing.centers', { clientId: other.id, dimension: 1 })).rejects.toThrow()
    const query = `fy=${range.fiscalYearId}&from=2026-01-01&to=2026-12-31`
    expect((await reader.fetch(`costing/${clientId}/bab?${query}`)).status).toBe(200)
    expect((await reader.fetch(`costing/${clientId}/liquiditaet`)).status).toBe(403)
    expect((await reader.fetch(`costing/${other.id}/bab?${query}`)).status).toBeGreaterThanOrEqual(403)
  })
})
