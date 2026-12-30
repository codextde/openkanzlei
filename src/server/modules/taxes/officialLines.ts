import raw from '../../../data/steuer/zeilen.json' with { type: 'json' }
import { type Cents, formatCents } from '../../../core/money.ts'
import type { LineRef } from './lines.ts'

/** Cents, words, or several entries in the same line. Zero and nothing leave the line out. */
export type Cell = Cents | string | string[] | null | undefined
export type Cells = Record<string, Cell>
/** What a return comes to, by line of the official forms. */
export interface SheetValues {
  values: Cells
  /** By list, in the order of the return: one block for each entry. */
  each?: Record<string, { title: string; values: Cells }[]>
  /** Shares of the partners in the lines of `values`. */
  parts?: { title: string; values: Cells }[]
  /** Kind of income whose annex takes the lines with the form "main". */
  main?: string
  notes: string[]
}
/** Zero is an entry too, such as a loss that is used up. */
export const shown = (amount: Cents): string => formatCents(amount)

export type SheetKind = 'kst' | 'gewst' | 'fest' | 'sole'
type ByYear<T> = T | Record<string, T>
interface RawRow {
  id: string
  form: ByYear<string>
  line: ByYear<string | null>
  from: 'E' | 'L' | 'S' | null
  label: string
  /** Our fields that go into this line. */
  fields?: string[]
  hint?: ByYear<string>
  near?: ByYear<string | null>
  /** Line where the same figure is split among the partners. */
  share?: ByYear<string | null>
  sum?: boolean
  less?: boolean
  each?: string
  only?: number[]
}
interface Kind {
  help: Record<string, string>
  forms: Record<string, string>
  /** Fields that no form asks for, and why. */
  notAsked: Record<string, string>
  /** Fields that go into the lines of their kind of income. */
  spread?: string[]
  rows: RawRow[]
}
export interface OfficialLine {
  id: string
  form: string
  line: string | null
  share: string | null
  /** Known line beside one that nobody names. */
  near: string | null
  hint: string | null
  label: string
  fields: string[]
  /** Mein ELSTER figures it itself. */
  sum: boolean
  /** Lowers the income. */
  less: boolean
  each: string | null
  /** Named by the tax authorities, not only by a handbook on the form. */
  official: boolean
}
const { kinds, sources } = raw as unknown as { kinds: Record<SheetKind, Kind>; sources: Record<'E' | 'L' | 'S', { title: string; url: string; official: boolean }> }
export const isSheetKind = (kind: string): kind is SheetKind => kind in kinds
export const lineSources = sources
export const helpPage = (kind: SheetKind, year: number): string | null => (kinds[kind].help[year] ? sources.E.url + kinds[kind].help[year] : null)
export const formTitle = (kind: SheetKind, form: string): string => kinds[kind].forms[form] ?? form
export const formOrder = (kind: SheetKind): string[] => Object.keys(kinds[kind].forms)
export const notAsked = (kind: SheetKind): Record<string, string> => kinds[kind].notAsked
export const spreadFields = (kind: SheetKind): string[] => kinds[kind].spread ?? []

const yearsOf = (kind: SheetKind): number[] => Object.keys(kinds[kind].help).map(Number)
/** The year whose form is shown: this one, or the nearest known one, whose lines are then only a hint. */
export const formYear = (kind: SheetKind, year: number): number => Math.min(Math.max(year, yearsOf(kind)[0]!), yearsOf(kind).at(-1)!)
const pick = <T>(value: ByYear<T> | undefined, year: number): T | null => (value !== null && typeof value === 'object' ? ((value as Record<string, T>)[year] ?? null) : ((value as T | undefined) ?? null))

export function officialLines(kind: SheetKind, year: number): OfficialLine[] {
  const known = formYear(kind, year)
  const other = known !== year
  return kinds[kind].rows.filter((r) => !r.only || r.only.includes(known)).map((r) => {
    const [line, share] = [pick(r.line, known), pick(r.share, known)]
    const near = (own: string | null) => (other && own ? `${known} war es Zeile ${own}` : pick(r.near, known))
    return {
      id: r.id, form: pick(r.form, known)!, label: r.label, fields: r.fields ?? [], hint: pick(r.hint, known), sum: r.sum === true, less: r.less === true, each: r.each ?? null,
      line: other ? null : line, share: other ? null : share, near: near(line ?? share), official: r.from !== null && sources[r.from].official,
    }
  })
}

/** Line of one field of the return, for the input pages; `row` where it depends on the kind of income. Only the annexes of the partnership return change with the year. */
export function fieldLine(kind: SheetKind, year: number, field: string, row?: string): LineRef | null {
  const found = officialLines(kind, year).find((l) => (row ? l.id === row : l.fields.includes(field)))
  return found?.line ? { line: found.line, kz: null, ...((kind === 'fest' || kind === 'sole') && { form: formTitle(kind, found.form).replace('Anlage ', '') }) } : null
}
