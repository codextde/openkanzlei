import { type Entity, entityOf } from '../../../core/closing/entity.ts'
import { type Earlier, publicityCoverage, publicityDates, type PublicityFigures, publicityLimits, publicityMarks, type PublicityResult, type PublicityRule, publicityRules } from '../../../core/closing/publicity.ts'
import { addMonths, endOfMonth, startOfMonth } from '../../../core/dates.ts'
import { type Cents, round, sum } from '../../../core/money.ts'
import { publication } from '../../../core/tax/deadlines.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { clientSetting, type FiscalYear, fiscalYears, saveClientSetting } from '../clients/index.ts'
import { employees } from '../payroll/service.ts'
import { previousYear } from '../reports/data.ts'
import { hgbStatement } from '../reports/service.ts'
import { figuresOf } from './size.ts'
import { closingData, saveClosingData } from './store.ts'

export interface PublicityFacts {
  /** Average by hand; null: from payroll. */
  employees: number | null
  /** Excise duties among provisions and liabilities, and in the revenue (§ 1 Abs. 2 PublG). */
  excise: Cents
  revenueExcise: Cents
  takeover: boolean
  /** Answer to the question of the legal form (§ 3 Abs. 1 PublG); null: open. */
  covered: boolean | null
  listed: boolean
  /** In group accounts that take its place (§ 5 Abs. 6 PublG). */
  exempt: boolean
  /** In winding up (§ 3 Abs. 3 PublG). */
  winding: boolean
  /** Income statement stays in the house (§ 9 Abs. 2 PublG). */
  shortIncome: boolean
  /** Equity in one row (§ 9 Abs. 3 PublG). */
  oneEquity: boolean
  /** Day the register was told (§ 2 Abs. 2 PublG). */
  declaredOn: string | null
}
const none: PublicityFacts = { employees: null, excise: 0, revenueExcise: 0, takeover: false, covered: null, listed: false, exempt: false, winding: false, shortIncome: false, oneEquity: false, declaredOn: null }

/** What stays so until somebody changes it comes over from last year. */
export function publicityFacts(db: Db, fy: FiscalYear): PublicityFacts {
  const own = closingData<PublicityFacts | null>(db, fy, 'publicity', null)
  if (own) return { ...none, ...own }
  const before = previousYear(db, fy)
  if (!before) return none
  const { covered, listed, exempt, winding, shortIncome, oneEquity } = publicityFacts(db, before)
  return { ...none, covered, listed, exempt, winding, shortIncome, oneEquity }
}
const earlierOf = (client: Client): Earlier => clientSetting<{ dates: Earlier }>(client, 'closing.publicityEarlier', { dates: 0 }).dates
export function savePublicity(db: Db, fy: FiscalYear, facts: PublicityFacts, earlier: Earlier): void {
  saveClosingData(db, fy, 'publicity', facts)
  saveClientSetting(db, fy.clientId, 'closing.publicityEarlier', { dates: earlier })
}

/** A twelfth of the people employed at the end of each of the last twelve months, with trainees (§ 1 Abs. 2 Satz 5 PublG). */
export function monthlyAverage(db: Db, fy: FiscalYear): number {
  const ends = Array.from({ length: 12 }, (_, i) => endOfMonth(addMonths(startOfMonth(fy.end), -i)))
  return round(sum(ends.map((date) => employees(db, fy.clientId, { date, who: 'employed' }).filter((e) => e.kind !== 'director' && e.kind !== 'owner').length)) / 12, 1)
}

/** No balance can be larger than everything ever booked, and without a large balance sheet or revenue two marks are out of reach. */
const inReach = (db: Db, client: Client) => (db.value<number>('SELECT SUM(amount) FROM entries WHERE clientId = ?', [client.id]) ?? 0) > publicityLimits.total

export type PublicityState = 'none' | 'ask' | 'first' | 'second' | 'duty' | 'exempt'
export interface PublicityView {
  state: PublicityState
  question: string | null
  facts: PublicityFacts
  earlier: Earlier
  payroll: number
  limits: PublicityFigures
  dates: ({ name: string; figures: PublicityFigures; marks: number } & PublicityResult)[]
  /** The register has not been told yet. */
  declare: boolean
  /** Days for drawing up and disclosing, once the duty is there. */
  due: string | null
  publication: string | null
  rules: PublicityRule[]
}

/** Three dates in a row decide (§§ 1, 2 PublG); null for a legal form the act leaves out. */
export function publicityView(db: Db, client: Client, fy: FiscalYear): PublicityView | null {
  const coverage = publicityCoverage(client.legalForm)
  if (coverage.kind === 'never' || client.profitMethod !== 'bilanz') return null
  const facts = publicityFacts(db, fy)
  const earlier = earlierOf(client)
  const all = fiscalYears(db, client.id).filter((y) => y.end <= fy.end).reverse()
  const years = all.map((y) => {
    const own = publicityFacts(db, y)
    const s = hgbStatement(db, client.id, y)
    // The act means the whole balance sheet total; § 267 Abs. 4a HGB is not among the rules it refers to.
    const figures = { total: s.total.aktiva - own.excise, revenue: figuresOf(db, y, s).revenue - own.revenueExcise, employees: own.employees ?? monthlyAverage(db, y) }
    return { name: y.name, figures, marks: publicityMarks(figures), takeover: own.takeover, listed: own.listed }
  })
  const results = publicityDates(years, earlier)
  const last = results.at(-1)!
  const covered = coverage.kind === 'always' || facts.covered === true
  const large = last.duty || last.met > 0
  const state: PublicityState = !large ? 'none' : !covered ? (facts.covered === null ? 'ask' : 'none') : facts.exempt || facts.winding ? 'exempt' : last.duty ? 'duty' : last.met === 1 ? 'first' : 'second'
  const duty = state === 'duty'
  const active = covered && !facts.exempt && !facts.winding
  return {
    state, question: coverage.kind === 'if' ? coverage.question : null, facts, earlier, payroll: monthlyAverage(db, fy), limits: publicityLimits, dates: years.map((y, i) => ({ name: y.name, figures: y.figures, marks: y.marks, ...results[i]! })).slice(-4),
    declare: active && last.declare && !facts.declaredOn, due: duty ? endOfMonth(addMonths(fy.end, 3)) : null, publication: duty ? publication(fy.end, facts.listed).due : null, rules: duty ? publicityRules(entityOf(client), { listed: facts.listed }) : [],
  }
}

/** The duty of a year for everything that hangs on it; null without one. Cheap for the many clients far below the limits. */
export function publicityDuty(db: Db, client: Client, fy: FiscalYear): PublicityFacts | null {
  if (publicityCoverage(client.legalForm).kind === 'never' || client.profitMethod !== 'bilanz') return null
  const facts = publicityFacts(db, fy)
  if (!facts.listed && !inReach(db, client)) return null
  return publicityView(db, client, fy)?.state === 'duty' ? facts : null
}
export const publicityState = (db: Db, client: Client, fy: FiscalYear): PublicityState =>
  publicityCoverage(client.legalForm).kind === 'never' || (!publicityFacts(db, fy).listed && !inReach(db, client)) ? 'none' : (publicityView(db, client, fy)?.state ?? 'none')

/** The words for a client whose accounts follow the act. */
export const entityAt = (db: Db, client: Client, fy: FiscalYear): Entity => {
  const e = entityOf(client)
  return publicityDuty(db, client, fy) ? { ...e, publicity: true } : e
}
