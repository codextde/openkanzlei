import { expect, test } from 'bun:test'
import { fromPrinted, toEntry } from '../../src/web/pages/booking/line.ts'

const invoice = { id: 7, kind: 'invoice_in' as const, date: '2026-12-08', number: 'HRB-20418', title: null, partnerName: 'Hudson Router Bits Inc.', amount: 110000, currency: 'USD', fxAmount: 118800, fxRate: 1.08 }

test('a receipt in dollars: the dollars are what is printed, the euros what it is worth', () => {
  const line = fromPrinted(invoice, { credit: false, dueDate: '2026-12-31', settle: '70001' }, '2026-12-01')
  expect(line).toMatchObject({ amount: 110000, currency: 'USD', fxAmount: 118800, fxRate: 1.08, side: 'H', account: '70001', second: '31.12.2026', date: '2026-12-08' })
  expect(toEntry({ ...line, contra: '3400' })).toMatchObject({ amount: 110000, currency: 'USD', fxAmount: 118800, fxRate: 1.08 })
})
test('without a rate the amount in euro stays open', () => {
  expect(fromPrinted({ ...invoice, amount: null, fxRate: null }, null, '2026-12-01')).toMatchObject({ amount: null, fxAmount: 118800, fxRate: null })
})
test('a credit note in dollars turns the side, the amounts stay positive', () => {
  expect(fromPrinted({ ...invoice, amount: -110000, fxAmount: -118800 }, null, '2026-12-01')).toMatchObject({ amount: 110000, fxAmount: 118800, side: 'S' })
})
test('a receipt in euro has no currency', () => {
  expect(fromPrinted({ ...invoice, currency: 'EUR', fxAmount: null, fxRate: null }, null, '2026-12-01')).toMatchObject({ amount: 110000, currency: '', fxAmount: null })
})
