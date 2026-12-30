import table from '../../../data/industry/marketplaceFees.json' with { type: 'json' }
import type { Platform } from './types.ts'

/** shown: invoice with German VAT. reverse: without VAT, the seller owes it (§ 13b UStG). free: exempt, § 4 Nr. 8 UStG. */
export const feeTaxes = { shown: 'Mit deutscher Umsatzsteuer', reverse: 'Ohne Steuer, § 13b UStG', free: 'Steuerfrei' } as const
export type FeeTax = keyof typeof feeTaxes
export const feeKinds = ['fee', 'shipping', 'ads', 'payment'] as const
export type FeeKind = (typeof feeKinds)[number]
export const isFeeKind = (type: string): type is FeeKind => (feeKinds as readonly string[]).includes(type)
/** Charges for payments can be exempt, services of a marketplace cannot. */
export const taxesOf = (kind: FeeKind): FeeTax[] => (kind === 'payment' ? ['free', 'reverse', 'shown'] : ['shown', 'reverse'])

export interface FeeFact {
  platform: string
  /** Marketplaces whose files we do not read. */
  name?: string
  kinds: FeeKind[]
  /** Nothing to look up on an invoice. */
  sure?: boolean
  values: { from: string; tax: FeeTax }[]
  text: string
  source: string
  checked: string
}
export const feeFacts = table as FeeFact[]

/** What somebody read on the invoice: from this day on, until the marketplace changes its invoices or somebody says otherwise. */
export interface FeeRule {
  platform: Platform
  kind: FeeKind
  from: string
  tax: FeeTax
}
export const feeFactOf = (platform: string, kind: FeeKind): FeeFact | undefined => feeFacts.find((f) => f.platform === platform && f.kinds.includes(kind))
export interface FeeTaxFound {
  tax: FeeTax
  from: string
  /** Somebody looked at the invoice. */
  confirmed: boolean
}
export function feeTaxOn(platform: Platform, kind: FeeKind, day: string, own: FeeRule[]): FeeTaxFound {
  const usual = (feeFactOf(platform, kind)?.values ?? [{ from: '', tax: kind === 'payment' ? ('free' as const) : ('reverse' as const) }]).map((v) => ({ ...v, confirmed: false }))
  const said = own.filter((r) => r.platform === platform && r.kind === kind).map((r) => ({ from: r.from, tax: r.tax, confirmed: true }))
  return [...usual, ...said].filter((v) => v.from <= day).sort((a, b) => b.from.localeCompare(a.from) || Number(b.confirmed) - Number(a.confirmed))[0] ?? usual[0]!
}

/** Reads from the text of an invoice which of the two it is; null when it does not say. */
export function taxOnInvoice(text: string): Exclude<FeeTax, 'free'> | null {
  const reverse = /§\s*13\s*b|reverse[\s-]?charge|steuerschuldnerschaft des leistungsempf|article 19[46]|artikel 19[46]/i.test(text)
  const rate = /\b19(?:[.,]0{1,2})?\s?%/.test(text) && /umsatzsteuer|mwst|mehrwertsteuer|\bust\b|\bvat\b/i.test(text)
  return reverse === rate ? null : reverse ? 'reverse' : 'shown'
}
