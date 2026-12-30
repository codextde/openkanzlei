import { describe, expect, test } from 'bun:test'
import { statementFigures } from '../../src/core/costing/consolidation.ts'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { groupReportOf } from '../../src/server/modules/costing/groupReport.ts'
import { assetTotal } from '../../src/server/modules/costing/groupSchedules.ts'
import { requireGroup } from '../../src/server/modules/costing/members.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { testClient, world } from '../helpers.ts'

const { db, call } = await world()
type Row = [date: string, euro: number, account: string, contra: string, more?: Partial<EntryInput>]
const company = (name: string, rows: Row[]) => {
  const c = testClient(db, { name })
  for (const year of ['2025', '2027', '2028']) if (!fiscalYearAt(db, c.id, `${year}-06-30`)) addFiscalYear(db, c.id, `${year}-01-01`)
  for (const year of ['2025', '2026', '2027', '2028']) {
    const entries = rows.filter(([date]) => date.startsWith(year)).map(([date, euro, account, contra, more = {}]): EntryInput => ({ date, amount: Math.round(euro * 100), side: 'S', account, contra, ...more }))
    if (entries.length) post(db, c.id, entries)
  }
  return c
}
const base = { reserves: 0, reserveYears: 10, goodwillYears: 10, currency: 'EUR', equityRate: 1, rates: [] }
async function group(parentId: number, shareView = 'purchase') {
  const { id } = await call('costing.saveGroup', { name: 'Gruppe', parentId, taxRate: 30, shareView })
  const report = (year: number) => {
    const r = groupReportOf(db, requireGroup({ db, can: () => true }, id, 'read'), `${year}-12-31`)
    const f = statementFigures(r.now.now.group)
    return {
      ...r, wrong: r.checks.filter((c) => !c.ok).map((c) => `${c.id}: ${c.detail}`), notes: r.sheet.notes.filter((n) => !n.startsWith('Der Konzern hat kein Tochterunternehmen')), balance: [r.sheet.balance.aktiva / 100, r.sheet.balance.passiva / 100],
      at: (...ids: string[]) => ids.map((x) => (f[x] ?? 0) / 100), cash: (...ids: string[]) => ids.map((x) => r.now.cash.find((c) => c.id === x)!.amount / 100),
      cell: (row: string, ...columns: string[]) => columns.map((c) => r.now.equity.rows.find((x) => x.id === row)!.values[c]! / 100),
      asset: (position: string) => r.assets.find((a) => a.position === position),
    }
  }
  return {
    id, report,
    member: (clientId: number, more: object) => call('costing.saveMember', { ...base, groupId: id, clientId, ...more }),
    step: (clientId: number, more: object) => call('costing.saveStep', { groupId: id, clientId, ...more }),
  }
}
/** Nothing is open, and the four statements end at the same figures. */
const clean = (r: Awaited<ReturnType<typeof group>>['report'] extends (y: number) => infer R ? R : never) => {
  expect([r.wrong, r.notes]).toEqual([[], []])
  expect(r.balance[0]).toBe(r.balance[1]!)
  expect(r.cell('closing', 'group')).toEqual(r.at('passiva.A'))
  expect(assetTotal(r.assets).bookValue / 100).toBe(r.at('aktiva.A')[0]!)
}

