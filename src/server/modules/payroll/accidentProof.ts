import { endOfMonth, type IsoDate, weekday } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { type AccidentAccount, type AccidentPart, accidentSlips, accidentYear, accountOn, inAccidentInsurance, insuredMonth, releasedOn, workedHours } from '../../../core/payroll/accident.ts'
import { yearParams } from '../../../core/payroll/params.ts'
import type { ProofRow } from '../../../core/payroll/payProof.ts'
import { type EmployeeRecord, fullName } from '../../../core/payroll/record.ts'
import type { Slip } from '../../../core/payroll/slip.ts'
import { holidays } from '../../../core/tax/deadlines.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { placeOf } from '../hr/settings.ts'
import type { ReportCarry } from './carry.ts'
import { currentDays, effective } from './effective.ts'
import { absences, changes, type Employee, employees, lastDay, recordAt } from './service.ts'
import { accidentAccounts, accidentCap, payrollSettings } from './settings.ts'

export interface AccidentRow extends ProofRow {
  name: string
  /** Contribution at the rate of the class, when it is known: pay x class / 1000. */
  rate: number | null
}
export interface AccidentPerson {
  id: number
  number: number
  name: string
  svNumber: string | null
  /** One for every Gefahrtarifstelle. */
  parts: Omit<AccidentPart, 'account' | 'months'>[]
  /** The same by employment and month. */
  months: { id: number; nr: string; month: string; pay: Cents; hours: number }[]
}
export interface AccidentProof {
  account: AccidentAccount
  rows: AccidentRow[]
  /** With insured pay in the year, and those without. */
  people: AccidentPerson[]
  others: { id: number; number: number; name: string; /** All they earned. */ full: Cents }[]
  from: IsoDate
  to: IsoDate
  cap: Cents | null
  /** Somebody earned more than the law allows as the lowest limit, and the limit of the statutes is not known. */
  needsCap: boolean
}
/** Hours really worked in a month: a salary has planned hours on public holidays as well, and nobody worked them. */
export function hoursWorked(client: Client, record: (day: IsoDate) => EmployeeRecord, away: ReturnType<typeof absences>): (s: Slip) => number {
  const free = new Map<number, IsoDate[]>()
  return (s) => {
    const [hours, year, e] = [workedHours(s), Number(s.month.slice(0, 4)), record(endOfMonth(`${s.month}-01`))]
    if (e.payKind !== 'salary' || hours === 0) return hours
    if (!free.has(year)) free.set(year, holidays(year, placeOf(client, e.workState)).map((h) => h.date))
    const off = free.get(year)!.filter((d) => d.startsWith(s.month) && d >= e.start && (!e.end || d <= e.end) && !away.some((a) => a.start <= d && a.end >= d))
    return Math.max(0, hours - off.reduce((n, d) => n + record(d).week[weekday(d) - 1]!, 0))
  }
}
/** Which records are one person, whatever the number of employments: by the insurance number; a record without one goes by name and birth date. */
export function samePeople(people: Pick<Employee, 'id' | 'svNumber' | 'firstName' | 'lastName' | 'birthDate'>[]): Map<number, string> {
  const nameOf = (e: (typeof people)[number]) => [e.firstName, e.lastName, e.birthDate].join('|').toLowerCase()
  const numbers = Map.groupBy(people.filter((e) => e.svNumber), nameOf)
  return new Map(people.map((e) => {
    const known = new Set(numbers.get(nameOf(e))?.map((o) => o.svNumber))
    return [e.id, e.svNumber ?? (known.size === 1 ? [...known][0]! : nameOf(e))]
  }))
}

