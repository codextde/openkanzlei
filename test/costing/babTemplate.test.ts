import { describe, expect, test } from 'bun:test'
import { buildTemplateSheet, type TemplateCost, type TemplateData, templateProblem } from '../../src/core/costing/babTemplate.ts'
import { sum } from '../../src/core/money.ts'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { person } from '../admin/actors.ts'
import { testClient, world } from '../helpers.ts'

const w = await world()
const { db, call } = w
const none = { parent: null, type: null, groupName: null, responsible: null, space: null, staff: null, start: null, end: null, partnerId: null, planRevenue: null, planCost: null, status: null, note: null }
const cost = (account: string, amount: number, more: Partial<EntryInput> = {}): EntryInput => ({ date: '2026-03-10', amount, side: 'S', account, contra: '1200', ...more })
const total = (values: Record<string, number>) => sum(Object.values(values))

/** Own rows, office and sales in one column, own steps, a rate per machine hour. */
const workshop = (space: number, km: number, hours: number): TemplateData => ({
  rows: [
    { id: 'r1', label: 'Räume', kind: 'cost', bwa: ['raum'], accounts: [] },
    { id: 'r2', label: 'Fahrzeuge', kind: 'cost', bwa: [], accounts: ['4500-4599'] },
    { id: 'r3', label: 'Betrieb', kind: 'sum', bwa: [], accounts: [] },
    { id: 'r4', label: 'Post', kind: 'cost', bwa: [], accounts: ['4910'] },
  ],
  columns: [
    { id: 'c1', label: 'Gebäude', centers: ['10'] }, { id: 'c2', label: 'Fuhrpark', centers: ['20'] }, { id: 'c3', label: 'Werkstatt', centers: ['30'] }, { id: 'c4', label: 'Büro und Vertrieb', centers: ['40', '50'] },
  ],
  allocation: { source: 'own', steps: [{ name: 'Gebäude', column: 'c1', keyId: space, percent: null }, { name: 'Fuhrpark', column: 'c2', keyId: km, percent: null }] },
  rates: [
    { id: 's1', label: 'Fertigung', columns: ['c3'], base: 'wages', keyId: null, perMonth: false, use: 'production' },
    { id: 's2', label: 'Maschinenstunde', columns: ['c3'], base: 'key', keyId: hours, perMonth: true, use: null },
    { id: 's3', label: 'Verwaltung und Vertrieb', columns: ['c4'], base: 'productionCost', keyId: null, perMonth: false, use: 'admin' },
  ],
})

async function company(overrides: Parameters<typeof testClient>[1] = {}) {
  const c = testClient(db, overrides)
  const clientId = c.id
  const fy = fiscalYearAt(db, clientId, '2026-03-01')!
  const center = (nr: string, name: string, more: object) => call('costing.saveCenter', { clientId, dimension: 1, nr, name, ...none, ...more })
  await center('10', 'Gebäude', { area: 'general' })
  await center('20', 'Fuhrpark', { area: 'general', space: 50 })
  await center('30', 'Werkstatt', { area: 'production', space: 300 })
  await center('40', 'Büro', { area: 'admin', space: 100 })
  await center('50', 'Vertrieb', { area: 'sales', space: 50 })
  await call('costing.saveCenter', { clientId, dimension: 2, nr: 'A1', name: 'Auftrag', ...none })
  const key = async (name: string, kind: string, shares: object, unit: string | null = null) => (await call('costing.saveKey', { clientId, name, kind, unit, shares })).id as number
  const keys = { space: await key('Fläche', 'space', {}), km: await key('Kilometer', 'quantity', { 30: 3, 50: 1 }, 'km'), hours: await key('Maschinenstunden', 'quantity', { 30: 25 }, 'h') }
  return { c, clientId, fy, keys, range: { clientId, fiscalYearId: fy.id, from: '2026-01-01', to: '2026-12-31' } }
}
const bookings = (clientId: number) =>
  post(db, clientId, [
    cost('4210', 100_000, { cost1: '10' }), cost('4530', 40_000, { cost1: '20' }), cost('4910', 30_000, { cost1: '40' }), cost('4600', 20_000, { cost1: '50' }),
    cost('4120', 200_000, { cost1: '30', cost2: 'A1' }), cost('3000', 300_000, { cost2: 'A1' }),
  ])

