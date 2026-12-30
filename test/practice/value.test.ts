import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { ensureReturn } from '../../src/server/modules/taxes/returns.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => {
  w = await world()
})
const post = (client: Client, entries: [side: 'S' | 'H', account: string, contra: string, euro: number, opening?: boolean][]) =>
  w.call('ledger.post', { clientId: client.id, entries: entries.map(([side, account, contra, euro, opening]) => ({ date: opening ? '2025-01-01' : '2025-06-30', amount: euro * 100, side, account, contra, phase: opening ? 'open' : 'run' })) })
/** Gegenstandswert the program finds for each fee of an engagement. */
async function values(client: Client, kind: string, more: Record<string, unknown> = {}): Promise<Record<string, number | null>> {
  const { id } = await w.call('practice.saveEngagement', { clientId: client.id, year: 2025, kind, title: kind, userId: null, budgetMinutes: 0, billing: 'stbvv', fee: null, ...more })
  const { services } = await w.call('practice.engagement', { id })
  return Object.fromEntries(services.map((s: { service: string; auto: number | null }) => [s.service, s.auto]))
}

describe('§ 35 Abs. 2 StBVV: value of the annual accounts', () => {
  test('the asset total of the balance sheet counts: VAT accounts are one debt, the bad-debt allowance is taken off', async () => {
    const client = testClient(w.db, { fiscalYearStart: '2025-01-01' })
    await post(client, [
      ['S', '1200', '9000', 80_000, true], ['S', '1460', '9000', 20_000, true], ['H', '0996', '9000', 200, true], ['S', '1576', '9000', 5_000, true], ['H', '1776', '9000', 9_000, true], ['H', '0800', '9000', 95_800, true],
      ['S', '1200', '8200', 300_000], ['H', '1200', '4900', 300_000],
    ])
    // Assets 80,000 + 20,000 - 200 = 99,800; VAT 9,000 - 5,000 is a debt. (99,800 + 300,000) / 2.
    expect((await values(client, 'accounts'))['35.1.1a']).toBe(19_990_000)
  })
  test('withdrawals are added, deposits taken off', async () => {
    const client = testClient(w.db, { fiscalYearStart: '2025-01-01', legalForm: 'einzelunternehmen' })
    await post(client, [['S', '1200', '9000', 60_000, true], ['H', '0880', '9000', 60_000, true], ['S', '1200', '8200', 100_000], ['H', '1200', '4900', 70_000], ['S', '1800', '1200', 12_000], ['H', '1890', '1200', 2_000]])
    // Bank 60,000 + 100,000 - 70,000 - 12,000 + 2,000 = 80,000; + 12,000 - 2,000 = 90,000; (90,000 + 100,000) / 2.
    expect((await values(client, 'accounts'))['35.1.1a']).toBe(9_500_000)
  })
  test('a distribution is added, moving profits to the reserves is not one', async () => {
    const client = testClient(w.db, { fiscalYearStart: '2025-01-01' })
    await post(client, [['S', '1200', '9000', 60_000, true], ['H', '0860', '9000', 60_000, true], ['S', '1200', '8200', 100_000], ['H', '1200', '4900', 100_000], ['S', '0860', '0855', 25_000], ['S', '0860', '1200', 10_000]])
    // Bank 60,000 - 10,000 = 50,000; + 10,000 = 60,000; (60,000 + 100,000) / 2.
    expect((await values(client, 'accounts'))['35.1.1a']).toBe(8_000_000)
  })
})

test('§ 33 Abs. 6 StBVV: turnover, since July 2025 with the other income', async () => {
  const client = testClient(w.db, { fiscalYearStart: '2025-01-01' })
  await post(client, [['S', '1200', '8200', 100_000], ['S', '1200', '2650', 5_000], ['H', '1200', '4900', 40_000]])
  expect(await values(client, 'bookkeeping', { start: '2025-01-01', due: '2025-12-31' })).toEqual({ '33.1': 10_000_000 })
  expect(await values(client, 'bookkeeping', { title: 'Neu', start: '2025-07-01', due: '2025-12-31' })).toEqual({ '33.1': 10_500_000 })
})

