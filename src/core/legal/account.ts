import type { IsoDate } from '../dates.ts'
import { type Cents, sum } from '../money.ts'
import type { MoneyEntry } from './money.ts'

export interface AccountInvoice {
  id: number
  number: string | null
  date: IsoDate
  kind: 'invoice' | 'advance' | 'credit'
  gross: Cents
  /** Advances taken off. */
  deducted: Cents
  status: 'draft' | 'issued'
  /** An invoice has taken this advance off. */
  advanceUsed?: boolean
}
export interface Outlay {
  id: number
  date: IsoDate
  /** out: paid by the firm for the client, in: paid back. */
  direction: 'in' | 'out'
  amount: Cents
  party: string
  text: string
}
export interface AccountInput {
  invoices: AccountInvoice[]
  payments: { invoiceId: number; date: IsoDate; amount: Cents; note?: string | null }[]
  outlays: Outlay[]
  /** Own costs with VAT; net. */
  expenses: { id: number; date: IsoDate; text: string; amount: Cents; invoiceId: number | null }[]
  money: (MoneyEntry & { party: string; purpose: string })[]
}
export interface AccountLine {
  key: string
  date: IsoDate
  text: string
  /** Owed for fees, payments negative. */
  fees: Cents
  outlays: Cents
  /** Client money in the hands of the firm. */
  money: Cents
}
export interface MatterAccount {
  lines: AccountLine[]
  fees: Cents
  outlays: Cents
  unbilled: Cents
  /** Paid advances no invoice has used yet. */
  advance: Cents
  money: Cents
  due: Cents
}
const names = { invoice: 'Rechnung', advance: 'Vorschussrechnung', credit: 'Rechnungskorrektur' } as const

/** Everything between the firm and the client in one matter: fees, court costs advanced, client money. */
export function matterAccount(i: AccountInput): MatterAccount {
  const issued = i.invoices.filter((x) => x.status === 'issued')
  const byId = new Map(issued.map((x) => [x.id, x]))
  const line = (key: string, date: IsoDate, text: string, change: Partial<Pick<AccountLine, 'fees' | 'outlays' | 'money'>>): AccountLine => ({ key, date, text, fees: 0, outlays: 0, money: 0, ...change })
  const lines = [
    ...issued.map((x) => line(`i${x.id}`, x.date, `${names[x.kind]} ${x.number ?? ''}`, { fees: x.gross - x.deducted })),
    ...i.payments.flatMap((p, n) => (byId.has(p.invoiceId) ? [line(`p${n}`, p.date, `Zahlung auf ${byId.get(p.invoiceId)!.number ?? ''}${p.note ? `, ${p.note}` : ''}`, { fees: -p.amount })] : [])),
    ...i.outlays.map((o) => line(`o${o.id}`, o.date, `${o.text}, ${o.party}`, { outlays: o.direction === 'out' ? o.amount : -o.amount })),
    ...i.money.map((m) => line(`m${m.id}`, m.date, `Fremdgeld ${m.direction === 'in' ? 'von' : 'an'} ${m.party}: ${m.purpose}`, { money: m.direction === 'in' ? m.amount : -m.amount })),
  ]
    .map((l, n) => ({ l, n }))
    .sort((a, b) => a.l.date.localeCompare(b.l.date) || a.n - b.n)
    .map(({ l }) => l)
  const total = (k: 'fees' | 'outlays' | 'money') => sum(lines.map((l) => l[k]))
  const unused = new Set(issued.filter((x) => x.kind === 'advance' && !x.advanceUsed).map((x) => x.id))
  const advance = sum(i.payments.filter((p) => unused.has(p.invoiceId)).map((p) => p.amount))
  const unbilled = sum(i.expenses.filter((x) => x.invoiceId === null).map((x) => x.amount))
  const fees = total('fees')
  const outlays = total('outlays')
  return { lines, fees, outlays, unbilled, advance, money: total('money'), due: fees + outlays + unbilled - advance }
}
