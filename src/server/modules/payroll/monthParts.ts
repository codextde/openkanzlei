import { addDays, endOfMonth, formatDate, type IsoDate, weekday } from '../../../core/dates.ts'
import { type InsurerAnswer, otherJobs } from '../../../core/payroll/jobs.ts'
import type { LineInput } from '../../../core/payroll/lines.ts'
import type { MonthDays } from '../../../core/payroll/month.ts'
import type { InsurerRates } from '../../../core/payroll/params.ts'
import type { EmployeeRecord } from '../../../core/payroll/record.ts'
import { type MonthPart, monthOf30 } from '../../../core/payroll/security.ts'
import type { Slip } from '../../../core/payroll/slip.ts'
import { type Change, recordAt } from './service.ts'
import { payTo } from './settings.ts'

interface PartInput {
  month: string
  days: MonthDays
  /** Days inside the month on which the record changed. */
  changes: IsoDate[]
  record: (day: IsoDate) => EmployeeRecord
  segments: LineInput['segments']
  partial: LineInput['partial']
  answer: InsurerAnswer | null
  ratesOf: (e: EmployeeRecord) => InsurerRates | null
  u1: (e: EmployeeRecord) => number | null
  usualPay: (e: EmployeeRecord) => number
}
/** What the insurers settle and report apart. */
export const keys = (e: EmployeeRecord) => JSON.stringify([payTo(e), e.personGroup, e.contributionGroup])
export const inOnePiece = (first: EmployeeRecord, last: EmployeeRecord): boolean => Boolean(last.sea || last.partialRetirement || last.timeCredit) || last.kind === 'official' || last.kind === 'companyPension' || first.kind === 'official'
/** Closed months of an earlier version that keep one sum, although group or insurer changed inside them together with the pay: which part belongs to which period shows only a new calculation. */
export function undivided(history: Change[], known: Map<string, { slip: Slip }>): string[] {
  const pay = (e: EmployeeRecord) => JSON.stringify([e.salary, e.payKind, e.week, e.tariff])
  return [...known].flatMap(([month, { slip }]) => {
    const changed = slip.sv.parts ? [] : history.filter((c, n) => n > 0 && c.validFrom > `${month}-01` && c.validFrom.startsWith(month)).map((c) => [recordAt(history, addDays(c.validFrom, -1)), recordAt(history, c.validFrom)] as const)
    return changed.some(([a, b]) => keys(a) !== keys(b) && pay(a) !== pay(b)) && !inOnePiece(recordAt(history, `${month}-01`), recordAt(history, endOfMonth(`${month}-01`))) ? [month] : []
  })
}

/** Days on which a new period begins: another insurer or group, or the return after a gap that ended the insurance. */
function starts(i: PartInput): IsoDate[] {
  const { from, to, breaks } = i.days
  const changed = i.changes.filter((d) => d > from && d <= to && keys(i.record(d)) !== keys(i.record(addDays(d, -1))))
  return [...new Set([...changed, ...breaks])].sort()
}

/** The periods of a month that are settled and reported apart (§ 28a Abs. 1 SGB IV); null for a month of one piece. */
export function monthParts(i: PartInput): { parts: MonthPart[] | null; warnings: string[] } {
  const inner = starts(i)
  if (!inner.length) return { parts: null, warnings: [] }
  const e = i.record(i.days.to)
  if (inOnePiece(i.record(i.days.from), e)) {
    return { parts: null, warnings: [`Am ${inner.map(formatDate).join(' und ')} wechseln Krankenkasse oder Beitragsgruppe, oder die Versicherung beginnt neu. Zusammen mit Seefahrt, Altersteilzeit, Wertguthaben, Beamten oder Betriebsrenten teilt das Programm den Monat nicht: Alles ist mit den Angaben vom Monatsende gerechnet. Bitte prüfen Sie Beiträge und Meldungen.`] }
  }
  const work = new Set(i.days.workDates)
  // Pay by the hour and by the month side by side: both in cents earned.
  const divisor = new Set(i.changes.map((d) => i.record(d).payKind).concat(e.payKind)).size > 1 ? (i.partial === 'workdays' ? i.days.workdays : 30) : 1
  const parts = [i.days.from, ...inner].map((from, n): MonthPart => {
    const to = inner[n] ? addDays(inner[n], -1) : i.days.to
    const employee = i.record(to)
    const insurer = i.ratesOf(employee)
    const insured = employee.personGroup === '' ? [] : i.days.insured.filter((d) => d.date >= from && d.date <= to)
    const paid = [...i.days.paidDates].filter((d) => d >= from && d <= to)
    const salary = (d: IsoDate) => i.segments.findLast((s) => s.from <= d)?.salary ?? 0
    const weight = employee.payKind === 'hourly' ? paid.reduce((sum, d) => sum + employee.week[weekday(d) - 1]! * employee.salary, 0) : paid.reduce((sum, d) => sum + (i.partial === 'workdays' && !work.has(d) ? 0 : salary(d)), 0) / divisor
    return {
      from: insured[0]?.date ?? from, to: insured.at(-1)?.date ?? to, employee, svDays: insured.length, minimumDays: insured.filter((d) => !d.sickPay).length, insurer, u1: i.u1(employee), weight, span: { from, to }, benefitDays: employee.personGroup === '' ? 0 : i.days.benefits.filter((d) => d >= from && d <= to).length, compensated: i.days.compensated.filter((d) => d >= from && d <= to).length,
      jobs: otherJobs(employee.jobs, i.month, { from, to }, i.answer, { from, to }), usualPay: i.usualPay(employee),
    }
  })
  // Without basic pay to go by, the days share it.
  return { parts: monthOf30(parts.some((p) => p.weight) ? parts : parts.map((p) => ({ ...p, weight: p.svDays })), i.days.whole ? i.days.calendar : 0), warnings: [] }
}
