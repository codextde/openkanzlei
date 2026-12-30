import { type Cents, formatEuro } from '../money.ts'
import type { CalcInput } from './calculate.ts'
import type { NetPay } from './kinds.ts'
import { line, type PayLine, sumLines } from './slip.ts'
import { baseWageType, standardWageType } from './wagetypes.ts'

/** Taxes and contributions the employee owes on the pay of a month. */
export interface Deductions {
  tax: Cents
  social: Cents
}
type Work = (i: CalcInput) => Deductions

/** Net pay with a one-time payment, and what the employer adds to it. */
export const NET_ONCE = '2095'
const oneTime = (l: PayLine) => l.tax === 'sonstig' || l.sv === 'einmal'
const isPay = (l: PayLine) => l.kind === 'earning' || l.kind === 'benefit'
const WINDOW = 64

/**
 * The smallest amount that covers the deductions it causes itself (R 39b.9 Abs. 1 LStR). One cent more pay raises the net pay by at most
 * one cent, so the first amount that covers them does so to the cent.
 */
export function coverDeductions(owed: (extra: Cents) => Cents): Cents {
  if (owed(0) <= 0) return 0
  let [low, high] = [0, Math.max(100, owed(0))]
  while (owed(high) > high) [low, high] = [high, high * 2]
  while (high - low > WINDOW) {
    const middle = Math.floor((low + high) / 2)
    if (owed(middle) > middle) low = middle
    else high = middle
  }
  // The tax goes up in steps, so an amount just below may do as well.
  for (let g = Math.max(1, low - WINDOW); g < high; g++) if (owed(g) === g) return g
  return high
}

/** Net pay agreement (§ 14 Abs. 2 SGB IV, R 39b.9 LStR): what the employer bears is pay as well. */
export function netMonth(i: CalcInput, work: Work): CalcInput | null {
  const e = i.employee
  const agreed = e.netPay
  const paid = i.lines.filter((l) => l.nr === NET_ONCE)
  if ((!agreed && !paid.length) || e.partialRetirement || e.kind === 'companyPension') return null
  const plain = { ...i, claims: [], loans: [], settle: null }
  const parts: Record<NetPay, (d: Deductions) => Cents> = { all: (d) => d.tax + d.social, tax: (d) => d.tax, social: (d) => d.social }
  const base = standardWageType(baseWageType(e))
  const extra = (g: Cents, how: string[] = []) => line({ ...standardWageType('1096'), tax: base.tax, sv: base.sv }, g, how)
  const once = (g: Cents, how: string[] = []) => line({ ...standardWageType('2096'), sv: base.sv === 'frei' ? 'frei' : 'einmal' }, g, how)

  let lines = i.lines
  let usual = { usualTaxable: i.usualTaxable, usualPay: i.usualPay }
  const regular = i.lines.filter((l) => !oneTime(l))
  if (agreed) {
    const more = (g: Cents) => ({ usualTaxable: i.usualTaxable + g, usualPay: i.usualPay + g })
    const usualMonth = i.days.whole && i.days.unpaidDays === 0 && sumLines(regular, (l) => isPay(l) && l.tax === 'laufend') === i.usualTaxable
    const owed = (list: PayLine[], days: CalcInput['days'], levels: (g: Cents) => typeof usual) => (g: Cents) => parts[agreed](work({ ...plain, days, ...levels(g), lateTaxable: 0, lines: [...list, extra(g)] }))
    if (!usualMonth && i.usualTaxable) usual = more(coverDeductions(owed([line(base, i.usualTaxable)], { ...i.days, taxDays: null, svDays: 30 }, more)))
    const g = regular.some(isPay) ? coverDeductions(owed(regular, i.days, usualMonth ? more : () => usual)) : 0
    if (usualMonth) usual = more(g)
    const what = { all: 'Steuern und Beiträge des Mitarbeiters', tax: 'Steuern des Mitarbeiters', social: 'Beiträge des Mitarbeiters zur Sozialversicherung' }[agreed]
    if (g) lines = [...lines, extra(g, [`Nettolohnvereinbarung: Der Arbeitgeber trägt die ${what} auf ${formatEuro(sumLines(regular, isPay))}`, 'Was er trägt, ist selbst Lohn: Es wird hochgerechnet, bis alle Abzüge gedeckt sind (§ 14 Abs. 2 SGB IV, R 39b.9 LStR)'])]
  }
  if (paid.length) {
    const all = parts.all
    const without = all(work({ ...plain, ...usual, lines: lines.filter((l) => l.nr !== NET_ONCE) }))
    const g = coverDeductions((x) => all(work({ ...plain, ...usual, lines: [...lines, once(x)] })) - without)
    if (g) lines = [...lines, once(g, [`Der Arbeitgeber trägt Steuern und Beiträge auf ${formatEuro(sumLines(paid, () => true))} netto (R 39b.9 Abs. 2 LStR, § 14 Abs. 2 SGB IV)`])]
  }
  const warnings = agreed && agreed !== 'social' && i.settle ? [...i.warnings, 'Nettolohn und Jahresausgleich: Was zurückfließt, bekommt der Mitarbeiter. Steht es nach der Vereinbarung dem Arbeitgeber zu, bitte mit Lohnart 8101 einbehalten.'] : i.warnings
  return { ...i, ...usual, lines, warnings }
}
