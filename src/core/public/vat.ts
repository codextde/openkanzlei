import vat from '../../data/public/vat.json' with { type: 'json' }
import { keyForCode } from '../ledger/taxkeys.ts'
import type { AccountKind, ChartName } from '../ledger/types.ts'
import { allocate, type Cents, percentOf, splitGross } from '../money.ts'
import { type VatCode, vatRules } from '../vat/codes.ts'

export type VatMethod = 'soll' | 'ist'
type LedgerPlace = 'input' | 'output' | 'office' | 'pending' | 'adjust' | 'cost' | 'capital'
type FinancePlace = 'received' | 'refunded' | 'paid' | 'remitted'
/** Accounts of a municipality for its VAT. The finance accounts can be changed by the town, the others come from the chart of the state. */
export type VatAccounts = Record<LedgerPlace | FinancePlace, string>
export const vatAccounts = vat as Record<string, VatAccounts>
export const financeNames: Record<FinancePlace, string> = { received: 'Umsatzsteuer aus Einnahmen', paid: 'Vorsteuer aus Rechnungen', refunded: 'Erstattung vom Finanzamt', remitted: 'Zahlung an das Finanzamt' }

/** Where the chart of a state names no account, the town gets one of its own. */
export const ownVatAccounts: { place: LedgerPlace; name: string; kind: AccountKind }[] = [
  { place: 'input', name: 'Vorsteuer', kind: 'tax_in' }, { place: 'output', name: 'Umsatzsteuer', kind: 'liability' }, { place: 'office', name: 'Umsatzsteuer, Abrechnung mit dem Finanzamt', kind: 'liability' },
  { place: 'pending', name: 'Umsatzsteuer, noch nicht fällig', kind: 'liability' }, { place: 'adjust', name: 'Berichtigung des Vorsteuerabzugs (§ 15a UStG)', kind: 'tax_in' },
]

const unique = (list: (string | undefined)[]) => [...new Set(list.filter((x): x is string => Boolean(x)))]
/** Standard accounts whose work the accounts of the town do, so that journal and VAT return find them. */
export function duties(chart: ChartName): Partial<Record<LedgerPlace, string[]>> {
  const rules = Object.values(vatRules)
  const skr03 = chart === 'skr03'
  return {
    output: [...unique(rules.map((r) => r.taxOut?.[chart])), skr03 ? '1789' : '3840'], input: unique(rules.map((r) => r.taxIn?.[chart])), pending: unique(rules.map((r) => r.taxPending?.[chart])),
    office: skr03 ? ['1780', '1781', '1797'] : ['3820', '3830', '3860'], adjust: skr03 ? ['1556', '1557', '1558', '1559'] : ['1396', '1397', '1398', '1399'], cost: skr03 ? ['2700', '4900'] : ['4830', '6300'],
  }
}

export const salesVat = { UST19: '19 %', UST7: '7 %', SF: 'Steuerfrei (§ 4 UStG)' } as const
export const purchaseVat = {
  VST19: '19 % in der Rechnung', VST7: '7 % in der Rechnung', RC13B19: '§ 13b, wir schulden 19 %', RC13BEU19: '§ 13b, Leistung aus der EU, 19 %', IGE19: 'Ware aus der EU, 19 %', IGE7: 'Ware aus der EU, 7 %',
} as const
export type SalesVat = keyof typeof salesVat
export type PurchaseVat = keyof typeof purchaseVat
export type TownVat = SalesVat | PurchaseVat
export const isSales = (code: string): code is SalesVat => code in salesVat
/** The town owes the tax itself; it is not part of the invoice. */
export const isReverse = (code: TownVat): boolean => vatRules[code].direction === 'both'
const noDeduct = { RC13B19: 'RC13B19NV', RC13BEU19: 'RC13BEU19NV', IGE19: 'IGE19NV', IGE7: 'IGE7NV' } as const satisfies Partial<Record<PurchaseVat, VatCode>>

export interface VatPart {
  taxKey: string | null
  amount: Cents
}
export interface Taxed {
  parts: VatPart[]
  /** Tax inside the amount that is no income and no cost: VAT owed, or input tax we get back. */
  tax: Cents
  /** What the budget bears. */
  cost: Cents
  /** All input tax of the invoice, deductible or not. */
  whole: Cents
  deducted: Cents
}
const signed = (n: Cents, run: (n: Cents) => Cents): Cents => (n < 0 ? -run(-n) || 0 : run(n))
/** Splits what somebody pays, or what we pay, into its parts for the ledger. `share`: per cent of the input tax that is deductible (§ 15 Abs. 1b, 2 and 4 UStG). */
export function taxed(code: TownVat, amount: Cents, share = 100): Taxed {
  const rule = vatRules[code]
  const key = keyForCode(code)
  if (isSales(code)) {
    const tax = rule.rate ? signed(amount, (n) => splitGross(n, rule.rate).tax) : 0
    return { parts: [{ taxKey: key, amount }], tax, cost: amount - tax, whole: 0, deducted: 0 }
  }
  const [mine, rest] = share >= 100 ? [amount, 0] : share <= 0 ? [0, amount] : (allocate(amount, [share, 100 - share]) as [Cents, Cents])
  if (isReverse(code)) {
    const [deducted, lost] = [percentOf(mine, rule.rate), percentOf(rest, rule.rate)]
    return { parts: [{ taxKey: key, amount: mine }, { taxKey: keyForCode(noDeduct[code as keyof typeof noDeduct]), amount: rest }].filter((p) => p.amount), tax: 0, cost: amount + lost, whole: deducted + lost, deducted }
  }
  const deducted = signed(mine, (n) => splitGross(n, rule.rate).tax)
  return { parts: [{ taxKey: key, amount: mine }, { taxKey: null, amount: rest }].filter((p) => p.amount), tax: deducted, cost: amount - deducted, whole: signed(amount, (n) => splitGross(n, rule.rate).tax), deducted }
}
/** Part of a payment that is tax, so that all payments together carry all of it. */
export const taxInPayment = (item: { amount: Cents; tax: Cents }, before: Cents, now: Cents): Cents => {
  const upTo = (paid: Cents) => (item.amount ? Math.round((item.tax * paid) / item.amount) : 0)
  return upTo(before + now) - upTo(before)
}

/** How a share was found. Turnover only counts where nothing more precise is possible (§ 15 Abs. 4 Satz 3 UStG). */
export const keyBases = {
  full: 'Ganz unternehmerisch', none: 'Ganz hoheitlich oder steuerfrei', area: 'Nutzfläche', time: 'Nutzungszeiten', people: 'Personal oder Kopfzahl', other: 'Andere wirtschaftliche Zuordnung', turnover: 'Umsatz (nur wenn nichts Genaueres geht)',
} as const
export type KeyBasis = keyof typeof keyBases
/** Goods used for the business to less than this share do not belong to it at all (§ 15 Abs. 1 Satz 2 UStG). */
export const leastUse = 10
/** Share from what was counted: square metres, hours or people used for taxed turnover, and all of them. */
export const shareOf = (used: number, all: number): number | null => (all > 0 && used >= 0 && used <= all ? Math.round((used / all) * 10_000) / 100 : null)
