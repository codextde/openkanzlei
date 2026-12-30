import { addMonths, daysInMonth, type IsoDate } from '../dates.ts'
import { type Cents, formatCents, formatEuro, percentOf, round } from '../money.ts'
import { type MonthAbsence, monthDays } from './month.ts'
import type { EmployeeRecord } from './record.ts'
import type { PayLine } from './slip.ts'

/** Jahressonderzahlung of the public service (§ 20 TVöD, § 20 TV-L). */

/** Pay of one month, with its paid calendar days. */
export interface PaidMonth {
  /** "2026-07" */
  month: string
  pay: Cents
  paid: number
  days: number
}

/** Average pay of July to September; with days without pay: pay of a day × 30.67 (Protokollerklärung). */
export function yearlyBase(months: PaidMonth[]): { amount: Cents; how: string } {
  const sum = months.reduce((n, m) => n + m.pay, 0)
  const paid = months.reduce((n, m) => n + m.paid, 0)
  if (months.length === 1) return { amount: sum, how: `Entgelt des vollen Monats ${formatEuro(sum)}` }
  if (months.every((m) => m.paid === m.days)) return { amount: round(sum / months.length), how: `Entgelt Juli bis September ${formatEuro(sum)} ÷ ${months.length}` }
  const daily = round(sum / paid)
  return { amount: round(daily * 30.67), how: `Entgelt Juli bis September ${formatEuro(sum)} ÷ ${paid} bezahlte Kalendertage = ${formatCents(daily)} € × 30,67` }
}

/** Overtime, performance pay and savings do not count for the average. */
const notCounted = new Set('1100 1110 1120 1300 1400 1410 1440 1450 5000 5110 6010 6030'.split(' '))
export const countsForYearly = (l: PayLine): boolean => l.kind === 'earning' && l.tax !== 'sonstig' && l.sv !== 'einmal' && !notCounted.has(l.nr)

type Job = Pick<EmployeeRecord, 'start' | 'end' | 'week' | 'children'>
/** Months of a year without any claim to pay. Maternity protection never counts, parental leave not in the year of the birth. */
export function missingMonths(e: Job, year: number, absences: MonthAbsence[], keep: (month: string) => boolean = () => false): { missing: number; parental: number } {
  const leave = absences.filter((a) => a.kind === 'parental' && e.children.some((c) => c.birthDate.startsWith(String(year)) && c.birthDate <= a.start))
  let missing = 0
  let parental = 0
  for (let m = `${year}-01`; m.startsWith(String(year)); m = addMonths(`${m}-01`, 1).slice(0, 7)) {
    const d = monthDays(e, m, absences)
    if (d.paidDates.size || d.maternity.calendar || keep(m)) continue
    if (d.calendar && leave.some((a) => a.start <= d.to && a.end >= d.from)) parental++
    else missing++
  }
  return { missing, parental }
}

export const yearlyAmount = (base: Cents, percent: number, missing: number): Cents => round((percentOf(base, percent) * (12 - missing)) / 12)

/** Months the average is taken from: July to September, or a single full month when they have fewer than 30 paid days. */
export function yearlyMonths(e: Pick<EmployeeRecord, 'start' | 'end' | 'week'>, year: number, absences: MonthAbsence[], lateAfter: IsoDate, of = ['07', '08', '09']): string[] {
  const days = (m: string) => monthDays(e, m, absences).paidDates.size
  const whole = (m: string) => days(m) === daysInMonth(Number(m.slice(0, 4)), Number(m.slice(5)))
  const three = of.map((m) => `${year}-${m}`)
  if (e.start <= lateAfter && three.reduce((n, m) => n + days(m), 0) >= 30) return three
  for (let m = three[2]!; m >= e.start.slice(0, 7); m = addMonths(`${m}-01`, -1).slice(0, 7)) if (whole(m)) return [m]
  return [`${year}-10`, `${year}-11`, `${year}-12`].filter(whole).slice(0, 1)
}