describe('three years: at equity, control in two purchases, half sold (§§ 301, 307, 309, 312 HGB, DRS 23)', async () => {
  const parent = company('Hafen GmbH', [
    ['2025-01-01', 1_000_000, '1200', '0800'], ['2025-01-01', 100_000, '0510', '1200'],
    ['2026-07-01', 160_000, '0510', '1200'], ['2026-07-01', 260_000, '0500', '0510'], ['2026-09-01', 7_000, '1200', '2619'],
    ['2027-04-01', 47_475, '0500', '1200'], ['2027-10-01', 200_000, '1200', '8838'], ['2027-10-01', 153_737.5, '2317', '0500'], ['2027-10-01', 153_737.5, '0510', '0500'],
  ])
  // Earns 50.000 in 2025; 20.000 and 40.000 in the halves of 2026, pays out 10.000; 10.000, 30.000 and 20.000 in 2027.
  const other = company('Kai GmbH', [
    ['2025-01-01', 200_000, '1200', '0800'], ['2025-06-01', 50_000, '1200', '8100'], ['2026-03-01', 20_000, '1200', '8100'], ['2026-08-01', 40_000, '1200', '8100'], ['2026-09-01', 10_000, '0860', '1200'],
    ['2027-02-01', 10_000, '1200', '8100'], ['2027-05-01', 30_000, '1200', '8100'], ['2027-11-01', 20_000, '1200', '8100'],
  ])
  const g = await group(parent.id)
  await g.member(other.id, { share: 30, acquired: '2025-01-01', price: 10_000_000, equity: 20_000_000, goodwillYears: 5 })
  await g.step(other.id, { day: '2026-07-01', share: 70, price: 16_000_000, influence: 'control', method: 'full', reserves: 10_000_000 })
  await g.step(other.id, { day: '2027-04-01', share: 80, price: 4_747_500, influence: 'control', method: 'full' })
  await g.step(other.id, { day: '2027-10-01', share: 40, price: 20_000_000, influence: 'significant', method: 'equity' })

  test('2025: 100.000 + 30 % of 50.000 − 8.000 goodwill', () => {
    const r = g.report(2025)
    expect(r.at('aktiva.A.III.2a', 'aktiva.B.IV', 'guv.9b', 'guv.17', 'passiva.A')).toEqual([107_000, 900_000, 7_000, 7_000, 1_007_000])
    clean(r)
  })

  test('2026: control from July', () => {
    const r = g.report(2026)
    // On 1 July 109.000 + 160.000 against 70 % of 270.000 + 70.000: goodwill 31.000, half a tenth of it written off.
    expect(r.at('aktiva.A.I.3', 'aktiva.A.II.2', 'passiva.E', 'aktiva.B.IV', 'aktiva.A.III.2a', 'aktiva.A.III.1')).toEqual([29_450, 95_000, 28_500, 1_047_000, 0, 0])
    // Until June 6.000 − 4.000 at equity; since July 40.000 − 5.000 + 1.500 − 1.550, of it 30 % of 36.500 for the others.
    expect(r.at('guv.1', 'guv.4', 'guv.7a', 'guv.9', 'guv.9b', 'guv.14', 'guv.17', 'guv.nb')).toEqual([40_000, 0, 6_550, 0, 2_000, -1_500, 36_950, 10_950])
    expect(r.at('passiva.A', 'passiva.A.NB')).toEqual([1_142_950, 109_950])
    // The company brought 270.000 for 160.000; 3.000 went to the others.
    expect(r.cash('operating', 'scopeOut', 'dividendsMinority', 'opening', 'closing')).toEqual([40_000, 110_000, -3_000, 900_000, 1_047_000])
    expect(r.cell('scope', 'minority', 'parent')).toEqual([102_000, 0])
    expect(r.cell('result', 'result', 'minorityResult')).toEqual([26_000, 10_950])
    expect(r.cell('dividends', 'minority', 'retained')).toEqual([-3_000, 0])
    expect(r.asset('aktiva.A.III.2a')).toMatchObject({ costOpening: 10_700_000, atEquity: 200_000, scope: -10_900_000, bookValue: 0 })
    clean(r)
  })

  test('2027: ten points more in April, half sold in October, at equity from then on', () => {
    const r = g.report(2027)
    // March: 30 % of 374.750 are 112.425, a third of it for 47.475: goodwill 10.000. September: 80 % of 401.250 + 27.125 + 9.500 = 357.625.
    expect(r.at('guv.1', 'guv.4', 'guv.7a', 'guv.9b', 'guv.14', 'guv.17', 'guv.nb')).toEqual([40_000, 21_187.5, 10_325, 6_787.5, -2_250, 59_900, 7_775])
    // 178.812,50 left + 8.000 − 700 − 387,50 − 125.
    expect(r.at('aktiva.A.III.2a', 'aktiva.A.I.3', 'aktiva.A.II.2', 'passiva.E', 'aktiva.B.IV', 'passiva.A', 'passiva.A.NB')).toEqual([185_600, 0, 0, 0, 899_525, 1_085_125, 0])
    // 200.000 less the bank of 340.000 that went.
    expect(r.cash('disposalGain', 'nonCash', 'operating', 'scopeIn', 'scopeOut', 'closing')).toEqual([-21_187.5, -6_787.5, 40_000, -140_000, -47_475, 899_525])
    // The others: a third bought, the rest gone with the result of the year.
    expect(r.cell('scope', 'minority', 'minorityResult', 'parent')).toEqual([-109_950, -7_775, 0])
    expect(r.cell('result', 'result', 'minorityResult')).toEqual([52_125, 7_775])
    expect(r.now.left).toEqual([{ id: other.id, name: 'Kai GmbH', day: '2027-10-01', price: 20_000_000, gain: 2_118_750, cash: 34_000_000 }])
    clean(r)
  })
  test('2028: the value at equity goes on', () => {
    // No result: 2.800 reserves, 1.550 and 500 goodwill are written off.
    const r = g.report(2028)
    expect(r.at('aktiva.A.III.2a', 'guv.9b', 'passiva.A')).toEqual([180_750, -4_850, 1_080_275])
    clean(r)
  })
  test('the notes tell the purchase in steps, the shares bought later and the loss of control (§ 294 Abs. 2, § 313 Abs. 1 HGB)', async () => {
    const told = async (year: number) => {
      const notes = await call('costing.groupNotes', { id: g.id, end: `${year}-12-31`, paper: 'anhang' })
      const text = (id: string) => notes.sections.flatMap((s: any) => s.items).find((i: any) => i.id === id)?.parts.map((p: any) => p.text ?? '').join(' ') ?? null
      return { left: notes.tables.abgaenge?.rows.map((x: any) => x.cells), text }
    }
    const [second, third] = [await told(2026), await told(2027)]
    expect(second.text('kons.schritte')).toStartWith('Bei Kai GmbH hielt der Konzern schon Anteile')
    expect([second.text('kreis.abgang'), second.text('kons.anteile'), third.text('kons.schritte'), third.text('kons.anteile_kapital')]).toEqual([null, null, null, null])
    expect(third.text('kons.anteile')).toEndWith('Betroffen sind in diesem Jahr: Kai GmbH.')
    expect(third.text('kreis.abgang')).toContain('Mit ihnen gingen flüssige Mittel von 340.000,00 EUR ab.')
    expect(third.left).toEqual([['Kai GmbH', '01.10.2027', 'At equity', 20_000_000, 2_118_750]])
  })
})

