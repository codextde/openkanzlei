import { expect, test } from 'bun:test'
import { type AccountInput, matterAccount } from '../../src/core/legal/account.ts'

const euro = (n: number) => Math.round(n * 100)
const money = (id: number, direction: 'in' | 'out', amount: number, cancels: number | null = null) => ({ id, date: `2026-03-0${id}`, direction, amount: euro(amount), party: 'Gegner', purpose: 'Zahlung', cancels })

test('advance paid, final invoice less the advance, court fees advanced, client money apart', () => {
  const input: AccountInput = {
    invoices: [
      { id: 1, number: 'R-1', date: '2026-01-10', kind: 'advance', gross: euro(1_190), deducted: 0, status: 'issued', advanceUsed: true },
      { id: 2, number: 'R-2', date: '2026-04-20', kind: 'invoice', gross: euro(3_570), deducted: euro(1_190), status: 'issued' },
      { id: 3, number: null, date: '2026-04-21', kind: 'invoice', gross: euro(500), deducted: 0, status: 'draft' },
    ],
    payments: [{ invoiceId: 1, date: '2026-01-20', amount: euro(1_190) }, { invoiceId: 2, date: '2026-05-02', amount: euro(1_000) }],
    outlays: [{ id: 1, date: '2026-01-25', direction: 'out', amount: euro(1_065), party: 'Landgericht', text: 'Gerichtskosten' }, { id: 2, date: '2026-05-02', direction: 'in', amount: euro(500), party: 'Mandant', text: 'Erstattung' }],
    expenses: [{ id: 1, date: '2026-02-01', text: 'Bahnfahrt', amount: euro(80), invoiceId: null }, { id: 2, date: '2026-02-01', text: 'Kopien', amount: euro(20), invoiceId: 2 }],
    money: [money(1, 'in', 4_000), money(2, 'out', 3_000), money(3, 'in', 700), money(4, 'out', 700, 3)],
  }
  const a = matterAccount(input)
  expect(a.fees).toBe(euro(1_380))
  expect(a.outlays).toBe(euro(565))
  expect(a.unbilled).toBe(euro(80))
  expect(a.advance).toBe(0)
  expect(a.money).toBe(euro(1_000))
  // What the client owes; the client money is not set off by itself.
  expect(a.due).toBe(euro(1_380 + 565 + 80))
  expect(a.lines.map((l) => [l.date, l.fees, l.outlays, l.money])).toEqual([
    ['2026-01-10', euro(1_190), 0, 0], ['2026-01-20', -euro(1_190), 0, 0], ['2026-01-25', 0, euro(1_065), 0], ['2026-03-01', 0, 0, euro(4_000)], ['2026-03-02', 0, 0, -euro(3_000)], ['2026-03-03', 0, 0, euro(700)], ['2026-03-04', 0, 0, -euro(700)],
    ['2026-04-20', euro(2_380), 0, 0], ['2026-05-02', -euro(1_000), 0, 0], ['2026-05-02', 0, -euro(500), 0],
  ])
})
test('a paid advance that no invoice has used is credit of the client', () => {
  const a = matterAccount({ invoices: [{ id: 1, number: 'R-1', date: '2026-01-10', kind: 'advance', gross: euro(1_190), deducted: 0, status: 'issued', advanceUsed: false }], payments: [{ invoiceId: 1, date: '2026-01-20', amount: euro(600) }], outlays: [], expenses: [], money: [] })
  expect([a.fees, a.advance, a.due]).toEqual([euro(590), euro(600), -euro(10)])
})
