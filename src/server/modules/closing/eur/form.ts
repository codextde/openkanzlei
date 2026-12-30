import type { Cents } from '../../../../core/money.ts'
import type { EurAccount } from '../../../../core/reports/eur.ts'
import annexes from '../../../../data/eur-anlagen.json' with { type: 'json' }

export interface FormRow {
  id: string
  /** Line of the official form of that year; null where there is no form for this case. */
  line: number | null
  kz: string | null
  label: string
  sign?: string
  /** null: nothing to enter. */
  amount: Cents | null
  /** Entry that is not an amount. */
  text?: string
  kind?: 'sum' | 'input'
  /** What is in the amount, where the label does not say it. */
  note?: string
  accounts?: EurAccount[]
}
export interface FormSection {
  title: string
  rows: FormRow[]
}
/** The annexes SE, AVSE and ER belong to one partner; his id follows. */
export type AnnexId = 'euer' | 'aveuer' | 'sz' | `${'se' | 'avse' | 'er'}:${number}`
export interface FormAnnex {
  id: AnnexId
  title: string
  person?: { id: number; name: string }
  sections: FormSection[]
}

interface RawRow {
  id: string
  kz: string | null
  line: Record<string, number>
  label: string
  sign?: string
  kind?: string
  under?: string
}
export interface RawGroup {
  id: string
  title: string
  rows: { field?: string; line: number; kz: string; label: string; sign?: string; sum?: string[][] }[]
}
/** A line of the annex ER: start of the year, neutral change, change of the profit. */
export interface RawValue {
  id: string
  label: string
  more: { line: number; kz: (string | null)[] }
  less?: { line: number; kz: (string | null)[] }
}
interface RawSection {
  title: string
  rows: RawRow[]
}
/** Lines and Kennzahlen of the official forms; the lines of the income and expenses are in eur.json. */
export const forms = annexes as unknown as {
  euer: Record<'sums' | 'parts' | 'result' | 'reserves', RawRow[]>
  aveuer: RawGroup[]
  sz: RawSection[]
  se: RawSection[]
  /** The groups of the annex AVEÜR on other lines. */
  avse: { first: Record<string, number>; current: RawGroup }
  er: RawValue[]
}

/** "aus {-3}" is the third year before the year of the form. */
export const yearsIn = (label: string, year: string): string => label.replace(/\{(-?\d)\}/, (_, back: string) => String(Number(year) + Number(back)))

export const rowOf = (raw: RawRow, year: string, formYear: string, amount: Cents | null, more: Partial<FormRow> = {}): FormRow =>
  ({ id: raw.id, line: raw.line[formYear] ?? null, kz: raw.kz, label: yearsIn(raw.label, year), sign: raw.sign, kind: raw.kind as FormRow['kind'], amount, ...more })

/** Lines the firm fills in, because the books do not show them. */
export const inputLines = new Set(Object.values(forms.euer).flat().filter((r) => r.kind === 'input').map((r) => r.id))
