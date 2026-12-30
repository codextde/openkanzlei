import type { IsoDate } from '../../../core/dates.ts'
import type { MonthAbsence } from '../../../core/payroll/month.ts'
import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import type { Answers, RequestKindName } from '../../../core/payroll/requestKinds.ts'
import type { XmlFields } from '../../../core/payroll/xmlSchema.ts'
import type { Client } from '../../module.ts'
import type { Case } from './compute.ts'

export type Fields = [string, string | number | null | undefined | false][]
export interface SheetTable {
  title: string
  columns: string[]
  rows: string[][]
}
/** What goes into the form, what is still missing, and what would lead to a refusal. */
export interface RequestSheet {
  until: string
  fields: [string, string][]
  tables: SheetTable[]
  gaps: string[]
  warnings: string[]
}
export interface SheetInput {
  client: Client
  person: Case
  number: number
  kind: RequestKindName
  start: IsoDate
  end: IsoDate
  answers: Answers
  absences: MonthAbsence[]
}
/** `record`: the same figures as blocks of the data record (DSLW, DSAB, DSNE); `xml`: for the procedures with a schema. */
export type Part = Partial<Omit<RequestSheet, 'fields'>> & { fields: Fields; record?: FieldValues; xml?: XmlFields }

export const yes = (v: unknown) => (v ? 'Ja' : 'Nein')

/** Months next to each other, six to a table. */
export function monthTables(months: string[], rows: [string, (month: string) => string][]): SheetTable[] {
  return Array.from({ length: Math.ceil(months.length / 6) }, (_, n) => months.slice(n * 6, n * 6 + 6)).map((part) => ({
    title: '', columns: ['', ...part.map((m) => `${m.slice(5)}/${m.slice(0, 4)}`)], rows: rows.map(([label, cell]) => [label, ...part.map(cell)]),
  }))
}
export function monthsOf(i: SheetInput): { months: string[]; gaps: string[] } {
  const months = [...i.person.known.keys()].filter((m) => m >= i.start.slice(0, 7) && m <= i.end.slice(0, 7)).sort()
  return { months, gaps: months.length ? [] : ['Festgeschriebene Abrechnung in diesen Monaten'] }
}