describe('shares bought and sold while control stays, then all of them (DRS 23.171 to .184)', () => {
  // 80 % for 200.000, equity 180.000, hidden reserves 20.000. Earns 30.000, 40.000 and 10.000 until June 2027.
  const daughter = (name: string) => company(name, [['2025-01-01', 180_000, '1200', '0800'], ['2025-06-01', 30_000, '1200', '8100'], ['2026-06-01', 40_000, '1200', '8100'], ['2027-03-01', 10_000, '1200', '8100'], ['2027-09-01', 99_000, '1200', '8100']])
  const start: Row[] = [['2025-01-01', 500_000, '1200', '0800'], ['2025-01-01', 200_000, '0500', '1200']]
  const setUp = async (view: string, rows: Row[]) => {
    const parent = company(`Werft ${view} GmbH`, [...start, ...rows])
    const other = daughter(`Dock ${view} GmbH`)
    const g = await group(parent.id, view)
    await g.member(other.id, { share: 80, acquired: '2025-01-01', price: 20_000_000, equity: 18_000_000, reserves: 2_000_000 })
    return { ...g, other }
  }
  const bought: Row[] = [['2026-01-01', 30_000, '0500', '1200'], ['2027-07-01', 300_000, '1200', '8838'], ['2027-07-01', 230_000, '2317', '0500']]
  const steps = async (view: string) => {
    const g = await setUp(view, bought)
    await g.step(g.other.id, { day: '2026-01-01', share: 90, price: 3_000_000, influence: 'control', method: 'full' })
    await g.step(g.other.id, { day: '2027-07-01', share: 0, price: 30_000_000, influence: 'none', method: 'cost' })
    return g
  }

  test('ten points more on the first day of the year as a purchase', async () => {
    const g = await steps('purchase')
    clean(g.report(2025))
    const r = g.report(2026)
    // Goodwill 35.840 + 7.740 − 774; result 40.000 − 2.000 + 600 − 5.254, a tenth of 38.600 for the others.
    expect(r.at('aktiva.A.I.3', 'guv.17', 'guv.nb', 'passiva.A', 'passiva.A.NB')).toEqual([42_806, 33_346, 3_860, 574_006, 26_120])
    expect(r.cash('scopeOut', 'equityOutMinority', 'closing')).toEqual([-30_000, 0, 520_000])
    expect(r.asset('aktiva.A.I.3')).toMatchObject({ costOpening: 4_480_000, scope: 774_000, writtenOpening: 448_000, written: 525_400 })
    clean(r)
  })
  test('everything sold in July: income until then, the result of the sale, nothing left', async () => {
    const r = (await steps('purchase')).report(2027)
    // 90 % of 270.500 + 33.600 + 6.579 = 283.629.
    expect(r.at('guv.1', 'guv.4', 'guv.7a', 'guv.14', 'guv.17', 'guv.nb')).toEqual([10_000, 16_371, 3_627, -300, 23_044, 930])
    expect(r.at('passiva.A', 'passiva.A.NB', 'aktiva.B.IV', 'aktiva.A')).toEqual([570_000, 0, 570_000, 0])
    expect(r.cash('disposalGain', 'operating', 'scopeIn', 'closing')).toEqual([-16_371, 10_000, 40_000, 570_000])
    clean(r)
    const next = (await steps('purchase')).report(2028)
    expect([next.at('passiva.A', 'guv.17'), next.now.now.companies.length]).toEqual([[570_000, 0], 1])
    clean(next)
  })
  test('the same as a matter among owners: the difference never touches the result', async () => {
    const g = await steps('capital')
    const r = g.report(2026)
    expect(r.at('aktiva.A.I.3', 'guv.17', 'passiva.A', 'passiva.A.NB')).toEqual([35_840, 34_120, 567_040, 26_120])
    expect(r.cell('other', 'retained', 'minority')).toEqual([-7_740, -22_260])
    expect(r.cash('scopeOut', 'equityOutMinority')).toEqual([0, -30_000])
    clean(r)
    const last = g.report(2027)
    expect(last.at('guv.4', 'guv.17', 'passiva.A')).toEqual([22_950, 30_010, 570_000])
    clean(last)
  })
  test('twenty points less for 70.000: result or equity', async () => {
    const sold: Row[] = [['2026-01-01', 70_000, '1200', '8838'], ['2026-01-01', 50_000, '2317', '0500']]
    const step = { day: '2026-01-01', share: 60, price: 7_000_000, influence: 'control', method: 'full' }
    const g = await setUp('purchase', sold)
    await g.step(g.other.id, step)
    const r = g.report(2026)
    // 15.400 and 40.000 − 1.400 − 4.480; the others get 40 % of 38.600 less a quarter of the goodwill written off.
    expect(r.at('guv.4', 'guv.17', 'guv.nb', 'passiva.A.NB', 'passiva.A')).toEqual([15_400, 49_520, 14_320, 113_440, 667_040])
    expect(r.cash('disposalGain', 'scopeIn', 'closing')).toEqual([-15_400, 70_000, 620_000])
    clean(r)
    const h = await setUp('capital', sold)
    await h.step(h.other.id, step)
    const s = h.report(2026)
    expect(s.at('guv.4', 'guv.17', 'guv.nb', 'passiva.A.NB', 'passiva.A')).toEqual([0, 34_120, 15_440, 104_480, 667_040])
    expect([s.cell('other', 'retained', 'minority'), s.cash('equityInMinority', 'scopeIn')]).toEqual([[25_480, 44_520], [70_000, 0]])
    clean(s)
  })
})

