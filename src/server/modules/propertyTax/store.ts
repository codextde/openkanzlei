import { makeDate, year as yearOf } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import type { State } from '../../../core/tax/est.ts'
import { assess, yearlyTax } from '../../../core/tax/property/assess.ts'
import type { Owner, Parcel } from '../../../core/tax/property/form.ts'
import { payments, type Reason, type RemissionInput, type Rhythm, usualRhythm } from '../../../core/tax/property/procedure.ts'
import { FIRST_YEAR, hamburgRate } from '../../../core/tax/property/tables.ts'
import type { Assessment, Facts } from '../../../core/tax/property/types.ts'
import { type Db, json } from '../../db.ts'
import { AppError } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'

interface PropertyRow {
  id: number
  clientId: number
  name: string
  state: State
  street: string
  zip: string
  place: string
  taxOffice: string
  fileNumber: string
  usage: string
  ownership: number
  parcels: string
  owners: string
  rhythm: Rhythm | null
  soldOn: string | null
  note: string | null
}
export type Property = Omit<PropertyRow, 'parcels' | 'owners'> & { parcels: Parcel[]; owners: Owner[] }
export interface Statement { id: number; date: string; reason: Reason; changedOn: string | null; facts: Facts; changes: string[]; text: string; due: string | null; filedOn: string | null; ticket: string | null }
export type NoticeKind = 'value' | 'base' | 'tax'
export interface Notice { id: number; propertyId: number; kind: NoticeKind; year: number; date: string; amount: Cents; rate: number | null; objectionEnd: string; status: 'open' | 'accepted' | 'objection'; note: string | null }
export interface Due { id: number; propertyId: number; year: number; due: string; amount: Cents; paidOn: string | null }
export interface Remission { id: number; propertyId: number; year: number; input: RemissionInput; reason: string; tax: Cents; amount: Cents; due: string; filedOn: string | null; granted: Cents | null }

const read = (row: PropertyRow): Property => readRow('Grundstück', row, (r) => ({ ...r, parcels: json<Parcel[]>(r.parcels, []), owners: json<Owner[]>(r.owners, []) }))

export function getProperty(db: Db, clientId: number, id: number): Property {
  const row = db.one<PropertyRow>('SELECT * FROM landProperties WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Dieses Grundstück gibt es nicht.', undefined, 404)
  return read(row)
}
export const properties = (db: Db, clientId: number): Property[] => readRows('Grundstück', db.all<PropertyRow>('SELECT * FROM landProperties WHERE clientId = ? ORDER BY soldOn IS NOT NULL, name COLLATE NOCASE, id', [clientId]), read)

export const statements = (db: Db, propertyId: number): Statement[] =>
  readRows('Feststellungserklärung', db.all<Omit<Statement, 'facts' | 'changes'> & { facts: string; changes: string }>('SELECT * FROM landFacts WHERE propertyId = ? ORDER BY date DESC', [propertyId]), (r) => ({ ...r, facts: JSON.parse(r.facts) as Facts, changes: json<string[]>(r.changes, []) }))
export const notices = (db: Db, propertyId: number): Notice[] => db.all<Notice>('SELECT * FROM landNotices WHERE propertyId = ? ORDER BY year DESC, date DESC, id DESC', [propertyId])
export const dues = (db: Db, propertyId: number): Due[] => db.all<Due>('SELECT * FROM landDues WHERE propertyId = ? ORDER BY due', [propertyId])
export const rates = (db: Db, propertyId: number) => db.all<{ fromYear: number; rate: number }>('SELECT fromYear, rate FROM landRates WHERE propertyId = ? ORDER BY fromYear DESC', [propertyId])
export const remissions = (db: Db, propertyId: number): Remission[] =>
  readRows('Grundsteuererlass', db.all<Omit<Remission, 'input'> & { input: string }>('SELECT * FROM landRemissions WHERE propertyId = ? ORDER BY year DESC', [propertyId]), (r) => ({ ...r, input: JSON.parse(r.input) as RemissionInput }))

export const deadlineRef = {
  statement: (id: number) => `return:land:${id}`,
  notice: (id: number) => `objection:land:${id}`,
  due: (id: number) => `payment:land:${id}`,
  remission: (id: number) => `return:land-remission:${id}`,
}

export interface YearView {
  year: number
  statement: Statement | null
  assessment: Assessment | null
  /** Municipal rate in 1/100 percent and whether the state sets it by law. */
  rate: number | null
  fixedRate: boolean
  tax: Cents | null
  rhythm: Rhythm
  planned: { due: string; amount: Cents }[]
}

/** The facts of 1 January decide (§§ 9, 16 to 18 GrStG); a buyer owes the tax from the next year (§ 10 GrStG). */
export function yearView(db: Db, property: Property, year: number, known = statements(db, property.id)): YearView {
  const statement = known.find((s) => s.date <= makeDate(year, 1, 1)) ?? null
  const gone = statement?.reason === 'end' || (property.soldOn !== null && yearOf(property.soldOn) < year)
  const active = statement && !gone && year >= FIRST_YEAR
  const assessment = active ? assess(property.state, statement.facts, year) : null
  const byLaw = property.state === 'HH' && statement ? hamburgRate(statement.facts.kind === 'farm' ? 'A' : 'B', year) : null
  const typed = rates(db, property.id).find((r) => r.fromYear <= year)?.rate ?? null
  const rate = typed ?? (byLaw === null ? null : byLaw * 100)
  const tax = assessment && rate !== null ? yearlyTax(property.state, assessment.base, rate / 100) : null
  const rhythm = property.rhythm ?? usualRhythm(property.state, tax ?? 0)
  return { year, statement, assessment, rate, fixedRate: typed === null && byLaw !== null, tax, rhythm, planned: tax ? payments(tax, year, rhythm, property.state) : [] }
}

export interface Comparison { own: Cents | null; difference: Cents | null; agrees: boolean }
/** What a notice says against the own figures. Federal law and Baden-Württemberg have no rounding rule for the Messbetrag, so one cent and what follows from it do not count. */
export function compare(db: Db, property: Property, notice: Notice, known = statements(db, property.id)): Comparison {
  const view = yearView(db, property, Math.max(notice.year, FIRST_YEAR), notice.kind === 'value' ? known.filter((s) => s.date <= makeDate(notice.year, 1, 1)) : known)
  const a = view.assessment
  const own = !a ? null : notice.kind === 'value' ? a.value : notice.kind === 'base' ? a.base : notice.rate === null ? view.tax : yearlyTax(property.state, a.base, notice.rate / 100)
  if (own === null) return { own, difference: null, agrees: false }
  const difference = notice.amount - own
  const open = a!.model === 'bund' || a!.model === 'bw'
  const slack = notice.kind === 'value' || !open ? 0 : notice.kind === 'base' ? 1 : Math.ceil((notice.rate ?? view.rate ?? 10_000) / 10_000)
  return { own, difference, agrees: Math.abs(difference) <= slack }
}
