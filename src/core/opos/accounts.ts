import { keyForCode } from '../ledger/taxkeys.ts'
import type { ChartName } from '../ledger/types.ts'
import type { VatCode } from '../vat/codes.ts'

/** What happens to a difference when items are cleared: cash discount, given up (a loss, or a gain when we keep or no longer owe it), interest and fees, money for a claim given up before. */
export type Purpose = 'discount' | 'giveUp' | 'interest' | 'recovered'

interface Row {
  skr03: string
  skr04: string
  /** Accounts with automatic tax; the plain one takes a booking key instead. */
  auto?: Partial<Record<VatCode, [skr03: string, skr04: string]>>
}
type Side = 'customer' | 'supplier'

/** short: less money moved than was owed. */
const table: Record<Side, Record<'short' | 'over', Partial<Record<Purpose, Row>>>> = {
  customer: {
    short: {
      discount: { skr03: '8730', skr04: '4730', auto: { UST19: ['8736', '4736'], UST7: ['8731', '4731'], UST16: ['8735', '4735'], UST5: ['8732', '4732'] } },
      giveUp: { skr03: '2400', skr04: '6930', auto: { UST19: ['2406', '6936'], UST7: ['2401', '6931'], EUL: ['2402', '6932'] } },
    },
    over: {
      giveUp: { skr03: '8605', skr04: '4835', auto: { UST19: ['8640', '4836'], UST7: ['8630', '4835'] } },
      interest: { skr03: '2650', skr04: '7110' },
      recovered: { skr03: '2732', skr04: '4925' },
    },
  },
  supplier: {
    short: {
      discount: { skr03: '3730', skr04: '5730', auto: { VST19: ['3736', '5736'], VST7: ['3731', '5731'] } },
      giveUp: { skr03: '2709', skr04: '4839' },
    },
    over: {
      giveUp: { skr03: '2309', skr04: '6300' },
      interest: { skr03: '2110', skr04: '7310' },
    },
  },
}

/** Accounts a lost claim of a customer is booked to. */
export const lossAccounts = (chart: ChartName): string[] => {
  const row = table.customer.short.giveUp!
  return [row[chart], ...Object.values(row.auto!).map((pair) => pair[chart === 'skr03' ? 0 : 1])]
}

export interface DifferenceAccount {
  account: string
  taxKey: string | null
}

/** Account and key for a difference; null when the case does not exist, e.g. a discount on an overpayment. */
export function differenceAccount(chart: ChartName, side: Side, short: boolean, purpose: Purpose, code: VatCode | null): DifferenceAccount | null {
  const row = table[side][short ? 'short' : 'over'][purpose]
  if (!row) return null
  const special = code && row.auto?.[code]?.[chart === 'skr03' ? 0 : 1]
  if (special && special !== row[chart]) return { account: special, taxKey: null }
  // No input tax on money given away without an invoice, no VAT on interest and damages.
  const taxed = code !== null && purpose !== 'interest' && !(side === 'supplier' && !short)
  return { account: row[chart], taxKey: taxed ? keyForCode(code) : null }
}

/** Where interest and the flat fee of § 288 Abs. 5 BGB are booked; damages, so without VAT (Abschnitt 1.3 Abs. 6 UStAE). */
export const defaultAccounts: Record<ChartName, { interest: string; flatFee: string }> = { skr03: { interest: '2650', flatFee: '8605' }, skr04: { interest: '7110', flatFee: '4835' } }

/** Value adjustments on receivables (§ 253 Abs. 4 HGB). */
export const allowanceAccounts: Record<ChartName, Record<'single' | 'general', { balance: string; add: string; release: string }>> = {
  skr03: { single: { balance: '0998', add: '2451', release: '2731' }, general: { balance: '0996', add: '2450', release: '2730' } },
  skr04: { single: { balance: '1246', add: '6923', release: '4923' }, general: { balance: '1248', add: '6920', release: '4920' } },
}
/** Where the opening balances of customers and suppliers are booked against. */
export const carryAccount = (side: Side): string => (side === 'customer' ? '9008' : '9009')
