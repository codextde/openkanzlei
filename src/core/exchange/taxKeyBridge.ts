import { euCountries } from '../einvoice/ids.ts'
import { parseTaxKey, taxKeys } from '../ledger/taxkeys.ts'
import type { Account, ChartName, EntryInput } from '../ledger/types.ts'
import { type VatCode, vatRules } from '../vat/codes.ts'

export interface ChartView {
  chart: ChartName
  std(nr: string): string
  account(nr: string): Account | undefined
}

const own = new Set(taxKeys.filter((k) => k.own).map((k) => k.key))

/** Automatic accounts that say the same as our own keys, which no other program knows. */
const automatic: Partial<Record<VatCode, Record<ChartName, string>>> = {
  DREI: { skr03: '8130', skr04: '4130' },
  RC13BAUS: { skr03: '8337', skr04: '4337' },
  EUS: { skr03: '8336', skr04: '4336' },
  SF: { skr03: '8100', skr04: '4100' },
  NSTB: { skr03: '8338', skr04: '4338' },
}
const nstbEu: Record<ChartName, string> = { skr03: '8339', skr04: '4339' }

export interface OutKey {
  key: string
  reversal: boolean
  account: string
  contra: string
  /** Set when an account had to change because the key has no common number. */
  replaced?: { from: string; to: string; key: string }
  /** The key says nothing the other program could understand. */
  lost?: string
}

/** Key, accounts and reversal of an entry as other programs know them. */
export function keyOut(entry: Pick<EntryInput, 'taxKey' | 'account' | 'contra' | 'reversal' | 'country' | 'vatId'>, view: ChartView): OutKey {
  const parsed = parseTaxKey(entry.taxKey)
  const raw = (entry.taxKey ?? '').replace(/^0+/, '')
  const base = { account: entry.account, contra: entry.contra, reversal: Boolean(entry.reversal || parsed?.reversal) }
  if (!parsed) return { ...base, key: raw }
  if (!own.has(raw)) {
    if (!parsed.reversal) return { ...base, key: raw }
    return { ...base, key: parsed.suppressAuto ? (raw[1] === '0' ? '40' : `4${raw[1]}`) : raw[1] === '0' ? '' : raw[1]! }
  }
  const code = parsed.code!
  const sides = [entry.account, entry.contra]
  if (sides.some((nr) => view.account(nr)?.auto === code)) return { ...base, key: '' }
  const revenue = sides.find((nr) => view.account(nr)?.kind === 'revenue')
  // Services: Northern Ireland (XI) is a third country here. Greece is EL in VAT numbers.
  const country = (entry.country || entry.vatId?.slice(0, 2) || '').toUpperCase()
  const eu = code === 'NSTB' && euCountries.includes(country === 'EL' ? 'GR' : country)
  const target = view.std((eu ? nstbEu : automatic[code])?.[view.chart] ?? '')
  if (!revenue || !view.account(target)) return { ...base, key: '', lost: raw }
  const swap = (nr: string) => (nr === revenue ? target : nr)
  return { ...base, account: swap(entry.account), contra: swap(entry.contra), key: '', replaced: { from: revenue, to: target, key: raw } }
}

export interface InKey {
  key: string | null
  reversal: boolean
  /** Unknown here: the user picks one of ours. */
  unknown?: string
}

/** Key of a file: the first of two digits corrects (2 = Generalumkehr, 4 = no automatic, 8 = both), the rest is the tax. */
export function keyIn(raw: string, mapped: Record<string, string> = {}): InKey {
  const key = raw.trim().replace(/^0+/, '')
  if (!key) return { key: null, reversal: false }
  if (Object.hasOwn(mapped, key)) return { key: mapped[key] || null, reversal: false }
  const correction = key.match(/^([248])(\d|\d{3})$/)
  if (correction && (key.length === 4 || !['20', '40', '80'].includes(key))) {
    const [, first, rest] = correction as unknown as [string, string, string]
    const tax = rest.replace(/^0+/, '')
    if (tax && (!parseTaxKey(tax) || own.has(tax))) return { key: null, reversal: false, unknown: key }
    return { key: tax || (first === '2' ? null : '40'), reversal: first !== '4' }
  }
  if (key === '20') return { key: null, reversal: true }
  if (key === '80') return { key: '40', reversal: true }
  if (own.has(key) || !parseTaxKey(key)) return { key: null, reversal: false, unknown: key }
  return { key, reversal: false }
}

/** VAT that becomes due on payment, moved between "nicht fällig" and due; programs with that method book it themselves. */
export function isVatTransfer(entry: Pick<EntryInput, 'account' | 'contra'>, view: ChartView): boolean {
  const pair = new Set([entry.account, entry.contra])
  return Object.values(vatRules).some((r) => r.taxPending && r.taxOut && pair.has(view.std(r.taxPending[view.chart])) && pair.has(view.std(r.taxOut[view.chart])))
}
