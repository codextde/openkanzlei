import { describe, expect, test } from 'bun:test'
import { statementFigures } from '../../src/core/costing/consolidation.ts'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { requireGroup } from '../../src/server/modules/costing/members.ts'
import { groupReportOf } from '../../src/server/modules/costing/groupReport.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { testClient, world } from '../helpers.ts'

const { db, call } = await world()
const entry = (date: string, euro: number, account: string, contra: string, more: Partial<EntryInput> = {}): EntryInput => ({ date, amount: euro * 100, side: 'S', account, contra, ...more })
const company = (name: string) => {
  const c = testClient(db, { name })
  if (!fiscalYearAt(db, c.id, '2025-06-30')) addFiscalYear(db, c.id, '2025-01-01')
  return c
}
const base = { acquired: '2025-01-01', reserves: 0, reserveYears: 10, goodwillYears: 10, currency: 'EUR', equityRate: 1, rates: [] }

/** Half of a joint venture for 60.000 and 30 % of another company for 100.000, over two years. */
async function holdings() {
  const parent = company('Dach GmbH')
  const joint = company('Gemeinschaft GmbH')
  const partner = company('Partner GmbH')
  savePartner(db, parent, { kind: 'supplier', account: '70001', name: 'Gemeinschaft GmbH' })
  savePartner(db, joint, { kind: 'customer', account: '10001', name: 'Dach GmbH' })
  post(db, parent.id, [
    entry('2025-01-01', 500_000, '1200', '0800'), entry('2025-01-01', 60_000, '0510', '1200'), entry('2025-01-01', 100_000, '0510', '1200'),
    entry('2026-02-01', 50_000, '1200', '8100'), entry('2026-05-05', 11_900, '3400', '70001', { doc1: 'G1' }), entry('2026-06-01', 4_000, '1200', '2600'), entry('2026-06-02', 9_000, '1200', '2600'),
  ])
  post(db, joint.id, [
    entry('2025-01-01', 100_000, '1200', '0800'), entry('2025-01-02', 40_000, '0400', '1200'), entry('2025-06-01', 20_000, '1200', '8100'), entry('2025-12-31', 4_000, '4830', '0400'),
    entry('2026-05-05', 11_900, '10001', '8400', { doc1: 'G1' }), entry('2026-05-06', 20_000, '1200', '8100'), entry('2026-06-01', 8_000, '0860', '1200'), entry('2026-12-31', 4_000, '4830', '0400'),
  ])
  const { id } = await call('costing.saveGroup', { name: 'Dach-Gruppe', parentId: parent.id, taxRate: 30 })
  const saveJoint = (more = {}) => call('costing.saveMember', { ...base, groupId: id, clientId: joint.id, share: 50, price: 6_000_000, equity: 10_000_000, influence: 'joint', method: 'proportional', reason: 'Vertrag vom 1.1.2025: Beschlüsse nur einstimmig', ...more })
  await saveJoint()
  await call('costing.saveMember', {
    ...base, groupId: id, clientId: partner.id, share: 30, price: 10_000_000, equity: 20_000_000, reserves: 5_000_000, goodwillYears: 5,
    figures: [{ year: '2025-12-31', equity: 28_000_000, result: 8_000_000, paid: 0 }, { year: '2026-12-31', equity: 29_000_000, result: 4_000_000, paid: 3_000_000 }],
  })
  const report = (end: string) => {
    const r = groupReportOf(db, requireGroup({ db, can: () => true }, id, 'read'), end)
    const f = statementFigures(r.now.now.group)
    return { ...r, at: (...ids: string[]) => ids.map((x) => (f[x] ?? 0) / 100), cash: (...ids: string[]) => ids.map((x) => r.now.cash.find((c) => c.id === x)!.amount / 100) }
  }
  return { id, parent, joint, partner, saveJoint, report }
}

