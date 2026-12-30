import { beforeAll, describe, expect, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { gewstForYear, kstForYear } from '../../src/server/modules/taxes/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const yearOf = (c: Client, y: number) => fiscalYearAt(w.db, c.id, `${y}-06-01`)!.id
const read = async (c: Client, year: number, kind: string) => {
  const { id } = await w.call('taxes.open', { clientId: c.id, year, kind })
  return w.call('taxes.return', { clientId: c.id, id })
}
/** Gain of 2026 in a reserve that is released at the end of 2027. */
async function released(c: Client, kind: 'gain' | 'shares', amount: number) {
  addFiscalYear(w.db, c.id, '2027-01-01')
  post(w.db, c.id, [['2026-02-01', amount], ['2027-03-01', 80_000_00]].map(([date, value]) => ({ date: String(date), amount: Number(value), side: 'H', account: '8400', contra: '1200', taxKey: '40' })))
  const { id } = await w.call('assets.saveReserve', { clientId: c.id, kind, sold: kind === 'gain' ? 'land' : 'shares', name: 'Verkauf', date: '2026-02-01', price: amount + 10_000_00, bookValue: 10_000_00, amount })
  await w.call('assets.releaseReserve', { clientId: c.id, id, amount, fiscalYearId: yearOf(c, 2027) })
}

describe('Auflösung einer Rücklage nach § 6b EStG mit Gewinnzuschlag', () => {
  test('Körperschaftsteuer: 100.000 aufgelöst, 6 % für ein volles Jahr, § 6b Abs. 7 EStG', async () => {
    const c = testClient(w.db, { tradeTaxRate: 400, fiscalYearStart: '2026-01-01' })
    await released(c, 'gain', 100_000_00)
    // 80.000 + 100.000 + 6.000
    expect(kstForYear(w.db, c.id, 2027)).toMatchObject({ taxableIncome: 186_000_00, corporateTax: 27_900_00 })
    expect(gewstForYear(w.db, c.id, 2027)!.taxableIncome).toBe(186_000_00)
    const { suggestions, outcome } = await read(c, 2027, 'kst')
    expect(suggestions['exempt/1/reserveSurcharge']).toEqual({ value: 6_000_00, source: 'Rücklagen der Anlagenbuchhaltung' })
    expect(outcome.steps).toContainEqual(expect.objectContaining({ law: '§ 6b Abs. 7 EStG', amount: 6_000_00 }))
  })
  test('Einkommensteuer: Rücklage aus Anteilen, 60 % zählen, auch beim Zuschlag, § 6b Abs. 10 Satz 8, 9, § 3 Nr. 40 EStG', async () => {
    const shop = testClient(w.db, { legalForm: 'einzelunternehmen', tradeTaxRate: 400, fiscalYearStart: '2026-01-01' })
    await released(shop, 'shares', 50_000_00)
    const owner = testClient(w.db, { name: 'Eva', legalForm: 'privat' })
    const { id } = await w.call('taxes.open', { clientId: owner.id, year: 2027, kind: 'est' })
    const { item } = await w.call('taxes.addEntry', { clientId: owner.id, id, key: 'business:A' })
    await w.call('taxes.save', { clientId: owner.id, id, changes: [{ path: `business:A/${item}/client`, value: shop.id }] })
    // 80.000 + 60 % of 50.000 + 6 % of 30.000
    expect((await w.call('taxes.return', { clientId: owner.id, id })).suggestions[`business:A/${item}/profit`].value).toBe(111_800_00)
  })
  test('Investitionsabzugsbetrag: Abzug außerhalb der Bilanz, § 7g Abs. 1 EStG', async () => {
    const c = testClient(w.db, { tradeTaxRate: 400, fiscalYearStart: '2026-01-01' })
    post(w.db, c.id, [{ date: '2026-03-01', amount: 80_000_00, side: 'H', account: '8400', contra: '1200', taxKey: '40' }])
    await w.call('assets.saveDeduction', { clientId: c.id, fiscalYearId: yearOf(c, 2026), name: 'Säge', planned: 40_000_00, amount: 20_000_00, profit: 80_000_00 })
    expect(kstForYear(w.db, c.id, 2026)!.taxableIncome).toBe(60_000_00)
    expect((await read(c, 2026, 'kst')).suggestions['exempt/1/investment'].value).toBe(20_000_00)
  })
})

test('Vorabanforderung: Übersicht, Mandant und Erklärung zeigen die Frist aus dem Fristenbuch, § 149 Abs. 4 AO', async () => {
  const c = testClient(w.db)
  const year = Number(today().slice(0, 4)) - 1
  const { id } = await w.call('taxes.open', { clientId: c.id, year, kind: 'kst' })
  const usual = (await w.call('taxes.return', { clientId: c.id, id })).due
  const demand = await w.call('practice.saveDemand', { clientId: c.id, taxYear: year, notice: addDays(today(), -150), delivery: 'served', reason: 'late' })
  expect(demand.due < usual).toBe(true)
  const shown = async () => [(await w.call('taxes.board', { year })).rows.find((r: { id: number }) => r.id === id).due, (await w.call('taxes.returns', { clientId: c.id })).rows.at(-1).due, (await w.call('taxes.return', { clientId: c.id, id })).due]
  expect(await shown()).toEqual([demand.due, demand.due, demand.due])
  // Opened after the order: the same day, and the usual one again once the order is gone
  const later = await w.call('taxes.open', { clientId: c.id, year, kind: 'gewst' })
  const dueLater = async () => (await w.call('taxes.return', { clientId: c.id, id: later.id })).due
  expect(await dueLater()).toBe(demand.due)
  await w.call('practice.removeDemand', { id: demand.id, reason: 'aufgehoben' })
  expect([...(await shown()), await dueLater()]).toEqual([usual, usual, usual, usual])
})
