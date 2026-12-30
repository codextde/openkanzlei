import { addMonths, today } from '../../../core/dates.ts'
import { round } from '../../../core/money.ts'
import { dueBy } from '../../../core/payroll/due.ts'
import { fewest, gapReport, isBasic, isVariable, median, payOf, type PayPerson } from '../../../core/payroll/payGap.ts'
import { type EmployeeRecord, fullName, weekHours } from '../../../core/payroll/record.ts'
import type { Slip } from '../../../core/payroll/slip.ts'
import { hourlyPaid, paidWeek } from '../../../core/payroll/survey.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { clientSetting, saveClientSetting } from '../clients/index.ts'
import { placeOf } from '../practice/place.ts'
import { effective } from './effective.ts'
import { commonWeek } from './fullWeek.ts'
import { changes, type Employee, employee, employees, recordAt } from './service.ts'
import { wageTypes } from './settings.ts'
import { tariffs } from './tariffTables.ts'

export interface PayGapSettings {
  /** Job title → group of the same or equal work. */
  groups: Record<string, string>
  /** Weekly hours of a full-time job; null: the most common ones. */
  fullWeek: number | null
  /** How pay is set, for the answer to a request (§ 11 Abs. 2 EntgTranspG). */
  criteria: string | null
}
const settingsOf = (client: Client) => clientSetting<PayGapSettings>(client, 'payroll.payGap', { groups: {}, fullWeek: null, criteria: null })
export const savePayGapSettings = (db: Db, clientId: number, s: PayGapSettings): void => saveClientSetting(db, clientId, 'payroll.payGap', s)

/** Paid hours of a month: agreed hours and days with pay, or the hours that were counted. */
const hoursOf = (e: EmployeeRecord, s: Slip) => hourlyPaid(s) + (s.days.workdays ? (paidWeek(e, s) * 13) / 3 * (s.days.paidWorkdays / s.days.workdays) : 0)
const unnamed = 'Ohne Stellenbezeichnung'

interface Person extends PayPerson {
  employee: Employee
  slips: Slip[]
  /** Pay table and group, when the pay follows from one. */
  table: string | null
}
function collect(db: Db, client: Client, year: number) {
  const settings = settingsOf(client)
  const slips = effective(db, client.id, `${year}-01`, `${year}-12`)
  const tables = new Map(tariffs(db, client.id).map((t) => [t.id, t.name]))
  const records: { month: string; record: EmployeeRecord }[] = []
  const people = employees(db, client.id, { who: 'staff', date: `${year}-12-31` }).flatMap((e): Person[] => {
    const own = slips.get(e.id)
    if (!own || e.kind === 'owner' || e.kind === 'intern') return []
    const history = changes(db, e.id)
    let hours = 0
    for (const s of own.values()) {
      const record = recordAt(history, `${s.month}-28`)
      records.push({ month: s.month, record })
      hours += hoursOf(record, s)
    }
    const list = [...own.values()]
    const table = e.tariff ? `${tables.get(e.tariff.table) ?? 'Entgelttabelle'}, Gruppe ${e.tariff.group}` : null
    const group = e.kind === 'trainee' ? 'Auszubildende' : (table ?? (e.jobTitle ? (settings.groups[e.jobTitle] ?? e.jobTitle) : unnamed))
    return [{ id: e.id, sex: e.sex, group, hours, basic: list.reduce((n, s) => n + payOf(s, isBasic), 0), variable: list.reduce((n, s) => n + payOf(s, isVariable), 0), employee: e, slips: list, table }]
  })
  return { settings, records, people, paid: people.filter((p) => p.hours > 0) }
}

