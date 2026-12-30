import { endOfMonth } from '../../dates.ts'
import { type Cents, sum } from '../../money.ts'
import { type Columns, openTable } from './table.ts'
import type { Payout, ReadResult, RowType, Settlement } from './types.ts'
import { dateReader, moneyOf } from './values.ts'

type Field = 'date' | 'type' | 'status' | 'currency' | 'gross' | 'fee' | 'net' | 'ref' | 'tax' | 'country' | 'impact' | 'invoice' | 'parent'
/** Activity download of PayPal in English and German. */
const columns: Columns<Field> = {
  date: { names: ['Date', 'Datum'] },
  type: { names: ['Type', 'Typ', 'Description', 'Beschreibung'] },
  status: { names: ['Status'], optional: true },
  currency: { names: ['Currency', 'Währung'] },
  gross: { names: ['Gross', 'Brutto'] },
  fee: { names: ['Fee', 'Entgelt', 'Gebühr'], optional: true },
  net: { names: ['Net', 'Netto'] },
  ref: { names: ['Transaction ID', 'Transaktionscode'] },
  tax: { names: ['Sales Tax', 'Umsatzsteuer', 'Betrag der Umsatzsteuer'], optional: true },
  country: { names: ['Country Code', 'Buyer Country Code', 'Ländervorwahl', 'Ländercode', 'Land Vorwahl'], optional: true },
  impact: { names: ['Balance Impact', 'Auswirkung auf Guthaben'], optional: true },
  invoice: { names: ['Invoice Number', 'Rechnungsnummer'], optional: true },
  parent: { names: ['Reference Txn ID', 'Zugehöriger Transaktionscode'], optional: true },
}

function typeOf(type: string, gross: Cents): RowType | 'payout' | 'exchange' {
  if (/conversion|umrechnung/i.test(type)) return 'exchange'
  if (/withdrawal|abbuchung|transfer to bank|überweisung auf (das )?bankkonto|auszahlung/i.test(type)) return 'payout'
  if (/hold|reserve|einbehalt|autorisierung|authorization/i.test(type)) return 'reserve'
  if (/refund|rückzahlung|rückerstattung|erstattung|chargeback|rückbuchung|reversal|stornierung/i.test(type)) return /fee|gebühr/i.test(type) ? 'payment' : 'refund'
  if (/fee|gebühr/i.test(type)) return 'payment'
  if (/deposit|einzahlung|gutschrift von bank|bank.*(einzug|gutschrift)/i.test(type)) return 'other'
  return gross > 0 && /payment|zahlung|checkout|kauf|sale|verkauf/i.test(type) ? 'sale' : 'other'
}
/** Rate out of the tax the shop handed over, when it fits one of the two. */
function rateOf(gross: Cents, tax: Cents | null): number | null {
  if (!tax || Math.abs(tax) >= Math.abs(gross)) return null
  const rate = (Math.abs(tax) * 100) / (Math.abs(gross) - Math.abs(tax))
  return [7, 19].find((r) => Math.abs(rate - r) < 0.4) ?? null
}

/** PayPal keeps a running balance: one settlement per month and currency, withdrawals are its payouts. */
export function readPaypal(head: string[], rows: string[][]): Omit<ReadResult, 'platform'> {
  const t = openTable('paypal', head, rows, columns)
  const day = dateReader(t.column('date'))
  const found = new Map<string, Settlement>()
  const count = { open: 0, memo: 0, unreadable: 0 }
  const exchanges: { key: string; currency: string; payout: Payout }[] = []
  for (const row of rows) {
    const status = t.get(row, 'status')
    if (status && !/^(completed|abgeschlossen|processed|bearbeitet)/i.test(status)) {
      count.open++
      continue
    }
    if (/^memo/i.test(t.get(row, 'impact'))) {
      count.memo++
      continue
    }
    const date = day(t.get(row, 'date'))
    const gross = moneyOf(t.get(row, 'gross'))
    const net = moneyOf(t.get(row, 'net')) ?? gross
    if (!date || gross === null || net === null) {
      count.unreadable++
      continue
    }
    const month = date.slice(0, 7)
    const currency = t.get(row, 'currency') || 'EUR'
    const id = currency === 'EUR' ? month : `${month} ${currency}`
    const s = found.get(id) ?? { platform: 'paypal', payoutId: id, date: endOfMonth(date), from: `${month}-01`, to: endOfMonth(date), currency, total: 0, rows: [], payouts: [] }
    found.set(id, s)
    const type = typeOf(t.get(row, 'type'), gross)
    const ref = t.get(row, 'ref') || null
    if (type === 'payout') {
      s.payouts.push({ date, amount: -net, ref })
      continue
    }
    if (type === 'exchange') {
      const payout: Payout = { date, amount: -net, ref, kind: 'exchange' }
      s.payouts.push(payout)
      exchanges.push({ key: t.get(row, 'parent') || date, currency, payout })
      continue
    }
    const deal = type === 'sale' || type === 'refund'
    const common = { date, order: t.get(row, 'invoice') || t.get(row, 'parent') || ref, ref, marketTax: false }
    s.rows.push({ ...common, type, amount: gross, label: t.get(row, 'type'), country: deal ? t.get(row, 'country') || null : null, rate: deal ? rateOf(gross, moneyOf(t.get(row, 'tax'))) : null })
    if (net !== gross) s.rows.push({ ...common, type: 'payment', amount: net - gross, label: 'Gebühr je Zahlung', country: null, rate: null })
  }
  // An exchange has two lines, one per balance. The euros of one are the value of the other.
  for (const pair of Map.groupBy(exchanges, (e) => e.key).values()) {
    const [euro, foreign] = [pair.filter((e) => e.currency === 'EUR'), pair.filter((e) => e.currency !== 'EUR')]
    if (euro.length === 1 && foreign.length === 1 && Math.sign(euro[0]!.payout.amount) === -Math.sign(foreign[0]!.payout.amount)) foreign[0]!.payout.euro = -euro[0]!.payout.amount
  }
  const settlements = [...found.values()].map((s) => ({ ...s, total: sum(s.rows.map((r) => r.amount)) })).sort((a, b) => a.payoutId.localeCompare(b.payoutId))
  return { settlements, skipped: [{ reason: 'open', count: count.open }, { reason: 'memo', count: count.memo }, { reason: 'unreadable', count: count.unreadable }] }
}
