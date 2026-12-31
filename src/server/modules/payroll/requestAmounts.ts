import { addMonths, type IsoDate } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { certifiedNet } from '../../../core/payroll/calculate.ts'
import { isConversion, type PayLine, sumLines } from '../../../core/payroll/slip.ts'
import type { Fiction } from './compute.ts'
import type { SheetInput } from './requestParts.ts'

/** Gross and net of a month as the certificates want them. */
export const decimals = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })
export const monthOf = (d: IsoDate) => d.slice(0, 7)
export const before = (month: string, n: number) => monthOf(addMonths(`${month}-01`, -n))
/** Hundredths, as hours stand in the records. */
export const hundredths = (n: number) => Math.round(n * 100)

/** Regular contributable pay: no one-time pay, no tax-free additions. */
const regular = (l: PayLine) => (l.kind === 'earning' || l.kind === 'benefit') && (l.sv === 'laufend' || l.sv === 'pauschal')
/** Without one-time pay, conversion and the Übergangsbereich (Verfahrensbeschreibung EEL 3.5.5 and 3.5.6). */
export const plain: Fiction = { lines: regular, ordinary: true }
/** What a month in a transfer company brought, and what it would have (3.17); `share`: the part of the month the certificate is about. */
export interface TransferPay { month: string; target: Pay; actual: Pay; benefit: Cents; topUp: Cents }
interface Pay { gross: Cents; net: Cents }
export function transferPay(i: SheetInput, month: string, share = 1): TransferPay | null {
  const slip = i.person.known.get(month)?.slip
  const paid = slip?.lines.find((l) => l.nr === '6006')
  if (!slip || !paid?.amount) return null
  // Without overtime (§ 106 Abs. 1 Satz 2 SGB III).
  const usual: Fiction = { ...plain, full: true, lines: (l) => regular(l) && !/^11[012]0$/.test(l.nr) }
  const without = amounts(i, month, usual)
  const extra = slip.days.paidWorkdays === slip.days.workdays ? (paid.shortTime?.target ?? 0) - without.gross : 0
  const part = (n: Cents) => Math.round(n * share)
  const cut = (p: Pay): Pay => ({ gross: part(p.gross), net: part(p.net) })
  return { month, target: cut(extra > 0 ? amounts(i, month, { ...usual, extra }) : without), actual: cut(amounts(i, month, plain)), benefit: part(paid.amount), topUp: part(sumLines(slip.lines, (l) => l.nr === '6010')) }
}
export const withConversion = (l: PayLine) => regular(l) || isConversion(l)
export function amounts(i: SheetInput, month: string, other: Fiction): { gross: Cents; net: Cents } {
  const slip = i.person.slip(month, 0, other)
  const winter = sumLines(i.person.known.get(month)?.slip.lines ?? [], (l) => l.nr === '5220')
  return { gross: slip.sv.regular, net: certifiedNet(i.person.record(month), slip) - winter }
}
