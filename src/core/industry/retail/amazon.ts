import { addDays } from '../../dates.ts'
import { ossCountry } from '../../vat/oss.ts'
import { type Columns, openTable } from './table.ts'
import { oneCurrency, type ReadResult, type RowType, type Settlement, type SettlementRow } from './types.ts'
import { dateReader, moneyOf } from './values.ts'

/** Settlement report V2, tab separated; names from Amazon's description of the settlement report attributes. */
const names = ['settlement-id', 'settlement-start-date', 'settlement-end-date', 'deposit-date', 'total-amount', 'currency', 'transaction-type', 'order-id', 'marketplace-name', 'amount-type', 'amount-description', 'amount', 'posted-date'] as const
type Field = (typeof names)[number]
const columns = Object.fromEntries(names.map((n) => [n, { names: [n] }])) as Columns<Field>

/** Country of the marketplace; the country the goods went to is not in this file. */
const markets: Record<string, string> = { de: 'DE', fr: 'FR', it: 'IT', es: 'ES', nl: 'NL', pl: 'PL', se: 'SE', ie: 'IE', 'com.be': 'BE', be: 'BE', 'co.uk': 'GB', uk: 'GB', com: 'US', ca: 'CA', 'com.mx': 'MX', 'com.tr': 'TR', 'co.jp': 'JP', 'com.au': 'AU', ae: 'AE' }
const marketCountry = (name: string): string | null => markets[name.toLowerCase().replace(/^(www\.)?amazon\./, '')] ?? null

function typeOf(transaction: string, kind: string, text: string): RowType {
  if (kind === 'ItemWithheldTax' || /MarketplaceFacilitator/i.test(text)) return 'tax'
  if (/^(ItemPrice|Promotion)$/i.test(kind)) return /refund|chargeback|guarantee/i.test(transaction) ? 'refund' : 'sale'
  if (/Reserve Amount/i.test(text)) return 'reserve'
  if (/advertis|sponsored/i.test(`${kind} ${text}`)) return 'ads'
  if (/fulfil?lment|^FBA(?!.*(Reimburse|Reversal))|shipping ?label|postage|inbound|removal/i.test(text)) return 'shipping'
  return /fee|commission|subscription|closing/i.test(`${kind} ${text}`) ? 'fee' : 'other'
}

export function readAmazon(head: string[], rows: string[][]): Omit<ReadResult, 'platform'> {
  const t = openTable('amazon', head, rows, columns)
  const day = dateReader([...t.column('posted-date'), ...t.column('settlement-start-date'), ...t.column('settlement-end-date'), ...t.column('deposit-date')])
  const found = new Map<string, Settlement>()
  let unreadable = 0
  for (const row of rows) {
    const id = t.get(row, 'settlement-id')
    const total = moneyOf(t.get(row, 'total-amount'))
    const s = found.get(id)
    // The first line of a settlement carries its totals and nothing else.
    if (!s && total !== null) {
      const from = day(t.get(row, 'settlement-start-date'))
      const to = day(t.get(row, 'settlement-end-date'))
      if (!id || !from || !to) unreadable++
      else found.set(id, { platform: 'amazon', payoutId: id, from, to, date: day(t.get(row, 'deposit-date')) ?? addDays(to, 2), currency: t.get(row, 'currency') || 'EUR', total, rows: [], payouts: [] })
      continue
    }
    const amount = moneyOf(t.get(row, 'amount'))
    const date = day(t.get(row, 'posted-date'))
    if (!s || amount === null || !date) {
      unreadable++
      continue
    }
    oneCurrency(s, t.get(row, 'currency'))
    const text = t.get(row, 'amount-description')
    const type = typeOf(t.get(row, 'transaction-type'), t.get(row, 'amount-type'), text)
    s.rows.push({ type, date, amount, label: type === 'ads' ? 'Werbung' : text, order: t.get(row, 'order-id') || null, ref: null, country: type === 'sale' || type === 'refund' || type === 'tax' ? marketCountry(t.get(row, 'marketplace-name')) : null, rate: null, marketTax: false })
  }
  for (const s of found.values()) markWithheld(s)
  return { settlements: [...found.values()].map((s) => ({ ...s, payouts: [{ date: s.date, amount: s.total }] })), skipped: [{ reason: 'unreadable', count: unreadable }] }
}

/** Where Amazon keeps back the tax of an order, that tax is not ours: it only passes through, and the rest is our price. */
function markWithheld(s: Settlement): void {
  const key = (r: SettlementRow) => `${r.order}|${r.type === 'refund' || (r.type === 'tax' && r.amount > 0) ? 'refund' : 'sale'}`
  const withheld = new Set(s.rows.filter((r) => r.type === 'tax' && r.order).map(key))
  for (const r of s.rows) {
    if ((r.type !== 'sale' && r.type !== 'refund') || !withheld.has(key(r))) continue
    if (/tax/i.test(r.label)) r.type = 'tax'
    else r.marketTax = !r.country || r.country === 'DE' || Boolean(ossCountry(r.country))
  }
}
