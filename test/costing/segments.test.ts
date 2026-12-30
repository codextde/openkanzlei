import { describe, expect, test } from 'bun:test'
import { noFigures, type SegmentPlan, shownSegments, testSegments } from '../../src/core/costing/segments.ts'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { groupReportOf } from '../../src/server/modules/costing/groupReport.ts'
import { requireGroup } from '../../src/server/modules/costing/members.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { testClient, world } from '../helpers.ts'

const w = await world()
const { db, call } = w
const end = '2026-12-31'
const entry = (date: string, euro: number, account: string, contra: string, more: Partial<EntryInput> = {}): EntryInput => ({ date, amount: euro * 100, side: 'S', account, contra, ...more })
const segment = (id: string, name: string, more = {}) => ({ id, name, text: `${name} für Betriebe`, always: false, ...more })

/** A trading company with a small service, two workshops that also sell to each other, and 30 % of another company. */
async function group() {
  const [trade, shop, mill, other] = ['Handel GmbH', 'Werkstatt GmbH', 'Sägewerk GmbH', 'Makler GmbH'].map((name) => testClient(db, { name })) as [ReturnType<typeof testClient>, ReturnType<typeof testClient>, ReturnType<typeof testClient>, ReturnType<typeof testClient>]
  for (const [nr, name] of [['10', 'Verkauf'], ['20', 'Beratung']]) await call('costing.saveCenter', { clientId: trade.id, dimension: 1, nr, name, parent: null, type: null, groupName: null, responsible: null, space: null, staff: null, start: null, end: null, partnerId: null, planRevenue: null, planCost: null, status: null, note: null })
  post(db, trade.id, [
    entry('2026-01-01', 300_000, '1200', '0800'), entry('2026-01-01', 110_000, '0500', '1200'), entry('2026-01-01', 10_000, '0510', '1200'),
    entry('2026-03-01', 100_000, '1200', '8100', { cost1: '10' }), entry('2026-03-01', 40_000, '4120', '1200', { cost1: '10' }), entry('2026-04-01', 20_000, '3200', '70001', { cost1: '10', doc1: 'W1' }),
    entry('2026-05-01', 8_000, '1200', '8100', { cost1: '20' }), entry('2026-05-01', 5_000, '4120', '1200', { cost1: '20' }), entry('2026-06-01', 3_000, '4120', '1200'), entry('2026-06-01', 1_000, '2120', '1200'),
  ])
  post(db, shop.id, [entry('2026-01-01', 50_000, '1200', '0800'), entry('2026-03-01', 50_000, '1200', '8100'), entry('2026-03-01', 30_000, '4120', '1200'), entry('2026-04-01', 20_000, '10001', '8100', { doc1: 'W1' }), entry('2026-04-02', 10_000, '3200', '70001', { doc1: 'S1' })])
  post(db, mill.id, [entry('2026-01-01', 50_000, '1200', '0800'), entry('2026-04-02', 10_000, '10001', '8100', { doc1: 'S1' }), entry('2026-05-01', 6_000, '4120', '1200')])
  const { id } = await call('costing.saveGroup', { name: 'Holzgruppe', parentId: trade.id, taxRate: 30 })
  const base = { groupId: id, share: 100, acquired: '2026-01-01', reserves: 0, reserveYears: 10, goodwillYears: 10, currency: 'EUR', equityRate: 1, rates: [] }
  await call('costing.saveMember', { ...base, clientId: shop.id, price: 6_000_000, equity: 5_000_000 })
  await call('costing.saveMember', { ...base, clientId: mill.id, price: 5_000_000, equity: 5_000_000 })
  await call('costing.saveMember', { ...base, clientId: other.id, share: 30, price: 1_000_000, equity: 2_000_000, figures: [{ year: end, equity: 2_500_000, result: 500_000, paid: 0 }] })
  for (const [clientId, account, otherId] of [[trade.id, '70001', shop.id], [shop.id, '10001', trade.id], [shop.id, '70001', mill.id], [mill.id, '10001', shop.id]]) await call('costing.saveLink', { groupId: id, clientId, account, otherId })
  const plan: SegmentPlan = {
    on: true, pricing: 'wie unter fremden Dritten', segments: [segment('s1', 'Handel'), segment('s2', 'Fertigung'), segment('s3', 'Beratung')],
    companies: { [shop.id]: 's2', [mill.id]: 's2', [other.id]: 's1' }, centers: { [trade.id]: { dimension: 1, of: { 10: 's1', 20: 's3' }, assets: { s1: 90, s3: 10 } } },
  }
  await call('costing.saveSegments', { id, plan })
  return { id, plan, trade, shop, report: () => groupReportOf(db, requireGroup({ db, can: () => true }, id, 'read'), end) }
}

