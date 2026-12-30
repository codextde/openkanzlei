import { entityOf } from '../../../core/closing/entity.ts'
import { fieldLabel } from '../../../core/closing/fieldLabels.ts'
import { blankRows, carryRows, type Cell, columnLabel, emptyRow, printTable, type TableBooks, type TableColumn, tableForms, type TableKey, tableProblems, type TableRow } from '../../../core/closing/noteTables.ts'
import { sum } from '../../../core/money.ts'
import { flatten, position } from '../../../core/reports/statements.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { assetSchedule } from '../assets/service.ts'
import { positionName } from '../assets/spiegel.ts'
import type { FiscalYear } from '../clients/index.ts'
import { previousYear } from '../reports/data.ts'
import type { Section } from '../reports/render.ts'
import type { HgbStatement } from '../reports/service.ts'
import { noteAnswers, saveNoteAnswers } from './facts.ts'
import { employeeGroups, type SizeView } from './size.ts'

export interface NoteTableView {
  key: TableKey
  title: string
  law: string
  hint: string | null
  /** Rows can neither be added nor renamed. */
  fixed: boolean
  columns: (TableColumn & { options: { value: string; label: string }[] })[]
  rows: TableRow[]
  /** False: a proposal from last year and the books. */
  saved: boolean
  problems: string[]
}

/** Rows from the books of this year, where they know something. */
function booked(db: Db, fy: FiscalYear, s: HgbStatement, key: TableKey): TableRow[] {
  const row = (given: TableRow) => emptyRow(key, given)
  const at = (id: string) => position(s, id)
  if (key === 'anteilsbesitz') return flatten(s.aktiva, true).filter((r) => r.account?.amount && ['aktiva.A.III.1', 'aktiva.A.III.3'].includes(r.node.id)).map((r) => row({ name: r.account!.name, buchwert: r.account!.amount }))
  if (key === 'latente_steuern') return ([['passiv', 'passiva.E'], ['aktiv', 'aktiva.D']] as const).flatMap(([seite, id]) => (at(id)?.amount || at(id)?.previous ? [row({ posten: seite === 'aktiv' ? 'Aktive latente Steuern' : 'Passive latente Steuern', seite, anfang: at(id)!.previous, ende: at(id)!.amount })] : []))
  if (key === 'mitarbeiter_gruppen') return employeeGroups(db, fy).map((g) => row({ gruppe: g.name, zahl: g.average }))
  if (key === 'periodenfremde_posten') return flatten(s.guv, true).filter((r) => r.account?.amount && !r.node.davon && /periodenfremd/i.test(r.account.name)).map((r) => row({ art: r.account!.name, posten: r.node.id, betrag: r.account!.amount, vorjahr: r.account!.previous || null }))
  return blankRows(key)
}

/** Last year's rows with this year's figures from the books where a row is the same. */
function proposal(key: TableKey, carried: TableRow[], fromBooks: TableRow[]): TableRow[] {
  if (!carried.length) return fromBooks
  const first = tableForms[key].columns[0]!.key
  if (key === 'latente_steuern') return [...carried.map((r) => (carried.filter((c) => c.seite === r.seite).length === 1 ? { ...r, ende: fromBooks.find((b) => b.seite === r.seite)?.ende ?? 0 } : r)), ...fromBooks.filter((b) => !carried.some((r) => r.seite === b.seite))]
  const known = new Map(fromBooks.map((b) => [b[first], b]))
  const merged = carried.map((r) => ({ ...r, ...Object.fromEntries(Object.entries(known.get(r[first]!) ?? {}).filter(([, v]) => v !== null)) }))
  // A share bought in the year has an account of its own; names of shares seldom match the accounts.
  return key === 'anteilsbesitz' || key === 'haftungsverhaeltnisse' ? merged : [...merged, ...fromBooks.filter((b) => !carried.some((r) => r[first] === b[first]))]
}

