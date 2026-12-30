import { type Columns, openTable } from './table.ts'
import { ossCountry } from '../../vat/oss.ts'
import { round, sum } from '../../money.ts'
import { type ReadResult, type RowType, type Settlement, SettlementError } from './types.ts'
import { dateReader, moneyOf, rateValue } from './values.ts'

type Field = 'date' | 'type' | 'order' | 'country' | 'net' | 'gross' | 'paidIn' | 'currency' | 'rate' | 'payout' | 'payoutDate' | 'text' | 'marketTax' | 'ref'
/** Transaction report of eBay in English and German. */
const columns: Columns<Field> = {
  date: { names: ['Transaction creation date', 'Transaction date', 'Datum der Transaktion', 'Datum der Transaktionserstellung'] },
  type: { names: ['Type', 'Typ'] },
  order: { names: ['Order number', 'Order ID', 'Bestellnr.', 'Bestellnummer'], optional: true },
  country: { names: ['Ship to country', 'Versand an Land', 'Versand nach - Land', 'Versand nach Land'], optional: true },
  net: { names: ['Net amount', 'Nettobetrag'] },
  gross: { names: ['Gross transaction amount', 'Bruttotransaktionsbetrag', 'Bruttobetrag der Transaktion', 'Transaktionsbetrag (inkl. Kosten)'] },
  // Net is in the currency of the payout, gross and the fees in that of the buyer.
  paidIn: { names: ['Payout currency', 'Auszahlungswährung'], optional: true },
  currency: { names: ['Transaction currency', 'Transaktionswährung'], optional: true },
  rate: { names: ['Exchange rate', 'Wechselkurs'], optional: true },
  payout: { names: ['Payout ID', 'Auszahlungsnr.', 'Auszahlungsnummer', 'Auszahlung Nr.'] },
  payoutDate: { names: ['Payout date', 'Auszahlungsdatum'] },
  text: { names: ['Description', 'Beschreibung'], optional: true },
  marketTax: { names: ['eBay collected tax', 'Von eBay eingezogene Steuer', 'Von eBay erhobene Steuer'], optional: true },
  ref: { names: ['Transaction ID', 'Transaktionsnr.', 'Transaktionsnummer'], optional: true },
}

function typeOf(type: string, text: string): RowType | 'payout' | 'collected' {
  if (/^(payout|auszahlung)/i.test(type)) return 'payout'
  // "Gebühr" and "Charge" alone: collected from the payment method of the seller. Real fees are "Sonstige Gebühr" and "Other fee".
  if (/^(charge|gebühr(en)?)$/i.test(type.trim())) return 'collected'
  if (/^(order|bestellung|verkauf|sale)/i.test(type)) return 'sale'
  if (/refund|erstattung|claim|^fall|dispute|streitfall|zahlungsanfechtung/i.test(type)) return 'refund'
  if (/hold|einbehalt|einbehalten/i.test(type)) return 'reserve'
  if (/label|etikett/i.test(type)) return 'shipping'
  if (/fee|gebühr|charge|belastung/i.test(type)) return /promoted|advert|anzeige|werb/i.test(text) ? 'ads' : 'fee'
  return 'other'
}
const countries: Record<string, string> = { deutschland: 'DE', germany: 'DE', österreich: 'AT', austria: 'AT', schweiz: 'CH', switzerland: 'CH', frankreich: 'FR', france: 'FR', italien: 'IT', italy: 'IT', niederlande: 'NL', netherlands: 'NL', belgien: 'BE', belgium: 'BE', spanien: 'ES', spain: 'ES', polen: 'PL', poland: 'PL', luxemburg: 'LU', luxembourg: 'LU', dänemark: 'DK', denmark: 'DK', 'vereinigtes königreich': 'GB', großbritannien: 'GB', 'united kingdom': 'GB', usa: 'US', 'united states': 'US' }
const countryOf = (text: string): string | null => (/^[A-Z]{2}$/.test(text) ? text : (countries[text.toLowerCase()] ?? null))

