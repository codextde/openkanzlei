import { type IsoDate, year as yearOf } from '../../dates.ts'
import { euCountries } from '../../einvoice/ids.ts'
import type { Cents } from '../../money.ts'
import { nextWorkday } from '../deadlines.ts'
import { mulDiv, type State } from '../est.ts'

/** Tax deducted from payments to persons abroad, §§ 50a, 50c EStG, §§ 3 to 5 SolzG. Law as of 2026-12-28 with the Jahressteuergesetz 2026 (BGBl. 2026 I Nr. 408). */

export type ForeignKind = 'performance' | 'exploitation' | 'rights' | 'board'
export const foreignKinds: Record<ForeignKind, { label: string; law: string }> = {
  performance: { label: 'Künstler, Sportler, Darbietungen', law: '§ 50a Abs. 1 Nr. 1 EStG' },
  exploitation: { label: 'Verwertung von Darbietungen', law: '§ 50a Abs. 1 Nr. 2 EStG' },
  rights: { label: 'Lizenzen und Rechte', law: '§ 50a Abs. 1 Nr. 3 EStG' },
  board: { label: 'Aufsichtsrat', law: '§ 50a Abs. 1 Nr. 4 EStG' },
}
export type ForeignForm = 'person' | 'company' | 'transparent'
export const foreignForms: Record<ForeignForm, string> = { person: 'Natürliche Person', company: 'Körperschaft', transparent: 'Personengesellschaft, Gruppe' }

/** States of the EU and the EEA (§ 50a Abs. 3 Satz 2 EStG). */
export const eeaCountries = [...euCountries, 'IS', 'LI', 'NO']

const since = (table: { from: IsoDate; amount: Cents }[], day: IsoDate): Cents => table.findLast((t) => t.from <= day)?.amount ?? 0
/** § 50a Abs. 2 Satz 3 EStG, per person and performance. */
export const showLimit = (paidOn: IsoDate): Cents => since([{ from: '0000', amount: 25_000 }, { from: '2027-01-01', amount: 50_000 }], paidOn)
/** § 50c Abs. 2 Satz 1 Nr. 2 EStG, per creditor and calendar year. Before 2024 it was 5,000 euro under other rules. */
export const licenceLimit = (paidOn: IsoDate): Cents => since([{ from: '2024-01-01', amount: 1_000_000 }, { from: '2027-01-01', amount: 10_000_000 }], paidOn)
/** Payments before are not covered. */
export const REGISTER_SINCE: IsoDate = '2024-01-01'

/** A payment above the limit is taxed in full, those before stay free (BZSt, Freistellungsoption). */
export const licenceFree = (paidOn: IsoDate, income: Cents, earlierThisYear: Cents): boolean => earlierThisYear + income <= licenceLimit(paidOn)

export interface ForeignPayment {
  kind: ForeignKind
  paidOn: IsoDate
  form: ForeignForm
  /** Agreed; paid out in full when the payer bears the tax. */
  amount: Cents
  /** Taxable costs taken over (§ 50a Abs. 2 Satz 2 EStG). */
  costs: Cents
  /** Proven expenses, 0 when none are claimed (§ 50a Abs. 3 EStG). */
  expenses: Cents
  /** The payer bears the tax. */
  net: boolean
  shows: number
  /** Persons who share the income of a group. */
  members: number
  /** Rate left by the treaty, hundredths of a percent. */
  relief: { rate: number; by: 'certificate' | 'limit' } | null
}
export interface ForeignTax {
  income: Cents
  base: Cents
  /** Hundredths of a percent: of the base, or of what is paid out when the payer bears the tax. */
  rate: number
  soliRate: number
  /** Rate of the law or of the treaty, without gross-up. */
  legalRate: number
  tax: Cents
  soli: Cents
  payout: Cents
  /** Why less or nothing is withheld. */
  free: 'show' | 'certificate' | 'limit' | null
}

/** BZSt, Höhe des Steuerabzugs: factors when the payer bears the tax. */
const grossUp: Record<number, [number, number]> = { 1500: [1782, 98], 3000: [4389, 241] }
const part = (amount: Cents, rate: number): Cents => mulDiv(amount, rate, 10_000, 'down')

export function foreignTax(p: ForeignPayment): ForeignTax {
  const income = p.amount + p.costs
  const none = (free: ForeignTax['free']): ForeignTax => ({ income, base: income, rate: 0, soliRate: 0, legalRate: 0, tax: 0, soli: 0, payout: p.amount, free })
  if (p.kind === 'performance' && income <= showLimit(p.paidOn) * Math.max(1, p.shows) * (p.form === 'transparent' ? Math.max(1, p.members) : 1)) return none('show')
  if (p.relief?.rate === 0) return none(p.relief.by)
  if (p.relief) {
    const { rate, by } = p.relief
    const tax = p.net ? mulDiv(income, rate, 10_000 - rate, 'down') : part(income, rate)
    return { income, base: income, rate, soliRate: 0, legalRate: rate, tax, soli: 0, payout: p.net ? p.amount : p.amount - tax, free: by }
  }
  const legalRate = p.kind === 'board' || (p.expenses > 0 && p.form !== 'company') ? 3_000 : 1_500
  const base = Math.max(0, income - p.expenses)
  const [rate, soliRate] = p.net ? grossUp[legalRate]! : [legalRate, 550]
  const tax = part(base, rate)
  const soli = part(p.net ? base : tax, soliRate)
  return { income, base, rate, soliRate, legalRate, tax, soli, payout: p.net ? p.amount : p.amount - tax - soli, free: null }
}

/** Deduction ordered by the tax office of the payee, § 50a Abs. 7 EStG: from the whole income, without expenses. */
export const orderRate = (form: ForeignForm): number => (form === 'company' ? 1_500 : 2_500)
export function orderTax(p: { amount: Cents; costs: Cents; net: boolean; rate: number }): Pick<ForeignTax, 'income' | 'base' | 'rate' | 'soliRate' | 'tax' | 'soli' | 'payout'> {
  const income = p.amount + p.costs
  // Same formula as the factors of the BZSt: rate / (1 - rate - 5.5 % of the rate).
  const share = p.rate / 10_000
  const [rate, soliRate] = p.net ? [share, share * 0.055].map((r) => Math.round((r / (1 - share * 1.055)) * 10_000)) as [number, number] : [p.rate, 550]
  const tax = part(income, rate)
  const soli = part(p.net ? income : tax, soliRate)
  return { income, base: income, rate, soliRate, tax, soli, payout: p.net ? p.amount : p.amount - tax - soli }
}
/** By quarter, by month only when the office says so (§ 50a Abs. 7 Satz 3 EStG). `period`: "2026-Q4" or "2026-11". */
export function orderDue(period: string, state: State): IsoDate {
  const month = period.includes('Q') ? Number(period.slice(6)) * 3 : Number(period.slice(5))
  const year = Number(period.slice(0, 4))
  return nextWorkday(month === 12 ? `${year + 1}-01-10` : `${year}-${String(month + 1).padStart(2, '0')}-10`, state)
}

/** "2026-Q4" */
export const quarterOf = (day: IsoDate): string => `${yearOf(day)}-Q${Math.ceil(Number(day.slice(5, 7)) / 3)}`
/** § 50a Abs. 5 Satz 3 EStG; the BZSt sits in Bonn. */
export function foreignDue(quarter: string): IsoDate {
  const [year, q] = quarter.split('-Q').map(Number) as [number, number]
  return nextWorkday(q === 4 ? `${year + 1}-01-10` : `${year}-${String(q * 3 + 1).padStart(2, '0')}-10`, 'NW')
}