describe('joint venture and associated company in the group accounts', () => {
  test('§§ 310, 312 HGB: first year', async () => {
    const { report } = await holdings()
    const r = report('2025-12-31')
    // Joint venture: half of 80.000 cash and 36.000 machine; goodwill 60.000 − 50.000 = 10.000, a tenth written off. Associated company 117.050.
    expect(r.at('aktiva.B.IV', 'aktiva.A.II.3', 'aktiva.A.I.3', 'aktiva.A.III.2a', 'aktiva.A.III.3')).toEqual([380_000, 18_000, 9_000, 117_050, 0])
    // Half of 20.000 − 4.000, less 1.000 goodwill, plus 17.050 at equity.
    expect(r.at('guv.1', 'guv.7a', 'guv.9b', 'guv.17', 'passiva.A.NB')).toEqual([10_000, 3_000, 17_050, 24_050, 0])
    // Half of the bank of 100.000 came for 60.000; the share in the other company cost 100.000.
    expect(r.cash('result', 'depreciation', 'nonCash', 'operating', 'scopeOut', 'investFinancial', 'investTangible', 'equityInParent', 'closing')).toEqual([24_050, 3_000, -17_050, 10_000, -10_000, -100_000, -20_000, 500_000, 380_000])
    expect(r.checks.filter((c) => !c.ok)).toEqual([])
  })

  test('§§ 303, 305, 312 Abs. 4 HGB: second year with trade and payouts', async () => {
    const { report, joint, partner } = await holdings()
    const r = report('2026-12-31')
    expect(r.sheet.notes).toEqual(['Der Konzern hat kein Tochterunternehmen. Einen Konzernabschluss gibt es nur mit mindestens einer Tochter (§ 290 HGB); Beteiligungen allein stehen im Jahresabschluss zu Anschaffungskosten.'])
    expect(r.at('aktiva.B.IV', 'aktiva.A.II.3', 'aktiva.A.I.3', 'aktiva.A.III.2a', 'aktiva.B.II.1', 'passiva.C.4')).toEqual([449_000, 16_000, 8_000, 113_100, 0, 5_950])
    // 50.000 + half of 30.000 − half of 10.000; no income from holdings is left, 5.050 at equity.
    expect(r.at('guv.1', 'guv.5', 'guv.7a', 'guv.9', 'guv.9b', 'guv.17')).toEqual([60_000, 5_000, 3_000, 0, 5_050, 57_050])
    expect(r.at('passiva.A', 'aktiva')).toEqual([581_100, 0])
    expect([r.sheet.balance.aktiva, r.sheet.balance.passiva]).toEqual([58_800_000, 58_800_000])
    expect(r.now.now.checks.map((c) => [c.group, c.debtor, c.claim, c.debt])).toEqual([
      ['debts', expect.any(Number), 595_000, 595_000], ['operating', expect.any(Number), 500_000, 500_000], ['dividends', joint.id, 400_000, 400_000], ['dividends', partner.id, 900_000, 900_000],
    ])
    expect(r.cash('result', 'depreciation', 'nonCash', 'assets', 'liabilities', 'dividendsReceived', 'investFinancial', 'closing')).toEqual([57_050, 3_000, -5_050, -1_900, 6_900, 9_000, 0, 449_000])
    expect(r.assets.find((a) => a.position === 'aktiva.A.III.2a')).toMatchObject({ costOpening: 11_705_000, additions: 0, atEquity: -395_000, bookValue: 11_310_000, previous: 11_705_000 })
    expect(r.assets.find((a) => a.position === 'aktiva.A.II.3')).toMatchObject({ costOpening: 2_000_000, writtenOpening: 200_000, written: 200_000, bookValue: 1_600_000 })
    expect(r.assets.some((a) => a.position === 'aktiva.A.III.3')).toBe(false)
    expect(r.checks.filter((c) => !c.ok)).toEqual([])
  })

  test('§ 312 Abs. 1 Satz 2, § 313 Abs. 2 HGB: the notes carry the values, the goodwill and the reasons', async () => {
    const { id } = await holdings()
    const notes = await call('costing.groupNotes', { id, end: '2026-12-31', paper: 'anhang' })
    const text = (block: string) => notes.sections.flatMap((s: any) => s.items).find((i: any) => i.id === block)?.parts.map((p: any) => p.text ?? p.name).join(' ')
    // Opening, share of the result, write-off, payout, closing.
    expect(notes.tables.equity.rows[0].cells).toEqual(['Partner GmbH', 11_705_000, 1_200_000, -695_000, -900_000, 11_310_000])
    // Price, share in the equity, difference, goodwill in it, goodwill left after two of five years.
    expect(notes.tables.equity_unterschied.rows[0].cells).toEqual(['Partner GmbH', 10_000_000, 6_000_000, 4_000_000, 2_950_000, 1_770_000])
    expect(notes.tables.firmenwerte.rows[0].cells).toEqual(['Gemeinschaft GmbH', 1_000_000, 100_000, 100_000, 800_000])
    expect(notes.tables.gemeinschaft.rows[0].cells).toEqual(['Gemeinschaft GmbH', '', '50', 'Vertrag vom 1.1.2025: Beschlüsse nur einstimmig'])
    expect(text('kons.quote')).toContain('dem Anteil des Konzerns am Kapital')
    // No subsidiary: nothing claims one, and the answered questions are not asked again.
    expect([text('kreis.einbezogen'), text('kons.kapital')]).toEqual([undefined, undefined])
    expect(notes.questions.map((q: any) => q.key)).not.toContain('assoziiert')
  })

  test('§ 290 HGB: a holding without control in full is a warning and blocks the final version', async () => {
    const { id, saveJoint, report } = await holdings()
    await saveJoint({ method: 'full' })
    expect((await call('costing.group', { id })).members.find((m: any) => m.name === 'Gemeinschaft GmbH').problem).toContain('nicht beherrscht')
    expect(report('2026-12-31').checks.find((c) => c.id === 'method')).toMatchObject({ ok: false, label: 'Einbeziehung von Gemeinschaft GmbH' })
    expect((await call('costing.groupReport', { id, end: '2026-12-31' })).problem).toContain('Einbeziehung von Gemeinschaft GmbH')
  })

  test('§ 312 Abs. 6: without figures the value only bears the write-off, and that is said', async () => {
    const { id, partner, report } = await holdings()
    await call('costing.saveMember', { ...base, groupId: id, clientId: partner.id, share: 30, price: 10_000_000, equity: 20_000_000, reserves: 5_000_000, goodwillYears: 5, figures: [{ year: '2025-12-31', equity: 28_000_000, result: 8_000_000, paid: 0 }] })
    const r = report('2026-12-31')
    // 117.050 − 6.950; the 9.000 of the parent stay unexplained as income.
    expect(r.at('aktiva.A.III.2a', 'guv.9b', 'guv.9')).toEqual([110_100, -6_950, 9_000])
    expect(r.checks.filter((c) => !c.ok).map((c) => c.id)).toEqual(['figures'])
  })

  test('the books of the associated company count when nothing is entered', async () => {
    const { id, partner, report } = await holdings()
    post(db, partner.id, [entry('2025-01-01', 200_000, '1200', '0800'), entry('2025-06-01', 80_000, '1200', '8100'), entry('2026-05-01', 30_000, '0860', '1200'), entry('2026-06-01', 40_000, '1200', '8100')])
    await call('costing.saveMember', { ...base, groupId: id, clientId: partner.id, share: 30, price: 10_000_000, equity: 20_000_000, reserves: 5_000_000, goodwillYears: 5 })
    expect(report('2026-12-31').at('aktiva.A.III.2a', 'guv.9b')).toEqual([113_100, 5_050])
  })

  test('§ 312 Abs. 5 Satz 3 with §§ 304, 306 HGB: profits on goods from and at the associated company, by share', async () => {
    const { id, parent, joint, partner, report } = await holdings()
    post(db, parent.id, [entry('2025-12-31', 10_000, '3980', '3960')])
    const stock = (year: string, sellerId: number, buyerId: number, euro: number, margin: number) => call('costing.saveStock', { groupId: id, year, sellerId, buyerId, position: 'aktiva.B.I.3', amount: euro * 100, margin })
    await stock('2025-12-31', partner.id, parent.id, 10_000, 20)
    await stock('2025-12-31', parent.id, partner.id, 20_000, 25)
    await stock('2026-12-31', partner.id, parent.id, 5_000, 20)
    const first = report('2025-12-31')
    // 30 % of 2.000 come off the stock, 30 % of 5.000 off the holding of 117.050; 30 % tax on both.
    expect(first.at('aktiva.B.I.3', 'aktiva.A.III.2a', 'guv.9b', 'guv.14', 'aktiva.D')).toEqual([9_400, 115_550, 14_950, -630, 630])
    expect(first.now.now.associates[0]).toMatchObject({ opening: 0, added: 10_000_000, share: 2_400_000, interim: -150_000, value: 11_555_000 })
    const second = report('2026-12-31')
    // Only 300 are still open, 1.800 have been earned.
    expect(second.at('aktiva.B.I.3', 'aktiva.A.III.2a', 'guv.9b', 'guv.14', 'aktiva.D')).toEqual([9_700, 113_100, 6_850, 540, 90])
    for (const r of [first, second]) expect(r.checks.filter((c) => !c.ok)).toEqual([])
    const notes = await call('costing.groupNotes', { id, end: '2026-12-31', paper: 'anhang' })
    expect(JSON.stringify(notes.sections)).toContain('Gewinne von 300,00 EUR nicht im Ergebnis')
    // A joint venture as the buyer: only its half is in the sums.
    await stock('2026-12-31', partner.id, joint.id, 1_000, 10)
    expect(report('2026-12-31').at('aktiva.B.I.3')).toEqual([9_685])
  })

  test('what departs from the rule is saved only with its reason, no stock profits with companies at cost', async () => {
    const { id, parent, partner, saveJoint } = await holdings()
    await expect(saveJoint({ reason: '' })).rejects.toThrow('gemeinsame Führung')
    await call('costing.saveMember', { ...base, groupId: id, clientId: partner.id, share: 10, price: 10_000_000, equity: 0 })
    await expect(call('costing.saveStock', { groupId: id, year: '2026-12-31', sellerId: partner.id, buyerId: parent.id, position: 'aktiva.B.I.3', amount: 100_00, margin: 20 })).rejects.toThrow('§§ 304, 312 Abs. 5')
  })

  test('purchases and sales have to follow from each other', async () => {
    const { id, partner } = await holdings()
    const step = (more: object) => call('costing.saveStep', { groupId: id, clientId: partner.id, day: '2026-03-01', share: 40, price: 100, influence: 'significant', method: 'equity', ...more })
    await expect(step({ day: '2024-12-31' })).rejects.toThrow('erste Kauf')
    await expect(step({ share: 30 })).rejects.toThrow('weder der Anteil noch die Methode')
    await expect(step({ share: 20, influence: 'control', method: 'full', reason: 'Vertrag' })).rejects.toThrow('zwei Schritte')
    await expect(step({ share: 40, influence: 'control', method: 'full' })).rejects.toThrow('Worauf beruht')
    const { id: saved } = await step({})
    await expect(step({ day: '2026-03-01', share: 45 })).rejects.toThrow('schon einen Kauf')
    await step({ day: '2026-06-01', share: 0 })
    await expect(step({ day: '2026-07-01', share: 0 })).rejects.toThrow('nichts zu verkaufen')
    await call('costing.removeStep', { groupId: id, clientId: partner.id, id: saved })
    expect((await call('costing.group', { id })).members.find((m: any) => m.clientId === partner.id).steps).toMatchObject([{ day: '2026-06-01', share: 0, method: 'cost' }])
  })
})
