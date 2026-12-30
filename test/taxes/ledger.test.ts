import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { fiscalYears } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { ledgerComparison } from '../../src/server/modules/taxes/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const entry = (c: Client, date: string, debit: string, credit: string, amount: number, phase: 'run' | 'close' = 'run') => post(w.db, c.id, [{ date, amount, side: 'S', account: debit, contra: credit, taxKey: '40', phase }])
const yearOf = (c: Client, name: string) => fiscalYears(w.db, c.id).find((y) => y.name === name)!
/** Pays a prepayment quarter in the tax account only. */
async function pay(c: Client, tax: 'kst' | 'gewst', year: number, date: string, main: number, soli = 0, booked = false) {
  await w.call('taxes.savePrepayments', { clientId: c.id, tax, year, quarters: [{ quarter: 1, due: date, main, soli, church: 0 }] })
  const due = (await w.call('taxes.account', { clientId: c.id })).dues.find((d: { tax: string; year: number; kind: string }) => d.tax === tax && d.year === year && d.kind === 'prepayment')
  await w.call('taxes.pay', { clientId: c.id, id: due.id, date, amount: main + soli, note: null, book: booked })
  return due.id as number
}

describe('Steuerkonto und Buchführung', () => {
  test('zeigt, was im Steuerkonto gezahlt, aber nicht gebucht ist', async () => {
    const c = testClient(w.db, { tradeTaxRate: 380, fiscalYearStart: '2025-01-01' })
    await pay(c, 'kst', 2025, '2025-03-10', 7_600_00, 418_00)
    await pay(c, 'gewst', 2025, '2025-02-17', 6_800_00)
    expect(ledgerComparison(w.db, c.id, yearOf(c, '2025'))).toEqual([
      { tax: 'kst', year: 2025, inTaxAccount: 8_018_00, inLedger: 0, difference: 8_018_00 },
      { tax: 'gewst', year: 2025, inTaxAccount: 6_800_00, inLedger: 0, difference: 6_800_00 },
    ])
    entry(c, '2025-03-10', '2200', '1200', 7_600_00)
    entry(c, '2025-03-10', '2208', '1200', 418_00)
    entry(c, '2025-02-17', '4320', '1200', 6_800_00)
    // A provision at the end of the year is no payment.
    entry(c, '2025-12-31', '2200', '0963', 3_000_00, 'close')
    entry(c, '2025-12-31', '1540', '4320', 1_000_00, 'close')
    expect(ledgerComparison(w.db, c.id, yearOf(c, '2025')).map((r) => r.difference)).toEqual([0, 0])
  })
  test('Zahlungen für frühere Jahre stehen in einer eigenen Zeile, gebucht gegen Rückstellung, Forderung oder Vorjahreskonto', async () => {
    const c = testClient(w.db, { tradeTaxRate: 380 })
    const { id } = await w.call('taxes.saveDue', { clientId: c.id, tax: 'kst', year: 2025, kind: 'assessment', due: '2026-09-10', main: 900_00, note: null })
    await w.call('taxes.pay', { clientId: c.id, id, date: '2026-09-10', amount: 900_00, note: null, book: false })
    entry(c, '2026-09-10', '0963', '1200', 700_00)
    entry(c, '2026-09-10', '2203', '1200', 150_00)
    // Releasing the rest of a provision moves no money.
    entry(c, '2026-12-31', '0963', '2735', 80_00, 'close')
    expect(ledgerComparison(w.db, c.id, yearOf(c, '2026'))).toEqual([{ tax: 'kst', year: 2025, inTaxAccount: 900_00, inLedger: 850_00, difference: 50_00 }])
  })
  test('nur gebucht, nicht im Steuerkonto: negativer Unterschied; SKR04', () => {
    const c = testClient(w.db, { chart: 'skr04', tradeTaxRate: 470 })
    entry(c, '2026-05-15', '7610', '1800', 1_650_00)
    expect(ledgerComparison(w.db, c.id, yearOf(c, '2026'))).toEqual([{ tax: 'gewst', year: 2026, inTaxAccount: 0, inLedger: 1_650_00, difference: -1_650_00 }])
  })
})
