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
export const withConversion = (l: PayLine) => regular(l) || isConversion(l)
export function amounts(i: SheetInput, month: string, other: Fiction): { gross: Cents; net: Cents } {
  const slip = i.person.slip(month, 0, other)
  const winter = sumLines(i.person.known.get(month)?.slip.lines ?? [], (l) => l.nr === '5220')
  return { gross: slip.sv.regular, net: certifiedNet(i.person.record(month), slip) - winter }
}
