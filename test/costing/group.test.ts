import { describe, expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { person } from '../admin/actors.ts'
import { testClient, world } from '../helpers.ts'

const w = await world()
const { db, call } = w
const end = '2026-12-31'
const entry = (date: string, amount: number, account: string, contra: string, more: Partial<EntryInput> = {}): EntryInput => ({ date, amount, side: 'S', account, contra, ...more })

/** Mother with 80 % of a daughter that sells her goods for 10.000, of which 4.000 are still in stock. */
async function group() {
  const mother = testClient(db, { name: 'Mutter GmbH' })
  const daughter = testClient(db, { name: 'Tochter GmbH' })
  savePartner(db, mother, { kind: 'supplier', account: '70001', name: 'Tochter GmbH' })
  savePartner(db, mother, { kind: 'customer', account: '10002', name: 'Fremde AG' })
  savePartner(db, daughter, { kind: 'customer', account: '10001', name: 'Mutter GmbH' })
  post(db, mother.id, [
    entry('2026-01-01', 30_000_000, '1200', '0800'), entry('2026-01-01', 10_000_000, '0500', '1200'), entry('2026-05-05', 1_190_000, '3400', '70001', { doc1: 'T1' }),
    entry('2026-06-01', 833_000, '10002', '8400', { doc1: 'M1' }), entry(end, 400_000, '3980', '3960'),
  ])
  post(db, daughter.id, [entry('2026-01-01', 10_000_000, '1200', '0800'), entry('2026-05-05', 1_190_000, '10001', '8400', { doc1: 'T1' }), entry('2026-06-30', 600_000, '4120', '1200')])
  const { id } = await call('costing.saveGroup', { name: 'Gruppe', parentId: mother.id, taxRate: 30 })
  await call('costing.saveMember', { groupId: id, clientId: daughter.id, share: 80, acquired: '2026-01-01', price: 10_000_000, equity: 10_000_000, reserves: 0, reserveYears: 10, goodwillYears: 10, currency: 'EUR', equityRate: 1, rates: [] })
  return { mother, daughter, id }
}
const sheet = async (id: number) => {
  const s = await call('costing.consolidation', { id, end })
  return { ...s, at: (row: string) => s.rows.find((r: any) => r.id === row)?.group ?? 0 }
}

describe('Konzernabschluss', () => {
  test('Kapital, Schulden, Umsätze und Zwischengewinn werden herausgerechnet', async () => {
    const { mother, daughter, id } = await group()
    // The accounts of the other company were found by name when it joined.
    expect((await call('costing.group', { id })).links.map((l: any) => [l.clientId, l.account, l.otherId])).toEqual([[mother.id, '70001', daughter.id], [daughter.id, '10001', mother.id]])
    await call('costing.saveStock', { groupId: id, year: end, sellerId: daughter.id, buyerId: mother.id, position: 'aktiva.B.I.3', amount: 400_000, margin: 25 })
    const s = await sheet(id)
    expect(s.notes).toEqual([])
    expect(s.balance.aktiva).toBe(s.balance.passiva)
    expect(s.checks.map((c: any) => [c.group, c.claim, c.debt, c.difference])).toEqual([['debts', 1_190_000, 1_190_000, 0], ['operating', 1_000_000, 1_000_000, 0]])
    // Worked out by hand, in euros:
    // goodwill 100.000 − 80 % of 100.000 = 20.000, a tenth of it written off (§ 309 Abs. 1 HGB).
    expect([s.at('aktiva.A.I.3'), s.at('aktiva.A.III.1')]).toEqual([1_800_000, 0])
    // turnover 7.000 + 10.000 − 10.000; receivables only from the stranger; stock 4.000 − 25 %.
    expect([s.at('guv.1'), s.at('aktiva.B.II.1'), s.at('aktiva.B.I.3')]).toEqual([700_000, 833_000, 300_000])
    // deferred tax 30 % of 1.000 (§ 306 HGB).
    expect(s.at('aktiva.D')).toBe(30_000)
    // result 1.000 + 4.000 − 2.000 goodwill − 1.000 stock + 300 tax; a fifth of the daughter's 4.000 belongs to others (§ 307 HGB).
    expect([s.at('guv.17'), s.at('guv.nb')]).toEqual([230_000, 80_000])
    // equity 300.000 + 1.500 for the mother, 20 % of 104.000 for the others.
    expect([s.at('passiva.A'), s.at('passiva.A.NB')]).toEqual([32_230_000, 2_080_000])
  })

  test('was nur eine Seite gebucht hat, steht als Unterschied da', async () => {
    const { daughter, id } = await group()
    post(db, daughter.id, [entry('2026-12-20', 119_000, '10001', '8400', { doc1: 'T2' })])
    const s = await sheet(id)
    expect(s.checks.map((c: any) => [c.group, c.eliminated, c.difference])).toEqual([['debts', 1_190_000, 119_000], ['operating', 1_000_000, 100_000]])
    expect(s.balance.aktiva).toBe(s.balance.passiva)
    expect(s.at('aktiva.B.II.1')).toBe(833_000 + 119_000)
  })

  test('Anpassungen wirken auf beiden Seiten, eine Summenzeile lässt sich nicht bebuchen', async () => {
    const { id } = await group()
    const before = await sheet(id)
    await call('costing.saveAdjustment', { groupId: id, year: end, text: 'Einheitliche Bewertung', debit: 'guv.8', credit: 'aktiva.B.I.3', amount: 50_000 })
    const after = await sheet(id)
    expect([after.balance.aktiva, after.balance.passiva]).toEqual([before.balance.aktiva - 50_000, before.balance.passiva - 50_000])
    await expect(call('costing.saveAdjustment', { groupId: id, year: end, text: 'Falsch', debit: 'guv.17', credit: 'aktiva.B.I.3', amount: 1 })).rejects.toThrow('Position')
  })

  test('nur wer jedes Unternehmen sehen darf, sieht den Konzern', async () => {
    const { mother, daughter, id } = await group()
    const stranger = testClient(db)
    const staff = (email: string, clients: number[], level: string) => person(w, { email, kind: 'staff', role: 'staff', perms: { abschluss: level }, clients: clients.map((clientId) => ({ clientId, perms: {} })) })
    const half = await staff('halb@test.example', [mother.id], 'write')
    expect((await half.call('costing.groups', {})).some((g: any) => g.id === id)).toBe(false)
    await expect(half.call('costing.consolidation', { id, end })).rejects.toThrow('gibt es nicht')
    expect((await half.fetch(`consolidation/${id}?end=${end}&format=pdf`)).status).toBe(404)
    const reader = await staff('ganz@test.example', [mother.id, daughter.id], 'read')
    expect((await reader.call('costing.consolidation', { id, end })).companies.length).toBe(2)
    await expect(reader.call('costing.removeGroup', { id })).rejects.toThrow('Recht')
    // A company outside the group cannot be linked, and one that may not be seen cannot be added.
    await expect(call('costing.saveLink', { groupId: id, clientId: mother.id, account: '70001', otherId: stranger.id })).rejects.toThrow('gehört nicht')
    const writer = await staff('schreibt@test.example', [mother.id, daughter.id], 'write')
    await expect(writer.call('costing.saveMember', { groupId: id, clientId: stranger.id, share: 100, acquired: '2026-01-01', price: 1, equity: 1, reserves: 0, reserveYears: 10, goodwillYears: 10, currency: 'EUR', equityRate: 1, rates: [] })).rejects.toThrow()
  })
})

test('ein gelöschter Mandant verschwindet aus dem Konzern, der Konzern bleibt', async () => {
  const mother = testClient(db, { name: 'Holding GmbH' })
  const daughter = testClient(db, { name: 'Anlage GmbH' })
  savePartner(db, mother, { kind: 'supplier', account: '70001', name: 'Anlage GmbH' })
  const { id } = await call('costing.saveGroup', { name: 'Holding', parentId: mother.id, taxRate: 30 })
  await call('costing.saveMember', { groupId: id, clientId: daughter.id, share: 100, acquired: '2026-01-01', price: 1, equity: 1, reserves: 0, reserveYears: 10, goodwillYears: 10, currency: 'EUR', equityRate: 1, rates: [] })
  expect((await call('costing.group', { id })).links.length).toBe(1)
  await call('system.deleteClient', { clientId: daughter.id, number: daughter.number, password: 'sehr-geheim-1' })
  expect(await call('costing.group', { id })).toMatchObject({ members: [], links: [] })
})

test('jede Auswertung kommt als PDF und als Excel', async () => {
  const { mother, daughter, id } = await group()
  const clientId = daughter.id
  const fy = fiscalYearAt(db, clientId, end)!
  const none = { parent: null, type: null, groupName: null, responsible: null, space: null, staff: null, start: null, end: null, partnerId: null, planRevenue: null, planCost: null, status: null, note: null }
  for (const [dimension, nr] of [[1, '10'], [2, 'A1']]) await call('costing.saveCenter', { clientId, dimension, nr, name: 'Test', ...none })
  const price = { material: [{ text: 'Holz', quantity: 1, price: 10_000 }], wages: [], materialRate: 0, productionRate: 0, specialProduction: 0, adminRate: 0, salesRate: 0, specialSales: 0, profit: 10, cashDiscount: 0, commission: 0, discount: 0, vat: 19 }
  const calculation = await call('costing.saveCalculation', { clientId, name: 'Tisch', data: price })
  const plan = await call('costing.createPlan', { clientId, fiscalYearId: fy.id, name: 'Plan', years: 2, basis: 'actual' })
  const range = `fy=${fy.id}&from=2026-01-01&to=${end}`
  const paths = [
    `bab?${range}`, `deckungsbeitrag?${range}`, `uebersicht?${range}&dimension=1`, `blatt?${range}&dimension=1&nr=10`, `kalkulation?id=${calculation.id}`, 'liquiditaet?', `planung?id=${plan.id}`, `planvergleich?id=${plan.id}&month=2026-06&method=plan`,
  ].map((p) => `costing/${clientId}/${p}`).concat(`consolidation/${id}?end=${end}`)
  for (const path of paths) {
    for (const [format, magic] of [['pdf', '%PDF'], ['xlsx', 'PK\x03\x04']] as const) {
      const response = await w.fetch(`${path}&format=${format}`)
      expect([path, response.status]).toEqual([path, 200])
      expect(new TextDecoder('latin1').decode((await response.arrayBuffer()).slice(0, 4))).toBe(magic)
    }
  }
  expect((await w.fetch(`costing/${mother.id}/kalkulation?id=${calculation.id}&format=pdf`)).status).toBeGreaterThanOrEqual(400)
})
