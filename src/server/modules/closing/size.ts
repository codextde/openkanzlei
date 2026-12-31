import { type SizeClass, sizeClassOf, type SizeFigures, type SizeResult } from '../../../core/closing/size.ts'
import { addDays, addMonths, monthsBetween } from '../../../core/dates.ts'
import { round, sum } from '../../../core/money.ts'
import { position } from '../../../core/reports/statements.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { type FiscalYear, fiscalYears } from '../clients/index.ts'
import { type Employee, employees } from '../payroll/service.ts'
import { type HgbStatement, hgbStatement } from '../reports/service.ts'
import { closingData } from './store.ts'

export interface SizeInput {
  /** Average by hand; null: from payroll. */
  employees: number | null
  /** Capital-market oriented (§ 264d HGB): always large. */
  listed: boolean
  /** Investment or holding company: never micro (§ 267a Abs. 3 HGB). */
  holding: boolean
  /** Decision for another class than the limits give, e.g. voluntarily a bigger one. */
  chosen: SizeClass | null
}
export const sizeInput = (db: Db, fy: FiscalYear): SizeInput => closingData<SizeInput>(db, fy, 'size', { employees: null, listed: false, holding: false, chosen: null })

/** In training, so not counted (§ 267 Abs. 5 HGB): apprentices, and interns whose course asks for the placement. */
const trainees = ['102', '105', '121', '122', '144']
/** Not counted: people in training, managing directors, who represent the employer, and people who are employed for single days only. Working students and minijobs count in full. */
const counts = (e: Pick<Employee, 'kind' | 'personGroup'>) => !['trainee', 'intern', 'director', 'owner', 'casual'].includes(e.kind) && !trainees.includes(e.personGroup)
const quarterEnds = (fy: FiscalYear) => [3, 6, 9, 12].map((m) => addDays(addMonths(fy.start, m), -1)).filter((d) => d <= fy.end)
const countedAt = (db: Db, fy: FiscalYear, date: string) => employees(db, fy.clientId, { date, who: 'employed' }).filter(counts)

/** Average of the four quarter ends (§ 267 Abs. 5 HGB). */
export function employeeAverage(db: Db, fy: FiscalYear): { quarters: number[]; average: number } {
  const quarters = quarterEnds(fy).map((date) => countedAt(db, fy, date).length)
  return { quarters, average: quarters.length ? round(sum(quarters) / quarters.length, 1) : 0 }
}
/** The same people by department, or by kind of employment where nobody named one (§ 285 Nr. 7 HGB). */
export function employeeGroups(db: Db, fy: FiscalYear): { name: string; average: number }[] {
  const ends = quarterEnds(fy)
  const groups = new Map<string, number>()
  for (const e of ends.flatMap((date) => countedAt(db, fy, date))) {
    const name = e.department ?? groupNames[e.kind] ?? groupNames.employee!
    groups.set(name, (groups.get(name) ?? 0) + 1)
  }
  return [...groups].map(([name, n]) => ({ name, average: round(n / ends.length, 2) })).sort((a, b) => a.name.localeCompare(b.name, 'de'))
}
const groupNames: Partial<Record<Employee['kind'], string>> = { employee: 'Arbeitnehmer', minijob: 'Geringfügig Beschäftigte', shortterm: 'Kurzfristig Beschäftigte', student: 'Werkstudenten', pensioner: 'Beschäftigte Rentner', earlyPensioner: 'Beschäftigte Rentner', official: 'Beamte' }

export interface SizeView {
  years: ({ name: string; figures: SizeFigures } & SizeResult)[]
  input: SizeInput
  payroll: { quarters: number[]; average: number }
  /** Class the accounts are prepared for. */
  size: SizeClass
}

export function figuresOf(db: Db, fy: FiscalYear, s: Pick<HgbStatement, 'aktiva' | 'guv' | 'total'> = hgbStatement(db, fy.clientId, fy)): SizeFigures {
  const deficit = sum(s.aktiva.filter((n) => n.id === 'aktiva.F' || n.id === 'aktiva.G').map((n) => n.amount))
  const months = Math.max(1, monthsBetween(fy.start, fy.end) + 1)
  return { total: s.total.aktiva - deficit, revenue: round(((position(s as never, 'guv.1')?.amount ?? 0) * 12) / months), employees: sizeInput(db, fy).employees ?? employeeAverage(db, fy).average }
}

/** Size class with the two dates that decide; looks back as far as there are books, at most four years. */
export function sizeView(db: Db, client: Client, fy: FiscalYear, s?: HgbStatement): SizeView {
  const list = fiscalYears(db, client.id).filter((y) => y.end <= fy.end).reverse().slice(-4)
  const years = list.map((y) => ({ name: y.name, start: y.start, figures: figuresOf(db, y, y.id === fy.id ? s : undefined) })).filter((y, i) => i === list.length - 1 || y.figures.total || y.figures.revenue)
  const results = sizeClassOf(years)
  const input = sizeInput(db, fy)
  const law = results.at(-1)!.legal
  const size = input.chosen ?? (input.listed ? 'gross' : law === 'kleinst' && input.holding ? 'klein' : law)
  return { years: years.map((y, i) => ({ ...y, ...results[i]! })), input, payroll: employeeAverage(db, fy), size }
}