function rowsOf(db: Db, fy: FiscalYear, s: HgbStatement, key: TableKey): { rows: TableRow[]; saved: boolean } {
  const own = noteAnswers(db, fy).tables[key]
  if (own) return { rows: tableForms[key].fixed ? blankRows(key).map((b) => own.find((r) => r.art === b.art) ?? b) : own, saved: true }
  const before = previousYear(db, fy)
  const last = before ? (noteAnswers(db, before).tables[key] ?? []) : []
  return { rows: proposal(key, carryRows(key, last), booked(db, fy, s, key)), saved: false }
}

const booksOf = (db: Db, client: Client, fy: FiscalYear, s: HgbStatement, size: SizeView | null): TableBooks => ({
  amount: (id) => position(s, id)?.amount ?? 0, previous: (id) => position(s, id)?.previous ?? 0, name: (id) => position(s, id)?.label ?? positionName(id),
  additions: (id) => sum(assetSchedule(db, client.id, fy.id).filter((r) => r.position === id).map((r) => r.costAdditions)), employees: size ? (size.input.employees ?? size.payroll.average) : null,
})

/** What a cell can be chosen from: rows of the accounts that hold something. */
function options(db: Db, fy: FiscalYear, s: HgbStatement, key: TableKey, c: TableColumn): { value: string; label: string }[] {
  if (c.type !== 'choice') return []
  if (c.key === 'seite') return [{ value: 'passiv', label: 'passiv' }, { value: 'aktiv', label: 'aktiv' }]
  if (key === 'aktivierte_zinsen') return [...new Set(assetSchedule(db, fy.clientId, fy.id).filter((r) => r.costAdditions).map((r) => r.position))].map((value) => ({ value, label: positionName(value) }))
  const nodes = key === 'derivate' ? [...s.aktiva, ...s.passiva] : s.guv
  return flatten(nodes).filter(({ node }) => !node.sum && !node.davon && !node.children.some((n) => !n.davon) && (node.amount || node.previous)).map(({ node }) => ({ value: node.id, label: node.label }))
}

/** One table of the notes: what to fill in, what is wrong with it, and how it is printed. */
export function noteTable(db: Db, client: Client, fy: FiscalYear, s: HgbStatement, size: SizeView | null, key: TableKey): { view: NoteTableView; section: Section | null } {
  const { rows, saved } = rowsOf(db, fy, s, key)
  const years = { now: fy.name, before: previousYear(db, fy)?.name ?? 'Vorjahr' }
  const books = booksOf(db, client, fy, s, size)
  const { law, hint = null, fixed, columns } = tableForms[key]
  const section = printTable(key, rows, { ...years, name: books.name })
  return {
    section,
    view: { key, title: fieldLabel(key, entityOf(client)), law, hint, fixed: Boolean(fixed), rows, saved, problems: section ? tableProblems(key, rows, books) : [], columns: columns.map((c) => ({ ...c, label: columnLabel(c, years), options: options(db, fy, s, key, c) })) },
  }
}

const kinds = { money: 'ein Betrag', number: 'eine Zahl', percent: 'eine Zahl', text: 'ein Text', choice: 'eine Auswahl' }
/** null brings the proposal back. */
export function saveNoteTable(db: Db, fy: FiscalYear, key: TableKey, input: Record<string, Cell>[] | null): void {
  const answers = noteAnswers(db, fy)
  const { columns } = tableForms[key]
  const rows = input?.map((r) => emptyRow(key, Object.fromEntries(columns.map((c) => {
    const value = typeof r[c.key] === 'string' ? (r[c.key] as string).trim() || null : (r[c.key] ?? null)
    const wanted = c.type === 'text' || c.type === 'choice' ? 'string' : 'number'
    if (value !== null && (typeof value !== wanted || (c.type === 'money' && !Number.isInteger(value)))) throw new AppError(`${c.label.replace(/\{\w+\}/, 'Betrag')}: Hier steht ${kinds[c.type]}.`)
    return [c.key, value]
  })))).filter((r) => Object.values(r).some((v) => v !== null))
  const { [key]: _, ...others } = answers.tables
  saveNoteAnswers(db, fy, { ...answers, tables: rows ? { ...others, [key]: rows } : others })
}
