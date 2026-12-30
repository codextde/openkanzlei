import { type Columns, openTable } from './table.ts'
import { oneCurrency, type ReadResult, type RowType, type Settlement } from './types.ts'
import { dateReader, moneyOf } from './values.ts'

type Field = 'date' | 'type' | 'order' | 'status' | 'payoutDate' | 'payout' | 'amount' | 'fee' | 'net' | 'currency'
/** Transactions of the payouts of Shopify Payments; names from Shopify's help. */
const columns: Columns<Field> = {
  date: { names: ['Transaction Date'] },
  type: { names: ['Type'] },
  order: { names: ['Order'], optional: true },
  status: { names: ['Payout Status'] },
  payoutDate: { names: ['Payout Date'] },
  payout: { names: ['Payout ID'] },
  amount: { names: ['Amount'] },
  fee: { names: ['Fee'] },
  net: { names: ['Net'] },
  currency: { names: ['Currency'], optional: true },
}

function typeOf(type: string): RowType {
  if (/^charge$/i.test(type)) return 'sale'
  if (/^(refund|refund_failure|refund failure|chargeback|chargeback won|chargeback_won)$/i.test(type)) return 'refund'
  if (/^bill/i.test(type)) return 'fee'
  if (/reserve/i.test(type)) return 'reserve'
  return /sales tax/i.test(type) ? 'tax' : 'other'
}
const labels: Record<string, string> = { charge: 'Zahlung', refund: 'Erstattung', chargeback: 'Rückbuchung', 'chargeback won': 'Rückbuchung gewonnen', adjustment: 'Korrektur', 'bill payment': 'Shopify-Rechnung', 'bill refund': 'Erstattung einer Shopify-Rechnung', reserved_funds: 'Einbehalt' }

export function readShopify(head: string[], rows: string[][]): Omit<ReadResult, 'platform'> {
  const t = openTable('shopify', head, rows, columns)
  const day = dateReader([...t.column('date'), ...t.column('payoutDate')])
  const found = new Map<string, Settlement>()
  const count = { open: 0, unreadable: 0 }
  for (const row of rows) {
    const id = t.get(row, 'payout')
    const paid = day(t.get(row, 'payoutDate'))
    if (!id || !paid || !/^paid$/i.test(t.get(row, 'status'))) {
      count.open++
      continue
    }
    const date = day(t.get(row, 'date'))
    const amount = moneyOf(t.get(row, 'amount'))
    const net = moneyOf(t.get(row, 'net'))
    if (!date || amount === null || net === null) {
      count.unreadable++
      continue
    }
    const s = found.get(id) ?? { platform: 'shopify', payoutId: id, date: paid, from: date, to: paid, currency: t.get(row, 'currency') || 'EUR', total: 0, rows: [], payouts: [] }
    found.set(id, s)
    oneCurrency(s, t.get(row, 'currency'))
    const kind = t.get(row, 'type')
    const common = { date, order: t.get(row, 'order') || null, ref: null, country: null, rate: null, marketTax: false }
    s.rows.push({ ...common, type: typeOf(kind), amount, label: labels[kind.toLowerCase()] ?? kind })
    if (net !== amount) s.rows.push({ ...common, type: 'payment', amount: net - amount, label: kind.toLowerCase() === 'chargeback' ? 'Gebühr für Rückbuchung' : 'Gebühr je Zahlung' })
    s.total += net
    if (date < s.from) s.from = date
  }
  const settlements = [...found.values()].map((s) => ({ ...s, payouts: [{ date: s.date, amount: s.total }] })).sort((a, b) => a.date.localeCompare(b.date))
  return { settlements, skipped: [{ reason: 'open', count: count.open }, { reason: 'unreadable', count: count.unreadable }] }
}