export function payGapYear(db: Db, client: Client, year: number) {
  const { settings, records, people, paid } = collect(db, client, year)
  const fullWeek = settings.fullWeek ?? commonWeek(records.map((r) => weekHours(r.record)))
  const months = new Set(records.map((r) => r.month)).size || 1
  const average = (test: (e: EmployeeRecord) => boolean) => round(records.filter((r) => test(r.record)).length / months, 1)
  const full = (e: EmployeeRecord) => round(weekHours(e), 2) >= fullWeek
  const bySex = (sex: 'm' | 'w') => ({ all: average((e) => e.sex === sex), fullTime: average((e) => e.sex === sex && full(e)), partTime: average((e) => e.sex === sex && !full(e)) })
  const titles = Map.groupBy(people.filter((p) => !p.table && p.employee.kind !== 'trainee' && p.employee.jobTitle), (p) => p.employee.jobTitle!)
  return {
    year, months: months === 1 && !records.length ? 0 : months, settings, fullWeek, report: gapReport(paid), fewest,
    /** Average of the months, as § 21 Abs. 2 EntgTranspG asks for. */
    staff: { all: average(() => true), women: bySex('w'), men: bySex('m'), others: average((e) => e.sex !== 'w' && e.sex !== 'm') },
    titles: [...titles].map(([title, list]) => ({ title, group: settings.groups[title] ?? '', people: list.length })).sort((a, b) => a.title.localeCompare(b.title, 'de')),
    people: people.map((p) => ({ id: p.id, name: fullName(p.employee), sex: p.sex })).sort((a, b) => a.name.localeCompare(b.name, 'de')),
    parts: [...new Set(paid.flatMap((p) => p.slips.flatMap((s) => s.lines.filter(isVariable).map((l) => l.nr))))].sort().map((nr) => ({ nr, name: wageTypes(db, client.id).get(nr)?.name ?? nr })),
  }
}
export type PayGapYear = ReturnType<typeof payGapYear>

export interface RequestInput {
  employeeId: number
  year: number
  received: string
  /** Up to two single parts of the pay, by wage type (§ 10 Abs. 1 Satz 3). */
  parts: string[]
}
/** Answer to the request of one person: median of the other sex in the same group, for full time and a month (§ 11 Abs. 3, § 12 Abs. 3 EntgTranspG). */
export function payRequest(db: Db, client: Client, i: RequestInput) {
  const e = employee(db, client.id, i.employeeId)
  if (e.sex !== 'm' && e.sex !== 'w') throw new AppError('Die Auskunft vergleicht Frauen und Männer. Bei diesem Mitarbeiter ist kein solches Geschlecht eingetragen.')
  if (i.parts.length > 2) throw new AppError('Es lassen sich höchstens zwei einzelne Entgeltbestandteile abfragen (§ 10 Abs. 1 EntgTranspG).')
  const y = payGapYear(db, client, i.year)
  const { paid, settings } = collect(db, client, i.year)
  const self = paid.find((p) => p.id === e.id)
  if (!self) throw new AppError(`Für ${fullName(e)} gibt es ${i.year} keine festgeschriebene Abrechnung.`)
  const group = paid.filter((p) => p.group === self.group)
  const other = e.sex === 'm' ? ('w' as const) : ('m' as const)
  const people = group.filter((p) => p.sex === other)
  const month = (amount: number, p: Person) => (amount / p.hours) * ((y.fullWeek * 13) / 3)
  const middle = (pick: (p: Person) => number) => Math.round(median(people.map((p) => month(pick(p), p))))
  const known = wageTypes(db, client.id)
  const { due } = dueBy(addMonths(i.received, 3), placeOf(db, client.id))
  return {
    name: fullName(e), number: e.number, street: e.street, zip: e.zip, city: e.city, year: i.year, received: i.received, group: self.group, table: self.table, other, people: people.length, fullWeek: y.fullWeek,
    answer: people.length < fewest ? null : { gross: middle((p) => p.basic + p.variable), parts: i.parts.map((nr) => ({ nr, name: known.get(nr)?.name ?? nr, amount: middle((p) => p.slips.reduce((n, s) => n + payOf(s, (l) => l.nr === nr), 0)) })) },
    mostlyOther: people.length * 2 > group.length, due, criteria: settings.criteria, late: due < today(), staff: y.staff.all,
  }
}
export type PayAnswer = ReturnType<typeof payRequest>