/** Digital pay proofs for the accident insurance, one for each carrier: pay, hours and people by class (§ 165 SGB VII). */
export function accidentProofs(db: Db, client: Client, year: number): AccidentProof[] {
  const until = `${year}-12-31`
  const settings = payrollSettings(client)
  const accounts = accidentAccounts(client)
  const slips = effective(db, client.id, `${year}-01`, `${year}-12`)
  const carried = new Map(db.all<{ employeeId: number; data: string }>('SELECT employeeId, data FROM payCarry WHERE clientId = ? AND year = ?', [client.id, year]).map((r) => [r.employeeId, (JSON.parse(r.data) as ReportCarry).accident ?? null]))
  const sums = accounts.map((account, n) => ({ account, cap: accidentCap(settings, year, account.office), people: [] as AccidentPerson[], others: [] as AccidentProof['others'], from: `${year}-12-31`, to: `${year}-01-01`, n }))
  const insured = (id: number) => [...(slips.get(id)?.values() ?? [])].some(insuredMonth)
  const all = employees(db, client.id, { who: 'active', date: until })
  const same = samePeople(all)
  const list = all.filter((e) => slips.get(e.id)?.size && (e.kind !== 'companyPension' || insured(e.id)))
  for (const jobs of Map.groupBy(list, (e) => same.get(e.id)!).values()) {
    const e = jobs.at(-1)!
    const own = jobs.map((job) => {
      const history = changes(db, job.id)
      const away = absences(db, client.id, { employeeId: job.id })
      const start = job.start > `${year}-01-01` ? job.start : `${year}-01-01`
      const before = carried.get(job.id)
      const record = (day: IsoDate) => recordAt(history, day)
      return { job, left: lastDay(history, inAccidentInsurance), hours: hoursWorked(client, record, away), released: releasedOn(away), record, slips: accidentSlips({ record, slips: [...slips.get(job.id)!.values()] }, year).map((s) => currentDays(job, s, away)), before: before ? { ...before, from: start } : null, elsewhere: !before?.open }
    })
    const parts = accidentYear(own, { cap: (n) => sums[n]!.cap, account: (r, day) => accountOn(accounts, r, day), to: until })
    for (const n of new Set(parts.map((p) => p.account))) {
      const sum = sums[n]!
      const mine = parts.filter((p) => p.account === n).map(({ account: _, months: __, ...p }) => p)
      for (const { job, left, slips: months, before, elsewhere } of own) {
        const first = months.filter(insuredMonth).map((s) => s.month).sort()
        if (!first.length) continue
        const [a, b] = [(elsewhere ? null : before?.from) ?? `${first[0]}-01`, endOfMonth(`${first.at(-1)}-01`)]
        sum.from = [sum.from, [a, job.start, sum.account.from ?? ''].sort().at(-1)!].sort()[0]!
        sum.to = [sum.to, [b, left ?? b, until, sum.account.until ?? '9999-12-31'].sort()[0]!].sort()[1]!
      }
      const who = { id: e.id, number: e.number, name: fullName(e) }
      const paid = mine.filter((p) => p.pay > 0)
      if (paid.length) {
        const byMonth = parts.filter((x) => x.account === n).flatMap((x) => x.months.map(({ job, ...m }) => ({ ...m, nr: x.nr, id: (job as (typeof own)[number]).job.id })))
        sum.people.push({ ...who, svNumber: jobs.findLast((j) => j.svNumber)?.svNumber ?? null, parts: paid, months: byMonth })
      } else sum.others.push({ ...who, full: own.reduce((m, o) => m + o.slips.reduce((k, s) => k + s.gross, 0), 0) })
    }
  }
  return sums.filter((s) => s.n === 0 || s.people.length || s.others.length).map(({ n: _, ...s }) => {
    const found = Map.groupBy(s.people.flatMap((p) => p.parts), (p) => p.nr)
    // The carrier expects every class it has given, also those without anybody.
    const classes = [...new Set([...s.account.classes.map((c) => c.nr), ...found.keys()])].sort((a, b) => a.localeCompare(b))
    const rows = s.people.length ? classes.map((nr) => {
      const own = found.get(nr) ?? []
      const known = s.account.classes.find((c) => c.nr === nr)
      return { nr, name: known?.name ?? (nr ? 'Nicht in den Einstellungen' : 'Ohne Gefahrtarifstelle'), people: own.length, hours: own.reduce((n, p) => n + p.hours, 0), pay: own.reduce((n, p) => n + p.pay, 0), rate: known?.rate ?? null }
    }) : []
    return { ...s, ...(s.from > s.to ? { from: `${year}-01-01`, to: until } : {}), rows, needsCap: s.cap === null && s.people.some((p) => p.parts.reduce((n, x) => n + x.full, 0) > 2 * yearParams(year).grenzen.bezugsgroesseJahr) }
  })
}