describe('§ 297 Abs. 1 Satz 2 HGB, DRS 28: segment report', () => {
  test('figures of the segments, and the way to the group', async () => {
    const r = (await group()).report()
    expect(r.checks.filter((c) => !c.ok)).toEqual([])
    const [trade, shops, rest] = r.segments!.now.segments.map((s) => ({ name: s.name, ...Object.fromEntries(Object.entries(s.figures).map(([k, v]) => [k, v / 100])) }))
    // The trading company keeps nine tenths of its 239.000, and the holding at 10.000 + 1.500 − 400.
    expect(trade).toMatchObject({ name: 'Handel', external: 100_000, internal: 0, result: 40_000, assets: 226_200, debts: 18_000, associates: 1_100, holdings: 11_100 })
    // 10.000 between the workshops fall away inside the segment, 20.000 went to the trading company.
    expect(shops).toMatchObject({ name: 'Fertigung', external: 50_000, internal: 20_000, revenue: 70_000, result: 34_000, assets: 134_000, debts: 0 })
    expect(rest).toMatchObject({ name: 'Alle sonstigen Segmente', external: 8_000, result: 3_000, assets: 23_900, debts: 2_000 })
    // Not assigned 3.000 of wages; goodwill of 10.000 with a tenth written off; the claim of 20.000.
    expect(r.segments!.now.steps.map((s) => [s.label.split(':')[0], ...Object.values(s.values).map((v) => v && v / 100)])).toEqual([
      ['Summe der Segmente', 178_000, 77_000, 384_100, 20_000], ['Keinem Segment zugeordnet', 0, -3_000, 0, 0], ['Kapitalkonsolidierung', 0, -1_000, 9_000, 0], ['Forderungen und Schulden zwischen den Segmenten', 0, 0, -20_000, -20_000],
      ['Umsätze zwischen den Segmenten', -20_000, 0, 0, 0], ['Konzern, Ergebnis vor Beteiligungen, Zinsen und Steuern', 158_000, 73_000, 373_100, 0], ['Beteiligungen und Zinsen', null, 100, null, null], ['Konzernjahresergebnis', null, 73_100, null, null],
    ])
    expect([r.figures['guv.1'], r.figures['guv.17'], r.sheet.balance.aktiva]).toEqual([15_800_000, 7_310_000, 37_310_000])
  })

  test('it goes into the document and replaces the breakdown of sales (§ 314 Abs. 2 HGB)', async () => {
    const { id, plan } = await group()
    await call('costing.saveGroupAnswers', { id, end, flags: { freiwillig: false } })
    const notes = await call('costing.groupNotes', { id, end, paper: 'anhang' })
    const items = notes.sections.flatMap((s: any) => s.items)
    expect(items.some((i: any) => i.id === 'guv.umsatz')).toBe(false)
    expect(JSON.stringify(items)).toContain('Eigenkapitalspiegel und Segmentberichterstattung')
    const report = await call('costing.groupReport', { id, end })
    expect(report.segments.tables.map((t: any) => t.heading)).toEqual(['Segmente 31.12.2026', 'Überleitung zu den Zahlen des Konzerns', 'Welche Segmente einzeln stehen'])
    for (const path of [`consolidation/${id}/report?end=${end}`, `consolidation/${id}?end=${end}&format=xlsx`]) expect((await w.fetch(path)).status).toBe(200)
    await call('costing.saveSegments', { id, plan: { ...plan, pricing: '', segments: plan.segments.map((s) => ({ ...s, text: '' })) } })
    expect((await call('costing.groupNotes', { id, end, paper: 'anhang' })).missing.slice(0, 4)).toEqual(['Beschreibung des Segments Handel', 'Beschreibung des Segments Fertigung', 'Beschreibung des Segments Beratung', 'Preise zwischen den Segmenten'])
    await call('costing.saveSegments', { id, plan: { ...plan, on: false } })
    expect((await call('costing.groupReport', { id, end })).segments).toBeNull()
  })

  test('a company without a segment is named, wrong plans are refused', async () => {
    const { id, plan, shop } = await group()
    const { [shop.id]: _, ...companies } = plan.companies
    await call('costing.saveSegments', { id, plan: { ...plan, companies } })
    const r = groupReportOf(db, requireGroup({ db, can: () => true }, id, 'read'), end)
    expect(r.checks.filter((c) => !c.ok).map((c) => [c.id, c.detail.split('.')[0]])).toEqual([['segmentOpen', 'Werkstatt GmbH']])
    await expect(call('costing.saveSegments', { id, plan: { ...plan, segments: plan.segments.slice(0, 1) } })).rejects.toThrow('mindestens zwei')
    await expect(call('costing.saveSegments', { id, plan: { ...plan, companies: { 99999: 's1' } } })).rejects.toThrow('gehört nicht')
  })

  test('a tenth of sales, result or assets; three quarters of the sales with others', () => {
    const plan: SegmentPlan = { on: true, pricing: '', companies: {}, centers: {}, segments: ['a', 'b', 'c', 'd', 'e'].map((id) => segment(id, id, { always: id === 'e' })) }
    const figures = (external: number, internal: number, result: number, assets: number) => ({ ...noFigures(), external, internal, revenue: external + internal, result, assets })
    // Sales 1.000 of which 700 with others: a by sales, b by its loss, e because somebody wants it; with 530 of 700 that is enough.
    const tested = testSegments(plan, new Map([['a', figures(420, 300, 90, 900)], ['b', figures(50, 0, -20, 10)], ['c', figures(90, 0, 8, 50)], ['d', figures(80, 0, 1, 20)], ['e', figures(60, 0, 1, 20)]]))
    expect(tested.map((s) => s.reason)).toEqual(['size', 'size', null, null, 'wish'])
    // Without b only 480 of 675 are shown, so the largest of the rest joins.
    expect(testSegments(plan, new Map([['a', figures(420, 300, 90, 900)], ['b', figures(10, 0, 1, 10)], ['c', figures(95, 0, 8, 50)], ['d', figures(90, 0, 1, 20)], ['e', figures(60, 0, 1, 20)]])).map((s) => s.reason)).toEqual(['size', null, 'coverage', null, 'wish'])
    expect(shownSegments(tested).at(-1)).toMatchObject({ name: 'Alle sonstigen Segmente', text: 'c, d', figures: { external: 170, result: 9 } })
  })
})
