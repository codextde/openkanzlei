import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { saveAsset } from '../../src/server/modules/assets/register.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { gewstForYear, kstForYear } from '../../src/server/modules/taxes/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const yearOf = (c: Client, y: number) => fiscalYearAt(w.db, c.id, `${y}-06-01`)!.id
const bank = { skr03: '1200', skr04: '1800' } as const
const sales = (c: Client, date: string, amount: number) => post(w.db, c.id, [{ date, amount, side: 'H', account: c.chart === 'skr03' ? '8400' : '4400', contra: bank[c.chart as 'skr03'], taxKey: '40' }])
/** Shares in a corporation, bought for 20.000 euro and kept in the asset register. */
function shares(c: Client, acquired = '2026-01-10', name = 'Anteile Holz GmbH', cost = 20_000_00): number {
  const account = c.chart === 'skr03' ? '0517' : '0850'
  post(w.db, c.id, [{ date: acquired, amount: cost, side: 'S', account, contra: bank[c.chart as 'skr03'], text: name }])
  return saveAsset(w.db, c.id, { name, account, type: 'financial', acquired, cost, plans: { [c.profitMethod === 'bilanz' ? 'hgb' : 'tax']: { method: { kind: 'none' } } } })
}
const sell = (c: Client, id: number, proceeds: number) => w.call('assets.dispose', { clientId: c.id, id, date: '2026-08-03', kind: 'sale', vat: 'free', contra: bank[c.chart as 'skr03'], proceeds })
/** Profit of the business in the income tax return of its owner. */
async function ownerProfit(shop: Client, year: number): Promise<number> {
  const owner = testClient(w.db, { name: 'Eva', legalForm: 'privat' })
  const { id } = await w.call('taxes.open', { clientId: owner.id, year, kind: 'est' })
  const { item } = await w.call('taxes.addEntry', { clientId: owner.id, id, key: 'business:A' })
  await w.call('taxes.save', { clientId: owner.id, id, changes: [{ path: `business:A/${item}/client`, value: shop.id }] })
  return (await w.call('taxes.return', { clientId: owner.id, id })).suggestions[`business:A/${item}/profit`].value
}

describe('Anteile aus der Anlagenbuchhaltung verkauft', () => {
  test('GmbH mit Gewinn: 5 % von 80.000 zählen, § 8b Abs. 2, 3 KStG', async () => {
    for (const chart of ['skr03', 'skr04'] as const) {
      const c = testClient(w.db, { chart, tradeTaxRate: 400 })
      sales(c, '2026-02-01', 50_000_00)
      await sell(c, shares(c), 100_000_00)
      expect(kstForYear(w.db, c.id, 2026)!.taxableIncome).toBe(54_000_00)
      expect(gewstForYear(w.db, c.id, 2026)!.tradeIncome).toBe(54_000_00)
    }
  })
  test('GmbH mit Verlust: mindert das Einkommen nicht, § 8b Abs. 3 Satz 3 KStG', async () => {
    for (const chart of ['skr03', 'skr04'] as const) {
      const c = testClient(w.db, { chart, tradeTaxRate: 400 })
      sales(c, '2026-02-01', 50_000_00)
      await sell(c, shares(c), 5_000_00)
      expect(kstForYear(w.db, c.id, 2026)!.taxableIncome).toBe(50_000_00)
    }
  })
  test('Einzelunternehmen: 60 % von Gewinn und Verlust, § 3 Nr. 40 Satz 1 Buchst. a, § 3c Abs. 2 EStG', async () => {
    for (const profitMethod of ['bilanz', 'euer'] as const) {
      for (const chart of ['skr03', 'skr04'] as const) {
        for (const [proceeds, profit] of [[100_000_00, 98_000_00], [5_000_00, 41_000_00]] as const) {
          const c = testClient(w.db, { chart, legalForm: 'einzelunternehmen', profitMethod })
          sales(c, '2026-02-01', 50_000_00)
          await sell(c, shares(c), proceeds)
          expect([chart, profitMethod, await ownerProfit(c, 2026)]).toEqual([chart, profitMethod, profit])
        }
      }
    }
  })
})

describe('Gewinn aus Anteilen in einer Rücklage, § 6b Abs. 10 EStG', () => {
  const withReserve = async () => {
    const c = testClient(w.db, { legalForm: 'einzelunternehmen' })
    addFiscalYear(w.db, c.id, '2027-01-01')
    sales(c, '2026-02-01', 50_000_00)
    sales(c, '2027-02-01', 50_000_00)
    const sold = shares(c)
    await sell(c, sold, 100_000_00)
    const { id } = await w.call('assets.saveReserve', { clientId: c.id, kind: 'shares', sold: 'shares', assetId: sold, name: 'Anteile Holz GmbH', date: '2026-08-03', price: 100_000_00, bookValue: 20_000_00, amount: 80_000_00, reason: 'Vorbesitzzeit' })
    return { c, id }
  }
  test('im Jahr des Verkaufs bleibt der Gewinn ganz außer Ansatz', async () => {
    const { c } = await withReserve()
    expect(await ownerProfit(c, 2026)).toBe(50_000_00)
  })
  test('aufgelöst: 60 % zählen und 6 % Zuschlag darauf', async () => {
    const { c, id } = await withReserve()
    await w.call('assets.releaseReserve', { clientId: c.id, id, amount: 80_000_00, fiscalYearId: yearOf(c, 2027) })
    // 50.000 + 60 % of 80.000 + 6 % of 48.000
    expect(await ownerProfit(c, 2027)).toBe(100_880_00)
  })
  test('auf neue Anteile übertragen: kein Gewinn im Jahr der Übertragung', async () => {
    const { c, id } = await withReserve()
    const next = shares(c, '2027-03-01', 'Anteile Stein GmbH', 90_000_00)
    await w.call('assets.transferReserve', { clientId: c.id, id, assetId: next, amount: 80_000_00 })
    expect(await ownerProfit(c, 2027)).toBe(50_000_00)
  })
})
