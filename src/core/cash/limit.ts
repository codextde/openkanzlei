import data from '../../data/kasse.json' with { type: 'json' }
import { formatDate, type IsoDate } from '../dates.ts'
import type { Account } from '../ledger/types.ts'
import { type Cents, formatEuro, sum } from '../money.ts'
import type { TillReceipt } from './export.ts'
import type { CaseType } from './report.ts'

/** Nobody who trades or serves may pay or take more than this in cash; it counts for payments from this day (Art. 80, 90 of Regulation (EU) 2024/1624, § 52 Abs. 6 Satz 14 EStG). */
export const cashLimit = { from: data.limit.from as IsoDate, amount: data.limit.euro * 100 }

export type Way = 'in' | 'out'
type Purpose = Pick<Account, 'kind' | 'hgb' | 'name' | 'nonDeductible'>
const starts = (a: Purpose, ...places: string[]) => places.some((p) => a.hgb === p || a.hgb?.startsWith(`${p}.`))

/**
 * Whether money on this account pays for goods or services. ask: takings, which may come from one customer or from many. back: such a payment is returned.
 * Wages, taxes, interest, donations, loans, private money and the way to the bank do not.
 */
export function paysForGoods(a: Purpose, way: Way): 'yes' | 'ask' | 'back' | 'no' {
  const side = sideOf(a)
  return !side ? 'no' : side !== way ? 'back' : a.kind === 'revenue' ? 'ask' : 'yes'
}
/** Way of the money for a payment on this account. */
function sideOf(a: Purpose): Way | null {
  if (a.kind === 'customer' || starts(a, 'aktiva.B.II.1', 'aktiva.B.I.5', 'passiva.C.3')) return 'in'
  if (a.kind === 'supplier' || starts(a, 'passiva.C.4')) return 'out'
  if (a.kind === 'revenue') return starts(a, 'guv.1', 'guv.4') ? 'in' : null
  if (a.kind === 'expense') return a.nonDeductible !== 1 && !/^Zuwendungen, Spenden/.test(a.name) && starts(a, 'guv.5a', 'guv.5b', 'guv.7a', 'guv.8') ? 'out' : null
  return a.kind === 'asset' && starts(a, 'aktiva.A.I', 'aktiva.A.II', 'aktiva.B.I') ? 'out' : null
}
/** Money paid ahead: what it buys only shows once the invoice clears it. */
export const isAdvance = (a: Purpose): boolean => a.kind === 'asset' && starts(a, 'aktiva.A.I.4', 'aktiva.A.II.4', 'aktiva.B.I.4')

/** What a day or a month brought in from many customers. */
export const isTakings = (text: string): boolean => /einnahme|losung|umsatz|umsätze|kassen(bericht|abschluss|sturz)|tages(kasse|abschluss|bericht)|barverk(auf|äufe)|\bz[\s-]?(bericht|bon|abschlag|\d)/i.test(text)

/** Lines of a till receipt that only move money of the business. */
export const moneyMoves: CaseType[] = ['Geldtransit', 'Privateinlage', 'Privatentnahme', 'Lohnzahlung', 'Einzahlung', 'Auszahlung', 'DifferenzSollIst', 'Anfangsbestand']
/** Cash of a till receipt above the limit; 0 when it is none. */
export function receiptOver(date: IsoDate, r: Pick<TillReceipt, 'type' | 'void' | 'payments' | 'lines'>): Cents {
  const cash = date < cashLimit.from || r.type !== 'Beleg' || r.void ? 0 : sum(r.payments.filter((p) => p.type === 'Bar').map((p) => p.amount))
  return cash > cashLimit.amount && !r.lines.some((l) => (moneyMoves as string[]).includes(l.type)) ? cash : 0
}

export interface CashPayment {
  /** in: from a customer, out: for something bought. What is given back stands on the same side. */
  way: Way
  date: IsoDate
  /** Positive; an entry that takes a wrong one back is negative. */
  amount: Cents
  /** Money returned: it does not undo the payment, but nothing is left to refuse of it. */
  back?: boolean
  /** Payments that share one of these belong to the same business. */
  links: string[]
}
export interface OverLimit<T> {
  way: Way
  total: Cents
  returned: Cents
  payments: T[]
}

/** Payments above the limit, alone or together with those they are linked to, unless all of it was given back. */
export function overLimit<T extends CashPayment>(payments: T[]): OverLimit<T>[] {
  const groups = new Set<T[]>()
  const byLink = new Map<string, T[]>()
  for (const p of payments) {
    if (p.date < cashLimit.from) continue
    const own = [p]
    for (const group of new Set(p.links.map((l) => byLink.get(`${p.way}:${l}`)))) if (group) (own.unshift(...group), groups.delete(group))
    groups.add(own)
    for (const member of own) for (const l of member.links) byLink.set(`${member.way}:${l}`, own)
  }
  const of = (list: T[], back: boolean) => sum(list.filter((p) => Boolean(p.back) === back).map((p) => p.amount))
  return [...groups].map((list) => ({ way: list[0]!.way, total: of(list, false), returned: of(list, true), payments: list.sort((a, b) => a.date.localeCompare(b.date)) }))
    .filter((g) => g.total > cashLimit.amount && g.returned < g.total).sort((a, b) => a.payments[0]!.date.localeCompare(b.payments[0]!.date))
}

export const limitLaw = 'Art. 80 der Verordnung (EU) 2024/1624'
const rule = `Seit dem ${formatDate(cashLimit.from)} dürfen Betriebe höchstens ${formatEuro(cashLimit.amount).replace(',00', '')} in bar`
/** Names the rule and what follows, for the person who enters the payment. */
export function limitText(way: Way, before: Pick<CashPayment, 'date' | 'amount'>[], total: Cents, sure: boolean): string {
  const with_ = before.length ? `Mit ${before.length === 1 ? `der Zahlung vom ${formatDate(before[0]!.date)}` : `${before.length} früheren Zahlungen`} sind es ${formatEuro(total)}. ` : ''
  return way === 'out'
    ? `${with_}${rule} zahlen, auch in Teilbeträgen (${limitLaw}). Der Aufwand ist sonst nicht abziehbar (§ 4 Abs. 5 Satz 1 Nr. 14 EStG). Bitte überweisen Sie, wenn das noch geht.${sure ? '' : ' Löhne, Steuern, Privates und Geld für die Bank sind nicht gemeint.'}`
    : `${with_}${rule} annehmen, auch in Teilbeträgen (${limitLaw}). Bitten Sie den Kunden, zu überweisen.${sure ? '' : ' Die Tageseinnahme von vielen Kunden ist nicht gemeint.'}`
}