describe('change of method over four years (§§ 301, 310, 312 HGB)', async () => {
  const parent = company('Ufer GmbH', [['2025-01-01', 300_000, '1200', '0800'], ['2025-01-01', 60_000, '0500', '1200'], ['2026-01-01', 70_000, '0500', '1200'], ['2027-01-01', 90_000, '1200', '8838'], ['2027-01-01', 65_000, '2317', '0500']])
  const other = company('Steg GmbH', [
    ['2025-01-01', 100_000, '1200', '0800'], ['2025-01-02', 40_000, '0400', '1200'], ['2025-06-01', 20_000, '1200', '8100'], ['2025-12-31', 4_000, '4830', '0400'], ['2026-06-01', 24_000, '1200', '8100'], ['2026-12-31', 4_000, '4830', '0400'],
    ['2027-06-01', 14_000, '1200', '8100'], ['2027-12-31', 4_000, '4830', '0400'], ['2028-06-01', 10_000, '1200', '8100'], ['2028-12-31', 4_000, '4830', '0400'],
  ])
  const g = await group(parent.id)
  const joint = { influence: 'joint', method: 'proportional', reason: 'Vertrag: nur einstimmige Beschlüsse' }
  await g.member(other.id, { share: 50, acquired: '2025-01-01', price: 6_000_000, equity: 10_000_000, ...joint })
  await g.step(other.id, { day: '2026-01-01', share: 100, price: 7_000_000, influence: 'control', method: 'full' })
  await g.step(other.id, { day: '2027-01-01', share: 50, price: 9_000_000, ...joint })
  await g.step(other.id, { day: '2028-01-01', share: 50, price: 0, influence: 'significant', method: 'equity' })

  test('by share to full: the old half counts with 67.000, assets start anew', () => {
    clean(g.report(2025))
    const r = g.report(2026)
    expect(r.at('aktiva.A.I.3', 'aktiva.A.II.3', 'aktiva.B.IV', 'guv.17', 'passiva.A')).toEqual([18_900, 32_000, 274_000, 17_900, 324_900])
    expect(r.asset('aktiva.A.II.3')).toMatchObject({ costOpening: 2_000_000, scope: 1_600_000, costClosing: 3_600_000, writtenOpening: 200_000, writtenScope: -200_000, written: 400_000 })
    clean(r)
  })
  test('full to by share: half of it sold, the rest goes on at the old values', () => {
    const r = g.report(2027)
    // 90.000 against half of 136.000 + 18.900.
    expect(r.at('guv.1', 'guv.4', 'guv.7a', 'guv.17', 'aktiva.A.I.3', 'aktiva.A.II.3', 'aktiva.B.IV', 'passiva.A')).toEqual([7_000, 12_550, 3_050, 16_500, 8_400, 14_000, 319_000, 341_400])
    expect(r.cash('scopeIn', 'closing')).toEqual([38_000, 319_000])
    clean(r)
  })
  test('by share to at equity without a price: the bank goes, no result', () => {
    const r = g.report(2028)
    expect(r.at('guv.1', 'guv.4', 'guv.9b', 'guv.17', 'aktiva.A.III.2a', 'aktiva.B.IV', 'passiva.A')).toEqual([0, 0, 1_950, 1_950, 83_350, 260_000, 343_350])
    expect(r.cash('scopeIn', 'scopeEffect', 'operating')).toEqual([0, -59_000, 0])
    clean(r)
  })
})

