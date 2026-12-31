import { endOfMonth } from '../dates.ts'
import { type Cents, percentOf, round } from '../money.ts'
import { yearParams } from './params.ts'
import { type PayLine, sumLines } from './slip.ts'
import { type AgreementKey, versionAt } from './tariff.ts'
import { type FundRates, levyTax, payLimits, shippedTariffs, yearlyPercent } from './tariffData.ts'

/** Zusatzversorgung of the public service: levies and contributions, their tax and social security. */

/** Not pensionable (Anlage 3 ATV): surcharges for Sunday and night work, performance pay above the agreement, one-time pay above it, savings, sick pay subsidies. */
const notPensionable = /^(12[0-4]\d|1300|14[01]0|2\d{3}|4\d{3}|5000|5110|60[13]0)$/
const isPensionable = (l: PayLine): boolean => l.kind === 'earning' && l.tax !== 'frei' && !notPensionable.test(l.nr)
/** Zusatzversorgungspflichtiges Entgelt of a month: at most 2.5 times the pension ceiling, twice that with the Jahressonderzahlung. */
export function pensionable(lines: PayLine[], month: string): Cents {
  const yearly = lines.find((l) => l.nr === '1450')
  const cap = round((2.5 * yearParams(Number(month.slice(0, 4))).grenzen.rvAlvJahr) / 12) * (yearly ? 2 : 1)
  return Math.max(0, Math.min(cap, sumLines(lines, isPensionable) + lines.reduce((n, l) => n + (l.funded ?? 0), 0) - (yearly?.unfunded ?? 0)))
}

/** `voluntary`: Bund and states pay into the voluntary insurance; `levy`: people whose additional levy goes back before 2002. */
export type LimitKind = 'voluntary' | 'levy'
export const limitRule = (kind: LimitKind) => payLimits[kind]
/** Pay from which more is due (§ 82 VBLS); in the month of the Jahressonderzahlung the limit rises by it. */
export function payLimit(kind: LimitKind, month: string, yearly: boolean): Cents | null {
  const r = payLimits[kind]
  const t = shippedTariffs.find((x) => x.id === r.table)!
  const amount = versionAt(t, endOfMonth(`${month}-01`))?.amounts[r.group]?.[r.step - 1]
  const bonus = yearly ? (yearlyPercent(t.agreement as AgreementKey, r.group, Number(month.slice(0, 4)), false) ?? 0) : 0
  return amount == null ? null : round(amount * r.factor * (1 + bonus / 100))
}

export interface Levy {
  levy: Cents
  own: Cents
  /** Parts of the employer's levy: free (§ 3 Nr. 56 EStG), taxed at 20 percent (§ 40b EStG), taxed with the wage. */
  free: Cents
  flat: Cents
  taxed: Cents
  /** What counts for social security in all, and of the free and the flat part alone. */
  social: Cents
  socialUntaxed: Cents
}

export interface LevyPart {
  base: Cents
  rates: Pick<FundRates, 'levy' | 'levyOwn' | 'flatMonth'>
  /** Additional levy, taxed together with the usual one. */
  extra?: Cents
}
/** `freeRoom`: what is left of § 3 Nr. 56 EStG. `first`: first job; for a second one everything is taxed. Several funds of one month share the limits, the earlier one takes them first. */
export function splitLevies(parts: LevyPart[], { freeRoom, first }: { freeRoom: Cents; first: boolean }): Levy[] {
  let free = first ? Math.max(0, freeRoom) : 0
  let flat = first ? Math.max(0, ...parts.map((p) => p.rates.flatMonth)) : 0
  let small: number = levyTax.svLimit
  let deduction: number = levyTax.svDeduction
  return parts.map(({ base, rates, extra = 0 }) => {
    const levy = percentOf(base, rates.levy) + extra
    const now = { free: Math.min(levy, free), flat: 0, small: 0 }
    now.flat = Math.min(levy - now.free, flat, rates.flatMonth)
    const untaxed = now.free + now.flat
    // § 1 Abs. 1 Satz 3 and 4 SvEV: from the first 100 € of a month 2.5 percent of the pay behind them less 13.30 €, everything above in full.
    now.small = Math.min(untaxed, small)
    const behind = rates.levy ? round((now.small * 100) / rates.levy) : 0
    const counted = Math.min(now.small, percentOf(behind, levyTax.svShare))
    const socialUntaxed = untaxed - now.small + Math.max(0, counted - deduction)
    free -= now.free
    flat -= now.flat
    small -= now.small
    deduction = Math.max(0, deduction - counted)
    return { levy, own: percentOf(base, rates.levyOwn), free: now.free, flat: now.flat, taxed: levy - untaxed, socialUntaxed, social: socialUntaxed + levy - untaxed }
  })
}
