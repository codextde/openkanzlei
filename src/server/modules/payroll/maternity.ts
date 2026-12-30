import { addDays, addMonths, daysInMonth, diffDays, endOfMonth, formatMonth, type IsoDate } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { certifiedNet } from '../../../core/payroll/calculate.ts'
import { countsForMaternity, dailyNet, type PayBase, type ReferenceMonth, type Subsidy } from '../../../core/payroll/maternity.ts'
import { type MonthAbsence, monthDays } from '../../../core/payroll/month.ts'
import { type Job, weekHours } from '../../../core/payroll/record.ts'
import { type PayLine, type Slip, sumLines } from '../../../core/payroll/slip.ts'
import type { Case, Fiction } from './compute.ts'

const excused = (a: MonthAbsence) => a.kind !== 'unexcused'
const regular = (l: PayLine) => (l.kind === 'earning' || l.kind === 'benefit') && countsForMaternity(l)

/** Net pay of another job: as entered; a Minijob has no deductions, with pension insurance those of the employee. */
const netOf = (j: Job): Cents | null => j.net ?? (/^[60][05]/.test(j.contributionGroup) && !j.contributionGroup.startsWith('0000') ? j.pay : j.contributionGroup.startsWith('61') ? j.pay - Math.round(j.pay * 0.036) : null)

/** The protection may be entered in parts, before and after the birth. */
export function protectionStart(absences: MonthAbsence[], day: IsoDate): IsoDate {
  const list = absences.filter((a) => a.kind === 'maternity' && a.start <= day).sort((a, b) => b.start.localeCompare(a.start))
  return list.reduce((start, a) => (a.start < start && a.end >= addDays(start, -1) ? a.start : start), day)
}

/** The last three settled months before a day. Those without any pay do not count, unless days were missed without excuse. */
export function referenceMonths(person: Case, absences: MonthAbsence[], start: IsoDate): string[] {
  const counts = ([m, { slip }]: [string, { slip: Slip }]) => sumLines(slip.lines, regular) > 0 || Boolean(monthDays(person.record(m), m, absences).states.unexcused)
  return [...person.known].filter(([m]) => m < start.slice(0, 7)).sort(([a], [b]) => b.localeCompare(a)).filter(counts).slice(0, 3).map(([m]) => m)
}

/** Net pay without one-time pay and short-time work, at the pay of a day. `paid`: absences that do not lower it. */
export function referenceNet(person: Case, month: string, level: IsoDate, other: Fiction = {}): { slip: Slip; net: Cents } {
  const slip = person.slip(month, 0, { full: true, level, lines: countsForMaternity, ...other })
  // Premiums of a private insurance are no deduction by law, other than those in § 23c Abs. 1 SGB IV.
  return { slip, net: certifiedNet({ ...person.record(month), privateHealth: 0 }, slip) - sumLines(slip.lines, (l) => l.nr === '5220') }
}