describe('Eigene Vorlage für den BAB', () => {
  test('eigene Zeilen, Spalten, Umlagen und Sätze, von Hand gerechnet', async () => {
    const { clientId, keys, range } = await company()
    bookings(clientId)
    const { id } = await call('costing.saveBabTemplate', { clientId, name: 'Werkstattbogen', data: workshop(keys.space, keys.km, keys.hours) })
    const s = await call('costing.templateBab', { ...range, template: id })
    expect(s.rows.map((r: any) => [r.label, r.kind, r.total])).toEqual([['Räume', 'cost', 100_000], ['Fahrzeuge', 'cost', 40_000], ['Betrieb', 'sum', 140_000], ['Post', 'cost', 30_000], ['Nicht zugeordnete Konten', 'cost', 20_000]])
    expect(s.rows[4].accounts.map((a: any) => a.id)).toEqual(['4600'])
    // Building 1.000 by m², 50 : 300 : 150, gives 100, 600, 300. Vans 400 + 100 = 500 as 3 : 1 give 375 and 125.
    expect(s.allocations.map((a: any) => [a.label, a.values])).toEqual([['Gebäude', { c1: -100_000, c2: 10_000, c3: 60_000, c4: 30_000 }], ['Fuhrpark', { c2: -50_000, c3: 37_500, c4: 12_500 }]])
    expect(s.final.values).toEqual({ c1: 0, c2: 0, c3: 97_500, c4: 92_500 })
    // 975 on wages of 2.000 are 48,75 %. 25 hours in each of 12 months are 300, so 3,25 an hour. Cost of production is 3.000 + 2.000 + 975; 925 on it are 15,48 %.
    expect(s.rates.map((r: any) => [r.label, r.overhead, r.base, r.rate, r.unitCost])).toEqual([
      ['Fertigung', 97_500, 200_000, 48.75, null], ['Maschinenstunde', 97_500, null, null, 325], ['Verwaltung und Vertrieb', 92_500, 597_500, 15.48, null],
    ])
    expect(s.rates[1]).toMatchObject({ quantity: 300, unit: 'h' })
    expect(s.check).toMatchObject({ bwa: 690_000, total: 690_000 })
    // Nothing was booked for it.
    expect((await call('costing.bab', range)).allocations).toEqual([])
    // Down to the entries behind a figure.
    expect((await call('costing.templateEntries', { ...range, template: id, column: 'c4' })).map((e: any) => [e.account, e.cost, e.amount]).sort()).toEqual([['4600', '50', 20_000], ['4910', '40', 30_000]])
    expect((await call('costing.templateEntries', { ...range, template: id, column: 'c4', account: '4600' })).length).toBe(1)
    expect(await call('costing.templateEntries', { ...range, template: id, column: 'c3' })).toEqual([])
  })

  test('die Standardvorlage zeigt dasselbe wie der BAB ohne Vorlage', async () => {
    const { clientId, keys, range } = await company()
    bookings(clientId)
    post(db, clientId, [cost('4930', 7_000), cost('4130', 9_000, { cost1: '30' })])
    const step = { clientId, method: 'step', percent: null, price: null, active: true }
    await call('costing.saveAllocation', { ...step, name: 'Gebäude', sender: '10', keyId: keys.space, position: 1 })
    await call('costing.saveAllocation', { ...step, name: 'Fuhrpark', sender: '20', keyId: keys.km, position: 2 })
    await call('costing.run', { clientId, from: '2026-03', to: '2026-03' })
    const { data } = await call('costing.newBabTemplate', { clientId })
    const { id } = await call('costing.saveBabTemplate', { clientId, name: 'Standard, geändert', data })
    const own = await call('costing.templateBab', { ...range, template: id })
    const bab = await call('costing.bab', range)
    const byName = (values: Record<string, number>) => Object.fromEntries(own.columns.map((c: any) => [c.centers[0], values[c.id] ?? 0]))
    expect(byName(own.final.values)).toEqual(bab.final.values)
    expect([own.primary.total, own.primary.open, own.productionCost]).toEqual([bab.primary.total, 7_000, bab.productionCost])
    // No centre works for material here, so the form has no rate for it.
    expect(own.rates.map((r: any) => [r.use, r.rate])).toEqual([['production', bab.rates.production], ['admin', bab.rates.admin], ['sales', bab.rates.sales]])
    expect(own.rows.filter((r: any) => r.total).map((r: any) => [r.label, r.total])).toEqual(bab.rows.map((r: any) => [r.label, r.total]))
    expect(own.check).toEqual(bab.check)
  })

  test('nichts geht verloren, gleich wie die Vorlage aussieht', () => {
    let seed = 7
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const accounts = [['4100', 'personal'], ['4210', 'raum'], ['4240', 'raum'], ['4530', 'kfz'], ['4600', 'werbung_reise'], ['4910', 'sonstige'], ['4980', 'sonstige']] as const
    const nrs = ['10', '20', '30', '31', '32', '40', '50', '99', null]
    for (let round = 0; round < 60; round++) {
      const costs = Array.from({ length: 40 }, (): TemplateCost => {
        const [account, bwa] = accounts[next(accounts.length)]!
        return { account, name: account, bwa, center: nrs[next(nrs.length)]!, kind: ([null, null, null, 'wages', 'other', 'material'] as const)[next(6)]!, amount: next(100_000) - 20_000 }
      })
      const t: TemplateData = {
        rows: [
          ...(next(2) ? [{ id: 'a', label: 'A', kind: 'cost' as const, bwa: ['raum'], accounts: [] }] : []), { id: 'z', label: 'Z', kind: 'sum', bwa: [], accounts: [] },
          ...(next(2) ? [{ id: 'b', label: 'B', kind: 'cost' as const, bwa: ['kfz'], accounts: ['4240', '4900-4970'] }] : []), { id: 'c', label: 'C', kind: 'cost', bwa: ['personal'], accounts: [] },
        ],
        columns: [{ id: 'x', label: 'X', centers: ['10', '30'] }, ...(next(2) ? [{ id: 'y', label: 'Y', centers: ['31', '20'] }] : [])],
        allocation: next(2) ? { source: 'runs' } : { source: 'own', steps: [{ name: 'U1', column: 'x', keyId: 1, percent: 40 }, { name: 'U2', column: 'x', keyId: 2, percent: null }] },
        rates: [{ id: 'r', label: 'R', columns: ['x'], base: 'wages', keyId: null, perMonth: false, use: null }],
      }
      expect(templateProblem(t)).toBeNull()
      const s = buildTemplateSheet(t, {
        costs, months: 3, path: (nr) => (nr === '31' || nr === '32' ? ['30', nr] : [nr]), weights: (key) => (key === 1 ? 'costs' : { 20: 1, 31: 2, 40: 3 }),
        runs: [{ name: 'Lauf', sender: '10', receiver: '40', amount: 1_234 }, { name: 'Lauf', sender: '10', receiver: '32', amount: 99 }],
      })
      const all = sum(costs.map((c) => c.amount))
      expect(s.primary.total + s.direct.material + s.direct.wages.total + s.direct.other.total).toBe(all)
      for (const line of [...s.rows, s.primary, s.final, s.direct.wages, s.direct.other]) expect(total(line.values) + line.open).toBe(line.total)
      for (const a of s.allocations) expect(total(a.values)).toBe(0)
      expect(s.final.total).toBe(s.primary.total)
      expect(sum(s.rows.filter((r) => r.kind === 'cost').map((r) => r.total))).toBe(s.primary.total)
      expect(s.unrated + s.final.values.x!).toBe(s.final.total)
      // Every value stands in a column that is shown.
      const shown = new Set(s.columns.map((c) => c.id))
      for (const line of [...s.rows, s.final, ...s.allocations]) for (const [id, v] of Object.entries(line.values)) if (v) expect(shown.has(id)).toBe(true)
    }
  })

  test('doppelt zugeordnet wird mit Grund abgelehnt', async () => {
    const { clientId, keys } = await company()
    const base = workshop(keys.space, keys.km, keys.hours)
    const save = (change: Partial<TemplateData>, name = 'X') => call('costing.saveBabTemplate', { clientId, name, data: { ...base, ...change } })
    const row = (id: string, more: object) => ({ id, label: id, kind: 'cost' as const, bwa: [], accounts: [], ...more })
    await expect(save({ rows: [row('A', { accounts: ['4500-4599'] }), row('B', { accounts: ['4530'] })] })).rejects.toThrow('4530')
    await expect(save({ rows: [row('A', { bwa: ['raum'] }), row('B', { bwa: ['raum'] })] })).rejects.toThrow('Raumkosten')
    await expect(save({ rows: [row('A', {})] })).rejects.toThrow('keine Konten')
    await expect(save({ rows: [row('A', { accounts: ['4599-4500'] })] })).rejects.toThrow('4599-4500')
    await expect(save({ columns: [{ id: 'c1', label: 'Eins', centers: ['10'] }, { id: 'c2', label: 'Zwei', centers: ['20', '10'] }] })).rejects.toThrow('Kostenstelle 10')
    await expect(save({ allocation: { source: 'own', steps: [{ name: 'U', column: 'c9', keyId: keys.km, percent: null }] } })).rejects.toThrow('Spalte')
    await expect(save({ allocation: { source: 'own', steps: [{ name: 'U', column: 'c1', keyId: keys.km, percent: null }, { name: 'V', column: 'c1', keyId: keys.km, percent: null }] } })).rejects.toThrow('schon ganz umgelegt')
    await expect(save({ rates: [{ ...base.rates[1]!, keyId: null }] })).rejects.toThrow('Schlüssel')
    await save({})
    await expect(save({})).rejects.toThrow('gibt es schon')
    await expect(call('costing.removeKey', { clientId, id: keys.hours })).rejects.toThrow('noch verwendet')
  })

  test('zwei Leute überschreiben sich nicht, eine Vorlage ist die Vorgabe', async () => {
    const { clientId, keys } = await company()
    const data = workshop(keys.space, keys.km, keys.hours)
    const { id, updatedAt } = await call('costing.saveBabTemplate', { clientId, name: 'Eins', data })
    const second = await call('costing.saveBabTemplate', { clientId, id, name: 'Eins neu', data, updatedAt })
    expect(second.updatedAt).not.toBe(updatedAt)
    await expect(call('costing.saveBabTemplate', { clientId, id, name: 'Alt', data, updatedAt })).rejects.toThrow('inzwischen')
    const { id: other } = await call('costing.saveBabTemplate', { clientId, name: 'Zwei', data })
    await call('costing.activateBabTemplate', { clientId, id })
    await call('costing.activateBabTemplate', { clientId, id: other })
    expect((await call('costing.babTemplates', { clientId })).map((t: any) => [t.name, Boolean(t.active)])).toEqual([['Eins neu', false], ['Zwei', true]])
    await call('costing.activateBabTemplate', { clientId, id: null })
    await call('costing.removeBabTemplate', { clientId, id })
    expect((await call('costing.babTemplates', { clientId })).map((t: any) => [t.name, Boolean(t.active)])).toEqual([['Zwei', false]])
  })

  test('auf andere Mandanten übertragen: Schlüssel nach Namen, Fehlendes wird genannt', async () => {
    const { clientId, keys } = await company()
    const { id } = await call('costing.saveBabTemplate', { clientId, name: 'Werkstattbogen', data: workshop(keys.space, keys.km, keys.hours) })
    // Same centres but for the sales office, a key of the same name, and the other chart of accounts.
    const twin = testClient(db, { name: 'Zwilling GmbH' })
    for (const nr of ['10', '20', '30', '40']) await call('costing.saveCenter', { clientId: twin.id, dimension: 1, nr, name: nr, ...none, area: nr === '30' ? 'production' : 'general' })
    const { id: ownKm } = await call('costing.saveKey', { clientId: twin.id, name: 'kilometer', kind: 'quantity', unit: 'km', shares: { 30: 9 } })
    const foreign = testClient(db, { name: 'Andere GmbH', chart: 'skr04' })
    const result = await call('costing.copyBabTemplate', { clientId, id, to: [twin.id, foreign.id], replace: false })
    expect(result.map((r: any) => [r.name, r.keys, r.centers, r.accounts])).toEqual([['Zwilling GmbH', ['Fläche', 'Maschinenstunden'], ['50'], []], ['Andere GmbH', ['Fläche', 'Kilometer', 'Maschinenstunden'], ['10', '20', '30', '40', '50'], ['4500-4599', '4910']]])
    expect(result[1].empty).toEqual(['Kilometer', 'Maschinenstunden'])
    const [copy] = await call('costing.babTemplates', { clientId: twin.id })
    const there = await call('costing.keys', { clientId: twin.id })
    expect(copy.data.allocation.steps[1].keyId).toBe(ownKm)
    expect(copy.data.allocation.steps[0].keyId).toBe(there.find((k: any) => k.name === 'Fläche').id)
    // The hours of the workshop here say nothing about the one there.
    expect(there.find((k: any) => k.name === 'Maschinenstunden')).toMatchObject({ kind: 'quantity', unit: 'h', shares: {} })
    // Rows of single accounts mean something else in the other chart.
    expect((await call('costing.babTemplates', { clientId: foreign.id }))[0].data.rows.map((r: any) => r.label)).toEqual(['Räume', 'Betrieb'])
    // The copy works at once.
    bookings(twin.id)
    const fy = fiscalYearAt(db, twin.id, '2026-03-01')!
    const s = await call('costing.templateBab', { clientId: twin.id, fiscalYearId: fy.id, from: '2026-01-01', to: '2026-12-31', template: copy.id })
    expect([s.check.total, s.check.bwa]).toEqual([690_000, 690_000])

    await expect(call('costing.copyBabTemplate', { clientId, id, to: [twin.id], replace: false })).rejects.toThrow('Zwilling GmbH')
    await call('costing.copyBabTemplate', { clientId, id, to: [twin.id], replace: true })
    expect((await call('costing.babTemplates', { clientId: twin.id })).length).toBe(1)
    expect((await call('costing.keys', { clientId: twin.id })).length).toBe(3)
  })

  test('Vorlagen anderer Mandanten sind nicht erreichbar, PDF und Excel folgen der Vorlage', async () => {
    const mine = await company()
    const other = await company()
    const data = workshop(other.keys.space, other.keys.km, other.keys.hours)
    const { id: foreign } = await call('costing.saveBabTemplate', { clientId: other.clientId, name: 'Fremd', data })
    const { clientId, range, keys } = mine
    await expect(call('costing.templateBab', { ...range, template: foreign })).rejects.toThrow('gibt es nicht')
    await expect(call('costing.templateEntries', { ...range, template: foreign, column: 'c1' })).rejects.toThrow('gibt es nicht')
    await expect(call('costing.activateBabTemplate', { clientId, id: foreign })).rejects.toThrow('gibt es nicht')
    await expect(call('costing.removeBabTemplate', { clientId, id: foreign })).rejects.toThrow('gibt es nicht')
    await expect(call('costing.copyBabTemplate', { clientId, id: foreign, to: [clientId], replace: false })).rejects.toThrow('gibt es nicht')
    // Keys of another client are refused as well.
    await expect(call('costing.saveBabTemplate', { clientId, name: 'Fremde Schlüssel', data })).rejects.toThrow('Schlüssel')

    const { id } = await call('costing.saveBabTemplate', { clientId, name: 'Meine', data: workshop(keys.space, keys.km, keys.hours) })
    const reader = await person(w, { email: 'vorlage-leser@test.example', clients: [{ clientId, perms: { rewe: 'read' } }, { clientId: other.clientId, perms: { rewe: 'read' } }] })
    expect((await reader.call('costing.templateBab', { ...range, template: id })).columns.length).toBe(4)
    await expect(reader.call('costing.saveBabTemplate', { clientId, name: 'Neu', data: workshop(keys.space, keys.km, keys.hours) })).rejects.toThrow('Recht')
    const writer = await person(w, { email: 'vorlage-schreiber@test.example', clients: [{ clientId, perms: { rewe: 'write' } }, { clientId: other.clientId, perms: { rewe: 'read' } }] })
    expect((await writer.call('costing.babTemplateTargets', { clientId, name: 'Meine' })).map((t: any) => t.id)).toEqual([])
    await expect(writer.call('costing.copyBabTemplate', { clientId, id, to: [other.clientId], replace: false })).rejects.toThrow('Recht')

    bookings(clientId)
    const query = `fy=${range.fiscalYearId}&from=2026-01-01&to=2026-12-31&template=${id}`
    for (const format of ['pdf', 'xlsx']) expect((await w.fetch(`costing/${clientId}/bab?${query}&format=${format}`)).status).toBe(200)
    expect((await w.fetch(`costing/${clientId}/bab?${query.replace(/\d+$/, String(foreign))}&format=pdf`)).status).toBe(400)
  })
})
