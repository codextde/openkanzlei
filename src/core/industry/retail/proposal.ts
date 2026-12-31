import { endOfMonth } from '../../dates.ts'
import { type Cents, sum } from '../../money.ts'
import { ossCountry } from '../../vat/oss.ts'
import { type FeeRule, feeTaxOn, isFeeKind } from './feeTax.ts'
import { type Platform, type RowType, rowTypes, type Settlement, type SettlementRow } from './types.ts'

/** What an amount is booked on; each has an account in the settings. */
export const retailRoles = {
  sale19: 'Verkäufe 19 %',
  sale7: 'Verkäufe 7 %',
  small: 'Verkäufe als Kleinunternehmer',
  oss: 'Verkäufe in andere EU-Länder (OSS)',
  export: 'Verkäufe ins Drittland',
  deemed: 'Verkäufe, die der Marktplatz versteuert',
  feeVat: 'Verkaufsgebühren mit Umsatzsteuer',
  fee: 'Verkaufsgebühren (§ 13b)',
  shippingVat: 'Versand über den Marktplatz mit Umsatzsteuer',
  shipping: 'Versand über den Marktplatz (§ 13b)',
  adsVat: 'Werbung auf dem Marktplatz mit Umsatzsteuer',
  ads: 'Werbung auf dem Marktplatz (§ 13b)',
  payment: 'Zahlungsgebühren ohne Umsatzsteuer',
  paymentReverse: 'Zahlungsgebühren (§ 13b)',
  reserve: 'Einbehalte',
  tax: 'Steuer, die der Marktplatz abführt',
  other: 'Sonstiges',
} as const
export type RetailRole = keyof typeof retailRoles
/** null: the person who checks has to choose. */
export type RetailAccounts = Record<RetailRole, string | null>

export interface ProposalOptions {
  /** Rate for sales in Germany when the file does not show one. */
  rate: 7 | 19
  /** Sales to consumers in other EU countries are taxed there; otherwise below the threshold here. */
  oss: boolean
  /** Sales on which the threshold does not count, because the seller is registered for the One-Stop-Shop (§ 3f Satz 4 UStG). */
  waived?: (row: SettlementRow) => boolean
  /** Money back for a sale the program does not know, near the day the registration begins or ends. */
  unsure?: (row: SettlementRow) => boolean
  /** Kleinunternehmer. */
  small: boolean
  /** What invoices of the marketplaces showed; otherwise what is usual. */
  feeRules?: FeeRule[]
  accounts: RetailAccounts
}
export interface ProposalLine {
  key: string
  type: RowType
  date: string
  amount: Cents
  country: string | null
  vatRate: number | null
  account: string | null
  /** Somebody has to look. small: a Kleinunternehmer whose sales are taxed abroad chooses the account; refund: the tax follows a sale the program does not know. */
  check?: 'small' | 'refund'
  /** What the sum is made of, largest first. */
  parts: { label: string; amount: Cents }[]
}

function roleOf(platform: Platform, r: SettlementRow, o: ProposalOptions): { role: RetailRole; vatRate: number | null; check?: ProposalLine['check'] } {
  if (isFeeKind(r.type)) {
    const { tax } = feeTaxOn(platform, r.type, r.date, o.feeRules ?? [])
    if (r.type === 'payment') return { role: tax === 'free' ? 'payment' : tax === 'reverse' ? 'paymentReverse' : 'feeVat', vatRate: null }
    return { role: tax === 'shown' ? `${r.type}Vat` : r.type, vatRate: null }
  }
  if (r.type !== 'sale' && r.type !== 'refund') return { role: r.type, vatRate: null }
  if (r.marketTax) return { role: 'deemed', vatRate: null }
  const abroad = r.country && r.country !== 'DE' ? r.country : null
  const eu = abroad ? ossCountry(abroad) : undefined
  if (abroad && !eu) return { role: 'export', vatRate: null }
  const check = eu && o.unsure?.(r) && (o.small || !o.oss) ? { check: 'refund' as const } : {}
  // § 19 UStG exempts sales in Germany only. Whether the other country exempts them too (§ 19a UStG) a person knows.
  if (eu && (o.small ? o.waived?.(r) : o.oss || o.waived?.(r))) return { role: 'oss', vatRate: r.rate && r.rate !== 7 && r.rate !== 19 ? r.rate : eu.standard, ...(o.small ? { check: 'small' } : check) }
  if (o.small) return { role: 'small', vatRate: null, ...check }
  const rate = r.rate ?? o.rate
  return { role: rate === 7 ? 'sale7' : 'sale19', vatRate: rate, ...check }
}

const order = Object.keys(rowTypes)
/** One line per kind, country and rate, for each month, so that sales count in the period in which they were made. */
export function proposal(s: Settlement, o: ProposalOptions): ProposalLine[] {
  const groups = new Map<string, ProposalLine & { labels: Map<string, Cents> }>()
  for (const r of s.rows) {
    const { role, vatRate, check } = roleOf(s.platform, r, o)
    const month = r.date.slice(0, 7)
    const key = [month, r.type, role, r.country ?? '', vatRate ?? '', ...(check ? [check] : [])].join('|')
    const end = endOfMonth(r.date)
    const g = groups.get(key) ?? { key, type: r.type, date: end < s.to ? end : s.to, amount: 0, country: r.country, vatRate, account: check === 'small' ? null : o.accounts[role], ...(check ? { check } : {}), parts: [], labels: new Map<string, Cents>() }
    groups.set(key, g)
    g.amount += r.amount
    g.labels.set(r.label, (g.labels.get(r.label) ?? 0) + r.amount)
  }
  return [...groups.values()]
    .filter((g) => g.amount !== 0)
    .map(({ labels, ...g }) => ({ ...g, parts: [...labels].map(([label, amount]) => ({ label, amount })).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)) }))
    .sort((a, b) => a.date.localeCompare(b.date) || order.indexOf(a.type) - order.indexOf(b.type) || (a.country ?? '').localeCompare(b.country ?? '') || (a.vatRate ?? 0) - (b.vatRate ?? 0))
}

/** Foreign cents into euro cents; `rate`: units for one euro. What rounding leaves goes to the largest amount. */
export function convert(amounts: Cents[], rate: number): Cents[] {
  const euros = amounts.map((a) => Math.round(a / rate))
  const left = Math.round(sum(amounts) / rate) - sum(euros)
  if (left !== 0) {
    const largest = amounts.reduce((best, a, i) => (Math.abs(a) > Math.abs(amounts[best]!) ? i : best), 0)
    euros[largest]! += left
  }
  return euros
}