interface Input {
  person: Case
  absences: MonthAbsence[]
  month: string
  /** Protected days of the month, and the days in it from which other pay is agreed. */
  from: IsoDate
  to: IsoDate
  days: number
  changes: IsoDate[]
}
export function maternitySubsidy({ person, absences, month, from, to, days, changes }: Input): Subsidy | null {
  const start = protectionStart(absences, from)
  const months = referenceMonths(person, absences, start)
  const e = person.record(month)
  const warnings: string[] = []
  const benefits = new Set<string>()

  const daily = (level: IsoDate): Cents | null => {
    const now = person.recordOn(level)
    const base: PayBase = now.payKind === 'hourly' ? 'hourly' : now.salary > 0 ? 'monthly' : 'varying'
    const figures = (m: string, other: Fiction): ReferenceMonth => {
      const { slip, net } = referenceNet(person, m, level, other)
      for (const l of slip.lines) if (l.kind === 'benefit') benefits.add(l.nr)
      const d = monthDays(person.record(m), m, absences)
      const hours = (test: (l: PayLine) => boolean) => slip.lines.reduce((n, l) => (l.kind === 'earning' && l.unit === 'hour' && l.percent === 100 && test(l) ? n + (l.quantity ?? 0) : n), 0)
      return { net, days: d.calendar, total: daysInMonth(Number(m.slice(0, 4)), Number(m.slice(5))), off: d.unpaidDays - (d.states.unexcused?.calendar ?? 0), hours: hours(() => true), missed: d.states.unexcused?.hours ?? 0, overtime: hours((l) => l.nr === '1100') }
    }
    if (months.length) return dailyNet(base, weekHours(now), months.map((m) => figures(m, { paid: excused })))
    // Nothing settled yet: the agreed pay (example 49 of the circular).
    if (base === 'varying' || (base === 'hourly' && !weekHours(now))) return null
    return dailyNet(base, weekHours(now), [{ ...figures(start.slice(0, 7), { paid: () => true, agreed: true }), missed: 0 }])
  }

  const cuts = [from, ...changes]
  const parts = cuts.map((day, n) => ({ from: day, days: diffDays(day, cuts[n + 1] ?? addDays(to, 1)), daily: daily(day) }))
  if (parts.some((p) => p.daily === null)) return null
  // Protected days with a gap in between.
  parts.at(-1)!.days -= diffDays(from, to) + 1 - days

  const first = [...person.known.keys()].sort()[0]
  if (!months.length) warnings.push('Zuschuss zum Mutterschaftsgeld: Vor der Schutzfrist ist hier kein Monat abgerechnet. Gerechnet ist mit dem vereinbarten Entgelt, bitte prüfen.')
  else if (months.length < 3 && first && e.start < `${first}-01`) warnings.push(`Zuschuss zum Mutterschaftsgeld: Vor der Schutzfrist ${months.length === 1 ? 'ist hier nur ein Monat' : 'sind hier nur zwei Monate'} abgerechnet. Bitte mit den Abrechnungen davor vergleichen.`)
  const jobs = (e.jobs ?? []).filter((j) => j.start <= to && (!j.end || j.end >= from))
  const nets = jobs.map(netOf)
  if (nets.includes(null) || (e.otherJobs && !jobs.length)) warnings.push('Zuschuss zum Mutterschaftsgeld: Bei mehreren Arbeitgebern teilen sich die 13,00 € am Tag nach dem Nettoentgelt auf (§ 20 Abs. 2 MuSchG). Bitte bei den weiteren Beschäftigungen das Netto im Monat eintragen, bis dahin zählen sie nicht mit.')
  const others = Math.round(nets.reduce((n: number, net) => n + (net ?? 0), 0) / 30)
  if (e.commuter) warnings.push('Zuschuss zum Mutterschaftsgeld: Wer im Ausland wohnt und den Zuschuss dort versteuert, bei dem zählen nur die Beiträge zur Sozialversicherung als Abzug, sonst auch die deutschen Steuern (§ 20 Abs. 4 MuSchG). Bitte prüfen.')
  const before = months.length ? person.recordOn(endOfMonth(`${addMonths(`${months.at(-1)!}-01`, -1).slice(0, 7)}-01`)) : e
  if (person.recordOn(to).salary < before.salary && person.recordOn(to).payKind === before.payKind) warnings.push('Zuschuss zum Mutterschaftsgeld: Das Entgelt ist gesunken. Nach Teilzeit in der Elternzeit zählt das höhere Entgelt davor (§ 21 Abs. 2 Nr. 3 MuSchG), bitte prüfen.')
  return { parts: parts.map((p) => ({ ...p, daily: p.daily! })), others, how: months.length ? `Durchschnitt aus ${[...months].reverse().map(formatMonth).join(', ')} ohne Einmalzahlungen und unverschuldete Ausfälle (§ 21 MuSchG)` : 'Aus dem vereinbarten Entgelt (§ 21 MuSchG)', warnings, benefits: [...benefits] }
}