export function readEbay(head: string[], rows: string[][]): Omit<ReadResult, 'platform'> {
  const t = openTable('ebay', head, rows, columns)
  const day = dateReader([...t.column('date'), ...t.column('payoutDate')])
  const found = new Map<string, Settlement>()
  const count = { open: 0, unreadable: 0 }
  /** Without a column for it, the payout is in the currency of the lines that needed no exchange; eBay pays German sellers in euros. */
  const paidIn = new Map<string, string>()
  for (const row of rows) {
    const id = t.get(row, 'payout')
    const currency = t.get(row, 'paidIn') || ((rateValue(t.get(row, 'rate')) ?? 1) === 1 ? t.get(row, 'currency') : '')
    if (id && currency && (t.get(row, 'paidIn') || currency === 'EUR' || !paidIn.has(id))) paidIn.set(id, currency)
  }
  for (const row of rows) {
    const type = typeOf(t.get(row, 'type'), t.get(row, 'text'))
    if (type === 'payout') continue
    const id = t.get(row, 'payout')
    const paid = day(t.get(row, 'payoutDate'))
    if (!id || !paid) {
      count.open++
      continue
    }
    const date = day(t.get(row, 'date'))
    const net = moneyOf(t.get(row, 'net'))
    const gross = moneyOf(t.get(row, 'gross')) ?? net
    if (!date || net === null || gross === null) {
      count.unreadable++
      continue
    }
    const s = found.get(id) ?? { platform: 'ebay', payoutId: id, date: paid, from: date, to: paid, currency: paidIn.get(id) ?? 'EUR', total: 0, rows: [], payouts: [] }
    found.set(id, s)
    if (date < s.from) s.from = date
    if (type === 'collected') {
      s.payouts.push({ date, amount: -net, kind: 'collected' })
      continue
    }
    const text = t.get(row, 'text')
    const currency = t.get(row, 'currency') || s.currency
    const rate = currency === s.currency ? 1 : rateValue(t.get(row, 'rate'))
    if (rate === null) throw new SettlementError(`Die Transaktion ${t.get(row, 'order') || `vom ${t.get(row, 'date')}`} lautet auf ${currency}, ausgezahlt wurden ${s.currency}. Es fehlt der Wechselkurs. Bitte laden Sie den Bericht mit der Spalte „Wechselkurs“ herunter.`)
    const sold = round(gross * rate)
    const common = { date, order: t.get(row, 'order') || null, ref: t.get(row, 'ref') || null, rate: null, marketTax: false }
    const deal = type === 'sale' || type === 'refund'
    s.rows.push({ ...common, type, amount: sold, label: `${text || t.get(row, 'type')}${rate === 1 ? '' : `, umgerechnet aus ${currency}`}`, country: deal ? countryOf(t.get(row, 'country')) : null, marketTax: deal && Boolean(moneyOf(t.get(row, 'marketTax'))) })
    if (net !== sold) s.rows.push({ ...common, type: 'fee', amount: net - sold, label: 'Verkaufsprovision', country: null })
    s.total += net
  }
  // A refund often comes without a country: it follows its order.
  for (const s of found.values()) {
    const known = new Map(s.rows.filter((r) => r.country && r.order).map((r) => [r.order, r.country]))
    for (const r of s.rows) if ((r.type === 'sale' || r.type === 'refund') && !r.country) r.country = known.get(r.order) ?? null
    // Sales tax eBay collected in the USA changes nothing here: the goods left the country, § 4 Nr. 1 Buchst. a UStG. Only in the EU the marketplace is the seller, § 3 Abs. 3a UStG.
    for (const r of s.rows) if (r.marketTax && r.country && r.country !== 'DE' && !ossCountry(r.country)) r.marketTax = false
  }
  const settlements = [...found.values()].map((s) => ({ ...s, payouts: [{ date: s.date, amount: s.total - sum(s.payouts.map((p) => p.amount)) }, ...s.payouts].filter((p) => p.amount !== 0) })).sort((a, b) => a.date.localeCompare(b.date))
  return { settlements, skipped: [{ reason: 'open', count: count.open }, { reason: 'unreadable', count: count.unreadable }] }
}
