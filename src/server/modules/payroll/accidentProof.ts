import { endOfMonth, type IsoDate, weekday } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { workedHours } from '../../../core/payroll/deuev.ts'
import { yearParams } from '../../../core/payroll/params.ts'
import { type ProofRow, personProof } from '../../../core/payroll/payProof.ts'
import { fullName } from '../../../core/payroll/record.ts'
import { accidentPay, type Slip } from '../../../core/payroll/slip.ts'
import { holidays } from '../../../core/tax/deadlines.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { placeOf } from '../hr/settings.ts'
import { currentDays, effective } from './effective.ts'
import { absences, type Employee, employees } from './service.ts'
import { accidentCap, payrollSettings } from './settings.ts'

export interface AccidentRow extends ProofRow {
  name: string
  /** Contribution at the rate of the class, when it is known: pay x class / 1000. */
  rate: number | null
}
export interface AccidentPerson {
  id: number
  number: number
  name: string
  nr: string
  hours: number
  pay: Cents
  /** Before the yearly limit. */
  full: Cents
}
export interface AccidentProof {
  rows: AccidentRow[]
  /** With insured pay in the year, and those without. */
  people: AccidentPerson[]
  others: { id: number; number: number; name: string }[]
  from: IsoDate
  to: IsoDate
  cap: Cents | null
  /** Somebody earned more than the law allows as the lowest limit, and the limit of the statutes is not known. */
  needsCap: boolean
}
/** Planned hours of a salary on public holidays: nobody worked them. */
function holidayHours(e: Employee, s: Slip, away: ReturnType<typeof absences>, free: IsoDate[]): number {
  if (e.payKind !== 'salary' || workedHours(s) === 0) return 0
  return free.filter((d) => d.startsWith(s.month) && d >= e.start && (!e.end || d <= e.end) && !away.some((a) => a.start <= d && a.end >= d)).reduce((n, d) => n + e.week[weekday(d) - 1]!, 0)
}

/** Digital pay proof for the accident insurance: pay, hours and people by class (§ 165 SGB VII). */
export function accidentProof(db: Db, client: Client, year: number): AccidentProof {
  const settings = payrollSettings(client)
  const cap = accidentCap(settings, year)
  const slips = effective(db, client.id, `${year}-01`, `${year}-12`)
  const people: AccidentPerson[] = []
  const others: AccidentProof['others'] = []
  let [from, to] = [`${year}-12-31`, `${year}-01-01`]
  for (const e of employees(db, client.id, { who: 'active', date: `${year}-12-31` })) {
    const own = [...(slips.get(e.id)?.values() ?? [])]
    if (!own.length || e.kind === 'companyPension') continue
    const away = absences(db, client.id, { employeeId: e.id })
    const free = holidays(year, placeOf(client, e.workState)).map((h) => h.date)
    const months = own.map((slip) => {
      const s = currentDays(e, slip, away)
      return { month: s.month, pay: e.personGroup ? accidentPay(s) : 0, hours: Math.max(0, workedHours(s) - holidayHours(e, s, away, free)) }
    }).sort((a, b) => a.month.localeCompare(b.month))
    const [first, last] = [`${months[0]!.month}-01`, endOfMonth(`${months.at(-1)!.month}-01`)]
    from = [from, first < e.start && e.start.startsWith(String(year)) ? e.start : first].sort()[0]!
    to = [to, e.end && e.end < last ? e.end : last].sort()[1]!
    const { pay, hours } = personProof(months, cap)
    const who = { id: e.id, number: e.number, name: fullName(e) }
    if (pay > 0) people.push({ ...who, nr: e.hazardClass ?? '', pay, hours, full: months.reduce((n, m) => n + m.pay, 0) })
    else others.push(who)
  }
  const found = Map.groupBy(people, (p) => p.nr)
  // The carrier expects every class it has given, also those without anybody.
  const classes = [...new Set([...settings.bg.classes.map((c) => c.nr), ...found.keys()])].sort((a, b) => a.localeCompare(b))
  const rows = people.length ? classes.map((nr) => {
    const list = found.get(nr) ?? []
    const known = settings.bg.classes.find((c) => c.nr === nr)
    return { nr, name: known?.name ?? (nr ? 'Nicht in den Einstellungen' : 'Ohne Gefahrtarifstelle'), people: list.length, hours: list.reduce((n, p) => n + p.hours, 0), pay: list.reduce((n, p) => n + p.pay, 0), rate: known?.rate ?? null }
  }) : []
  return { rows, people, others, from, to, cap, needsCap: cap === null && people.some((p) => p.full > 2 * yearParams(year).grenzen.bezugsgroesseJahr) }
}
