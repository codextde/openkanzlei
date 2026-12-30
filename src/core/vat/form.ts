import data from '../../data/ustva.json' with { type: 'json' }
import { type Cents, round, sum } from '../money.ts'
import { type VatCode, vatRules } from './codes.ts'

export interface FormField {
  kz: string
  label: string
  section: string
  /** base: whole euros. tax: euros and cents. flag: yes/no, a choice or a date. */
  type: 'base' | 'tax' | 'flag'
  /** Fixed rate: the form computes the tax from the base. */
  rate?: number
  taxKz?: string
  baseKz?: string
  sign: -1 | 0 | 1
  line: number
  zm?: 'L' | 'S' | 'D'
  /** Already contained in other lines. */
  info?: boolean
  nonNegative?: boolean
  result?: boolean
  values?: Record<string, string>
}
export interface VatForm {
  year: number
  fields: FormField[]
  extension: FormField[]
  /** Structure of the XML read by us, or only second hand. */
  confirmed: boolean
}

const forms = data.forms as unknown as Record<string, { kennzahlen: FormField[]; dauerfristSondervorauszahlung: FormField[]; xml: { elementOrder: string[]; verified: boolean | string } }>
const years = Object.keys(forms).map(Number)

/** The official form of a year; years without one use the nearest. */
export function vatForm(year: number): VatForm {
  const nearest = Math.min(Math.max(year, years[0]!), years.at(-1)!)
  const form = forms[nearest]!
  return { year: nearest, fields: form.kennzahlen, extension: form.dauerfristSondervorauszahlung, confirmed: form.xml.verified === true }
}
export const vatElementOrder = (year: number): string[] => forms[vatForm(year).year]!.xml.elementOrder

/** Postings of a period, grouped. `tax` is credit minus debit. */
export interface VatSum {
  code: VatCode | null
  role: 'base' | 'out' | 'in' | null
  base: Cents
  tax: Cents
  /** Field of the tax account for postings without a code. */
  kz?: string
  /** Rate of that account. */
  rate?: number
}

export interface VatFigures {
  /** Figures of the form by Kennzahl in cents; bases are cut to whole euros. */
  values: Record<string, Cents>
  /** Exact sums before the cut. */
  exact: Record<string, Cents>
  /** Lines without a Kennzahl. */
  lines: { tax: Cents; remaining: Cents; before: Cents }
  /** Kz 83: to pay (positive) or refund. */
  payable: Cents
  /** What the tax accounts say. */
  booked: Cents
  /** Form minus accounts, from cutting the bases to whole euros. */
  rounding: Cents
}

const wholeEuros = (cents: Cents): Cents => Math.trunc(cents / 100) * 100 || 0
/** The form computes this tax from the base. */
export const fieldTax = (field: FormField, value: Cents): Cents => (field.type === 'tax' ? value : round((value * (field.rate ?? 0)) / 100))

/** Adds up a return: bases to whole euros, tax lines 37, 45, 48 and Kz 83 as printed in the form. */
export function totals(form: VatForm, values: Record<string, Cents>): Pick<VatFigures, 'lines' | 'payable'> {
  const part = (from: number, to: number) => sum(form.fields.filter((f) => f.line >= from && f.line < to && f.sign !== 0).map((f) => f.sign * fieldTax(f, values[f.kz] ?? 0)))
  const line = (kz: string) => form.fields.find((f) => f.kz === kz)!.line
  const tax = part(0, line('66'))
  const remaining = tax + part(line('66'), line('65'))
  const before = remaining + part(line('65'), line('39'))
  return { lines: { tax, remaining, before }, payable: before - (values['39'] ?? 0) }
}

export interface VatExtra {
  /** Special prepayment to deduct in the last return of the year (Kz 39). */
  prepayment?: Cents
  /** Reduction of bases because customers did not pay (Kz 50). */
  badDebts?: Cents
  /** Reduction of input tax, § 17 UStG (Kz 37). */
  inputReduction?: Cents
}

/** What one group of postings adds to which Kennzahlen. */
export function contributions(form: VatForm, s: VatSum): { kz: string; amount: Cents }[] {
  const rule = s.code ? vatRules[s.code] : null
  if (rule) {
    return [
      ...(rule.kzBase && s.base ? [{ kz: rule.kzBase, amount: s.base }] : []),
      ...(s.role === 'out' && rule.kzTax ? [{ kz: rule.kzTax, amount: s.tax }] : []),
      ...(s.role === 'in' && rule.kzIn ? [{ kz: rule.kzIn, amount: -s.tax }] : []),
    ]
  }
  const target = form.fields.find((f) => f.kz === s.kz)
  if (!target || target.kz === '39' || s.tax === 0) return []
  if (target.sign < 0) return [{ kz: target.kz, amount: -s.tax }]
  // Tax without a base: the form only takes the base behind it.
  const base = round((s.tax * 100) / (target.rate ?? s.rate ?? 19))
  if (target.type === 'base') return [{ kz: target.kz, amount: base }]
  return [{ kz: target.kz, amount: s.tax }, ...(target.baseKz ? [{ kz: target.baseKz, amount: base }] : [])]
}

/** The advance return from the postings of a period. */
export function computeVat(year: number, sums: VatSum[], extra: VatExtra = {}): VatFigures {
  const form = vatForm(year)
  const exact: Record<string, Cents> = {}
  const add = (kz: string, amount: Cents) => void (exact[kz] = (exact[kz] ?? 0) + amount)
  let booked = 0
  for (const s of sums) {
    const parts = contributions(form, s)
    for (const part of parts) add(part.kz, part.amount)
    if (s.code ? s.role === 'out' || s.role === 'in' : parts.length > 0) booked += s.tax
  }
  if (extra.badDebts && extra.badDebts > 0) add('50', extra.badDebts)
  if (extra.inputReduction) add('37', extra.inputReduction)
  if (extra.prepayment) add('39', extra.prepayment)

  const values: Record<string, Cents> = {}
  for (const f of form.fields) {
    const amount = exact[f.kz]
    if (amount === undefined) continue
    const value = f.type === 'base' ? wholeEuros(amount) : amount
    if (value !== 0) values[f.kz] = value
  }
  // Base and tax only go together, also when one of them is zero.
  for (const f of form.fields) if (f.taxKz && (values[f.kz] !== undefined || values[f.taxKz] !== undefined)) (values[f.kz] ??= 0), (values[f.taxKz] ??= 0)
  const { lines, payable } = totals(form, values)
  values['83'] = payable
  return { values, exact, lines, payable, booked, rounding: lines.before - booked }
}

/** Fields whose figures differ between two returns. */
export function changedFields(year: number, before: Record<string, Cents>, after: Record<string, Cents>): { kz: string; label: string; before: Cents; after: Cents }[] {
  return vatForm(year)
    .fields.filter((f) => f.type !== 'flag' && (before[f.kz] ?? 0) !== (after[f.kz] ?? 0))
    .map((f) => ({ kz: f.kz, label: f.label, before: before[f.kz] ?? 0, after: after[f.kz] ?? 0 }))
}

/** § 47 UStDV: one eleventh of last year's prepayments in whole euros; a part of a year counts as a full one. */
export function specialPrepayment(prepayments: Cents, months = 12): Cents {
  return Math.max(0, wholeEuros((prepayments * 12) / (months * 11)))
}