describe('§ 24 Abs. 1 StBVV: value of the returns', () => {
  test('Nr. 3 and 5: income and trade income before losses, not the profit after tax', async () => {
    const client = testClient(w.db, { fiscalYearStart: '2025-01-01', tradeTaxRate: 380 })
    await post(client, [['S', '1200', '8200', 100_000], ['H', '1200', '4900', 40_000], ['S', '2200', '0963', 7_400], ['S', '2208', '0963', 407], ['S', '4320', '0957', 6_643]])
    for (const kind of ['kst', 'gewst']) w.db.insert('taxLosses', { clientId: client.id, kind, year: 2024, amount: 1_000_000, assessed: 1 })
    // 100,000 - 40,000. The taxes are not deductible (§ 10 Nr. 2 KStG, § 4 Abs. 5b EStG), the loss of 10,000 does not count.
    expect(await values(client, 'returns')).toMatchObject({ '24.1.3': 6_000_000, '24.1.5': 6_000_000 })
  })
  test('Nr. 1: positive income only, a loss from letting does not reduce it; § 27 takes the higher of rent and costs', async () => {
    const client = testClient(w.db, { legalForm: 'privat', profitMethod: 'euer', vatMethod: 'none', vatPeriod: 'none' })
    const id = ensureReturn(w.db, client, 2025, 'est')
    w.db.update('taxReturns', id, { data: JSON.stringify({ 'job:A': [{ id: 'a', values: { employer: 'Muster GmbH', gross: 5_000_000 } }], rental: [{ id: 'r', values: { address: 'Weg 1', owner: 'A', rent: 500_000, interest: 800_000 } }] }) })
    // 50,000 - 1,230 (§ 9a Satz 1 Nr. 1 Buchst. a EStG) = 48,770; letting 5,000 - 8,000 is a loss.
    const services = ['24.1.1', '27.1'].map((service) => ({ service, value: null, rate: null, quantity: 1 }))
    expect(await values(client, 'returns', { services })).toEqual({ '24.1.1': 4_877_000, '27.1': 800_000 })
  })
})

describe('§ 41 StBVV: the version in force when the order was given', () => {
  const bill = async (more: Record<string, unknown>, until: string) => {
    const client = testClient(w.db, { street: 'Weg 2', zip: '74523', city: 'Schwäbisch Hall' })
    const { id: engagementId } = await w.call('practice.saveEngagement', { clientId: client.id, year: 2025, kind: 'bookkeeping', title: 'Buchführung', status: 'working', userId: null, budgetMinutes: 0, billing: 'stbvv', fee: null, services: [{ service: '33.1', value: 95_000_000, rate: 5, quantity: 1 }], ...more })
    const { id } = await w.call('practice.createInvoice', { clientId: client.id, engagementIds: [engagementId], until })
    return (await w.call('practice.invoice', { id })).lines.filter((l: { kind: string }) => l.kind === 'stbvv').map((l: { amount: number }) => l.amount)
  }
  test('an order from before July 2025 keeps the table of 2020: 5/10 of 789 euros', async () => {
    // Table C (BGBl. 2020 I S. 1503): 483 + 9 x 34 = 789.
    expect(await bill({ start: '2025-01-01', due: '2025-12-31' }, '2025-02')).toEqual([39_450, 39_450])
  })
  test('Satz 2: a standing order changes at the end of the year', async () => {
    expect(await bill({ start: '2025-11-01', due: '2026-02-28', ordered: '2025-01-15' }, '2026-02')).toEqual([39_450, 39_450, 41_800, 41_800])
  })
  test('an order from July 2025 on takes the new table: 5/10 of 836 euros', async () => {
    // Table C (BGBl. 2025 I Nr. 105): 512 + 9 x 36 = 836.
    expect(await bill({ start: '2025-07-01', due: '2025-12-31' }, '2025-07')).toEqual([41_800])
  })
})