test('trade counts while both are in the sums, and a sale on the first day takes the assets along', async () => {
  const parent = company('Lager GmbH', [
    ['2025-01-01', 200_000, '1200', '0800'], ['2025-01-01', 100_000, '0500', '1200'], ['2026-04-01', 40_000, '1200', '8838'], ['2026-04-01', 40_000, '2317', '0500'], ['2027-01-01', 70_000, '1200', '8838'], ['2027-01-01', 60_000, '2317', '0500'],
    ['2026-02-01', 11_900, '3400', '70001', { doc1: 'A' }], ['2026-03-01', 11_900, '70001', '1200', { doc1: 'A' }],
  ])
  const other = company('Rampe GmbH', [
    ['2025-01-01', 100_000, '1200', '0800'], ['2025-01-01', 50_000, '0400', '1200'], ['2025-12-31', 5_000, '4830', '0400'], ['2026-02-01', 11_900, '10001', '8400', { doc1: 'A' }], ['2026-03-01', 11_900, '1200', '10001', { doc1: 'A' }], ['2026-12-31', 5_000, '4830', '0400'],
  ])
  const third = company('Kran GmbH', [['2025-01-01', 50_000, '1200', '0800'], ['2026-02-01', 5_950, '10001', '8400', { doc1: 'B' }], ['2026-08-01', 11_900, '10001', '8400', { doc1: 'C' }]])
  post(db, parent.id, [{ date: '2025-01-01', amount: 5_000_000, side: 'S', account: '0500', contra: '1200' }, { date: '2026-02-01', amount: 595_000, side: 'S', account: '3400', contra: '70002', doc1: 'B' }, { date: '2026-08-01', amount: 1_190_000, side: 'S', account: '3400', contra: '70002', doc1: 'C' }, { date: '2026-07-01', amount: 5_000_000, side: 'S', account: '1200', contra: '8838' }, { date: '2026-07-01', amount: 5_000_000, side: 'S', account: '2317', contra: '0500' }])
  const g = await group(parent.id)
  for (const c of [other, third]) await g.member(c.id, { share: 100, acquired: '2025-01-01', price: c === other ? 10_000_000 : 5_000_000, equity: c === other ? 10_000_000 : 5_000_000 })
  for (const [clientId, account, otherId] of [[parent.id, '70001', other.id], [parent.id, '70002', third.id], [other.id, '10001', parent.id], [third.id, '10001', parent.id]]) await call('costing.saveLink', { groupId: g.id, clientId, account, otherId })
  await g.step(other.id, { day: '2026-04-01', share: 60, price: 4_000_000, influence: 'control', method: 'full' })
  await g.step(other.id, { day: '2027-01-01', share: 0, price: 7_000_000, influence: 'none', method: 'cost' })
  await g.step(third.id, { day: '2026-07-01', share: 0, price: 5_000_000, influence: 'none', method: 'cost' })
  const r = g.report(2026)
  // Of three invoices over 10.000, 5.000 and 10.000 only the last came after the third company was gone.
  expect(r.now.now.checks.map((c) => [c.group, c.debtor, c.eliminated, c.difference])).toEqual([['operating', parent.id, 1_000_000, 0], ['operating', parent.id, 500_000, 0]])
  expect(r.at('guv.1', 'guv.5', 'passiva.C.4')).toEqual([0, 10_000, 17_850])
  clean(r)
  const last = g.report(2027)
  // A machine of 50.000 with 10.000 written off; 60 % of 105.000 less what is left at the tax office.
  expect(last.asset('aktiva.A.II.3')).toMatchObject({ costOpening: 5_000_000, scope: -5_000_000, writtenOpening: 1_000_000, writtenScope: -1_000_000, bookValue: 0 })
  expect([last.now.now.companies.length, last.at('aktiva.A', 'passiva.A.NB')]).toEqual([1, [0, 0]])
  clean(last)
})

