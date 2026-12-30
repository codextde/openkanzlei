import { type Cents } from '../money.ts'
import { pap, PAP_JAHRE, type PapInput, type PapYear } from '../payroll/pap2027.ts'
import { tariffFree, tariffTax } from './est.ts'

export type ClassPair = 'three-five' | 'five-three' | 'four-four' | 'factor'
export interface Earner {
  /** Wages of the year, pensions of a former employer in them. */
  gross: Cents
  pension?: { amount: Cents; year: number; month: Cents; extra: Cents }
  /** Pays into the statutory pension scheme. */
  insured: boolean
  /** Private health insurance with premium and subsidy per month, or null with the supplement of the statutory one in percent. */
  private: { premium: Cents; subsidy: Cents } | null
  supplement: number
  childless: boolean
  saxony: boolean
}
export interface ClassResult {
  pairs: Record<ClassPair, { a: Cents; b: Cents; total: Cents }>
  /** § 39f Abs. 1 EStG, three decimals; null when it is not below one. */
  factor: number | null
  /** Expected income tax of both by the splitting tariff. */
  splitting: Cents
}
export const isPapYear = (year: number): year is PapYear => year in PAP_JAHRE

const raised: Cents = 100_000_00
const inputOf = (year: PapYear, e: Earner, taxClass: PapInput['STKL'], extra: Partial<PapInput> = {}): PapInput => ({
  LZZ: 1, STKL: taxClass, RE4: e.gross, KRV: e.insured ? 0 : 1, KVZ: e.private ? 0 : e.supplement, PVZ: !e.private && e.childless ? 1 : 0, PVS: e.saxony ? 1 : 0,
  ...(e.private ? { PKV: (PAP_JAHRE[year].anzuwenden === 2025 && e.private.subsidy ? 2 : 1) as 1 | 2, PKPV: e.private.premium, ...(PAP_JAHRE[year].anzuwenden === 2025 ? {} : { PKPVAGZ: e.private.subsidy }) } : { PKV: 0 as const }),
  ...(e.pension ? { VBEZ: e.pension.amount, VBEZM: e.pension.month || Math.round(e.pension.amount / 12), VBEZS: e.pension.extra, VJAHR: e.pension.year } : {}),
  ...extra,
})

/** Yearly wage tax of a couple for every combination of classes, by the official program of the wage tax (§ 38b, § 39f EStG). */
export function compareClasses(year: PapYear, a: Earner, b: Earner): ClassResult {
  const both = [a, b] as const
  const tax = (e: Earner, taxClass: PapInput['STKL'], factor?: number) => pap(year, inputOf(year, e, taxClass, factor ? { AF: 1, F: factor } : {})).LSTLZZ
  const pair = (first: Cents, second: Cents) => ({ a: first, b: second, total: first + second })
  const tariff = PAP_JAHRE[year].anzuwenden
  // The program tells the taxable income only above the basic allowance, so every wage gets an addition that comes off again.
  const taxable = (e: Earner) => pap(year, inputOf(year, e, 4, { LZZHINZU: raised })).WVFRB + tariffFree(tariff) - raised
  const splitting = tariffTax(Math.max(0, taxable(a)) + Math.max(0, taxable(b)), tariff, { splitting: true })
  const four = both.map((e) => tax(e, 4)) as [Cents, Cents]
  const whole = four[0] + four[1]
  const thousandths = whole ? Math.floor((splitting * 1000) / whole) : 1000
  const factor = thousandths < 1000 ? thousandths / 1000 : null
  return {
    pairs: {
      'three-five': pair(tax(a, 3), tax(b, 5)), 'five-three': pair(tax(a, 5), tax(b, 3)), 'four-four': pair(...four),
      factor: factor ? pair(tax(a, 4, factor), tax(b, 4, factor)) : pair(...four),
    },
    factor, splitting,
  }
}
