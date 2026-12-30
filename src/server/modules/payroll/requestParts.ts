import { formatDate, formatMonth, type IsoDate } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import type { MonthAbsence } from '../../../core/payroll/month.ts'
import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import { type Answer, type Answers, askedOf, type Question, type RequestKindName } from '../../../core/payroll/requestKinds.ts'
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
/** `record`: the same figures as blocks of the data record (DSLW, DSAB, DSEU, DSNE); `xml`: for the procedures with a schema. */
export type Part = Partial<Omit<RequestSheet, 'fields'>> & { fields: Fields; record?: FieldValues; xml?: XmlFields }

export const yes = (v: unknown) => (v ? 'Ja' : 'Nein')

/** An answer in words; null when there is none. */
export function answerText(q: Question, v: Answer | undefined): string | null {
  if (q.type === 'yes') return yes(v)
  if (v === null || v === undefined || v === '') return null
  if (Array.isArray(v)) return v.map((entry) => askedOf(q.questions!, entry).filter((x) => x.type !== 'yes').map((x) => answerText(x, entry[x.key])).filter(Boolean).join(', ')).join('; ') || null
  return q.type === 'choice' ? (q.options![String(v)] ?? null) : q.type === 'date' ? formatDate(String(v)) : q.type === 'month' ? formatMonth(String(v)) : q.type === 'money' ? formatEuro(Number(v)) : String(v)
}
/** All answers as they stand in the form: single ones in lines, each list as tables with an entry in every column. */
export function answerSheet(questions: Question[], a: Answers): { fields: Fields; tables: SheetTable[] } {
  const all = askedOf(questions, a)
  const lists = all.filter((q) => q.type === 'list' && Array.isArray(a[q.key]) && (a[q.key] as Answers[]).length)
  return {
    fields: all.filter((q) => q.type !== 'list').map((q) => [q.label, answerText(q, a[q.key])]),
    tables: lists.flatMap((q) => {
      const entries = (a[q.key] as Answers[]).map((entry, n) => ({ entry, name: `${q.item} ${n + 1}`, asked: askedOf(q.questions!, entry) }))
      return Array.from({ length: Math.ceil(entries.length / 3) }, (_, n) => entries.slice(n * 3, n * 3 + 3)).map((part, n) => ({
        title: n ? '' : q.label, columns: ['', ...part.map((p) => p.name)],
        rows: q.questions!.map((x) => [x.label, ...part.map((p) => (p.asked.includes(x) ? (answerText(x, p.entry[x.key]) ?? '') : ''))]).filter((row) => row.slice(1).some(Boolean)),
      }))
    }),
  }
}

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