test('§ 312 Abs. 3 HGB: influence gained and given up again, figures entered by hand', async () => {
  const parent = company('Mole GmbH', [
    ['2025-01-01', 100_000, '1200', '0800'], ['2025-01-01', 15_000, '0510', '1200'], ['2026-01-01', 40_000, '0510', '1200'], ['2026-05-01', 1_000, '1200', '2600'],
    ['2027-07-01', 50_000, '1200', '8838'], ['2027-07-01', 33_000, '2317', '0510'], ['2028-03-01', 20_000, '1200', '8818'], ['2028-03-01', 22_000, '2312', '0510'],
  ])
  const other = company('Boje GmbH', [])
  const g = await group(parent.id)
  await g.member(other.id, { share: 10, acquired: '2025-01-01', price: 1_500_000, equity: 0, influence: 'none', method: 'cost', figures: [{ year: '2026-12-31', equity: 21_600_000, result: 2_000_000, paid: 400_000 }] })
  await g.step(other.id, { day: '2026-01-01', share: 25, price: 4_000_000, influence: 'significant', method: 'equity' })
  await g.step(other.id, { day: '2027-07-01', share: 10, price: 5_000_000, influence: 'none', method: 'cost', equity: 23_000_000 })
  await g.step(other.id, { day: '2028-03-01', share: 0, price: 2_000_000, influence: 'none', method: 'cost' })
  const [first, second, third, last] = [2025, 2026, 2027, 2028].map(g.report)
  expect(first!.at('aktiva.A.III.3', 'passiva.A')).toEqual([15_000, 100_000])
  // 55.000 + 5.000 − 500 goodwill − 1.000 paid out.
  expect(second!.at('aktiva.A.III.2a', 'aktiva.A.III.3', 'guv.9', 'guv.9b', 'passiva.A')).toEqual([58_500, 0, 0, 4_500, 104_500])
  expect(second!.cash('investFinancial', 'dividendsReceived')).toEqual([-40_000, 1_000])
  // Half a year: 3.500 − 250. Three fifths of 61.750 sold for 50.000; what stays counts 24.700, the parent's books say 22.000.
  expect(third!.at('aktiva.A.III.2a', 'aktiva.A.III.3', 'guv.4', 'guv.9b', 'passiva.A')).toEqual([0, 24_700, 12_950, 3_250, 120_700])
  expect(third!.cash('disposalFinancial', 'investFinancial', 'disposalGain', 'scopeIn')).toEqual([50_000, 0, -12_950, 0])
  expect(last!.at('aktiva.A.III.3', 'guv.4', 'guv.8', 'passiva.A')).toEqual([0, 0, 4_700, 116_000])
  expect(last!.cash('disposalFinancial', 'disposalGain')).toEqual([20_000, 4_700])
  for (const r of [first!, second!, third!, last!]) clean(r)
})

