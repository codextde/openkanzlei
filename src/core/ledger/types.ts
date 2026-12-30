import type { Cents } from '../money.ts'
import type { VatCode } from '../vat/codes.ts'

export type ChartName = 'skr03' | 'skr04'

export type AccountKind = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense' | 'tax_in' | 'tax_out' | 'carry' | 'stat' | 'customer' | 'supplier'

export interface Account {
  nr: string
  name: string
  kind: AccountKind
  /** Automatic tax of the account. */
  auto?: VatCode
  /** Position in the HGB statements, and the one used when the balance sits on the other side. */
  hgb?: string
  hgbAlt?: string
  /** Different position for some legal forms: { persges: 'passiva.A.KA.1' }. */
  hgbLegal?: Record<string, string>
  /** Remaining term of a liability or receivable: '1', '1-5', '5+'. */
  rlz?: string
  bwa?: string
  eur?: string
  /** UStVA field for direct postings to tax accounts. */
  ustva?: string
  /** Field that only informs, beside the one of the tax: "50" for claims nobody pays. */
  ustvaInfo?: string
  openItem?: boolean
  bank?: boolean
  cash?: boolean
  asset?: boolean
  afa?: string
  /** Share that is not deductible for tax, 0.3 for entertainment. */
  nonDeductible?: number
  gewst?: string
  /** Set on accounts the client added or renamed. */
  own?: boolean
  /** Four-digit account of SKR03 or SKR04 it behaves like; tables made for those charts are read with this number. */
  like?: string
  /** Standard accounts whose work it does in a chart that is made on neither of them, such as the one of a municipality. */
  does?: string[]
  /** Not in the chart of the firm, but the program needs it. */
  filled?: boolean
  partnerId?: number
}

/** Four-digit number of SKR03 or SKR04 an account stands for, whatever its own number is. */
export const standardNr = (a: Pick<Account, 'nr' | 'like'>): string => a.like ?? a.nr.slice(0, 4)

/** all: every book. hgb, tax, calc: only in that book. */
export type Book = 'all' | 'hgb' | 'tax' | 'calc'

/** open: opening balance. run: the year. close: year-end entries. */
export type Phase = 'open' | 'run' | 'close'

export interface EntryInput {
  date: string
  /** Gross amount, always positive; the side says where it goes. */
  amount: Cents
  /** Side of `account`; the contra account gets the other side. */
  side: 'S' | 'H'
  account: string
  contra: string
  /** Booking key (BU), e.g. "9"; "40" switches the automatic tax off. */
  taxKey?: string | null
  doc1?: string | null
  doc2?: string | null
  text?: string | null
  /** Cash discount on top of the paid amount. */
  discount?: Cents | null
  cost1?: string | null
  cost2?: string | null
  quantity?: number | null
  dueDate?: string | null
  serviceDate?: string | null
  /** VAT number of the EU partner for the Zusammenfassende Meldung. */
  vatId?: string | null
  /** Country and rate for One-Stop-Shop sales. */
  country?: string | null
  vatRate?: number | null
  currency?: string | null
  fxAmount?: Cents | null
  fxRate?: number | null
  documentId?: number | null
  /** Only for moving tax from "nicht fällig" to due (Ist-Versteuerung): the net amount behind the tax. */
  vatBase?: Cents | null
  book?: Book
  phase?: Phase
  /** Generalumkehr: same sides, negative amounts. */
  reversal?: boolean
  /** Free reference of the module that made the entry, e.g. "asset:12:2026-12". */
  origin?: string | null
}

export interface Posting {
  account: string
  debit: Cents
  credit: Cents
  vatCode: VatCode | null
  /** Net amount that counts for the VAT return in this period, positive = normal direction. When tax becomes due on payment it sits on the tax line (vatRole "out"). */
  vatBase: Cents
  vatRole: 'base' | 'out' | 'in' | 'pending' | null
  cost1: string | null
  cost2: string | null
  quantity: number | null
}

export type VatMethod = 'soll' | 'ist' | 'none'

export class LedgerError extends Error {
  constructor(
    message: string,
    readonly field?: keyof EntryInput,
  ) {
    super(message)
  }
}