test('§ 308a Satz 4 HGB: a company with books in francs, sold in the third year', async () => {
  const parent = company('Alpen GmbH', [['2025-01-01', 200_000, '1200', '0800'], ['2025-01-01', 80_000, '0500', '1200'], ['2027-07-01', 100_000, '1200', '8838'], ['2027-07-01', 80_000, '2317', '0500']])
  const other = company('Rhein GmbH', [['2025-01-01', 100_000, '1200', '0800'], ['2025-06-01', 10_000, '1200', '8100'], ['2026-06-01', 11_000, '1200', '8100'], ['2027-03-01', 12_100, '1200', '8100']])
  const g = await group(parent.id)
  await g.member(other.id, { share: 80, acquired: '2025-01-01', price: 8_000_000, equity: 10_000_000, currency: 'CHF', rates: [{ year: '2025-12-31', closing: 1.25, average: 1.25 }, { year: '2026-12-31', closing: 1.1, average: 1 }, { year: '2027-12-31', closing: 1.2, average: 1.1 }] })
  await g.step(other.id, { day: '2027-07-01', share: 0, price: 10_000_000, influence: 'none', method: 'cost', rate: 1.21 })
  const [first, second, last] = [2025, 2026, 2027].map(g.report)
  // 110.000 francs are 88.000 euros: 108.000 earned and paid in, 20.000 lost by the rate, a fifth of all that for the others.
  expect(first!.at('aktiva.B.IV', 'passiva.A.WU', 'passiva.A.NB', 'guv.17', 'passiva.A')).toEqual([208_000, -16_000, 17_600, 8_000, 208_000])
  expect(second!.at('aktiva.B.IV', 'passiva.A.WU', 'passiva.A.NB', 'guv.17', 'passiva.A')).toEqual([230_000, -8_800, 22_000, 11_000, 230_000])
  // On the day 88.000 of 110.000 are the group's; 100.000 − 88.000 − 17.600 lost by the rate.
  expect(last!.at('guv.1', 'guv.8', 'guv.17', 'guv.nb', 'passiva.A.WU', 'passiva.A')).toEqual([11_000, 5_600, 5_400, 2_200, 0, 220_000])
  expect([last!.cell('currency', 'currency'), last!.cell('scope', 'currency')]).toEqual([[-8_800], [17_600]])
  expect(last!.cash('opening', 'operating', 'scopeIn', 'currencyEffect', 'closing')).toEqual([230_000, 11_000, -10_000, -11_000, 220_000])
  for (const r of [first!, second!, last!]) clean(r)
})
