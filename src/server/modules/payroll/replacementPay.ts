import { endOfMonth, type IsoDate } from '../../../core/dates.ts'
import { round } from '../../../core/money.ts'
import { certifiedNet } from '../../../core/payroll/calculate.ts'
import type { Entry } from '../../../core/payroll/lines.ts'
import { BENEFIT } from '../../../core/payroll/maternity.ts'
import type { MonthDays } from '../../../core/payroll/month.ts'
import type { EmployeeRecord } from '../../../core/payroll/record.ts'
import { replacementPay, SMALL } from '../../../core/payroll/replacement.ts'
import { type PayLine, sumLines } from '../../../core/payroll/slip.ts'
import type { Case } from './compute.ts'

interface Input {
  person: Case
  e: EmployeeRecord
  month: string
  days: MonthDays
  lines: PayLine[]
  entries: (Entry & { start?: IsoDate; end?: IsoDate | null })[]
  /** The top-up worked out from the net pay stays below it by itself. */
  topUp: number
}
/** Payments of the employer on days with Krankengeld, Mutterschaftsgeld, Elterngeld and the like, against the net pay (§ 23c SGB IV). */
export function replacementOf({ person, e, month, days, lines, entries, topUp }: Input): ReturnType<typeof replacementPay> | null {
  const count = days.benefits.length
  if (!count || !e.personGroup || e.contributionGroup === '0000') return null
  // Whoever lowers a benefit in kind by hand has taken out the days already.
  const cut = new Set(entries.filter((m) => (m.amount ?? 0) < 0).map((m) => m.nr))
  const inKind = round((sumLines(lines, (l) => l.sv === 'laufend' && !cut.has(l.nr) && (l.kind === 'benefit' || l.nr === '5000' || (l.kind === 'earning' && days.svDays === 0 && !/^1[0-2]/.test(l.nr)))) * count) / days.calendar)
  const typed = sumLines(lines, (l) => l.nr === '6030') - topUp
  if (inKind + typed <= 0) return null
  const paid = inKind + typed + topUp
  const [whole, part] = [count === days.calendar && days.whole, (n: number, of: number) => round((n * of) / 30)]
  const protectedDays = days.maternity.calendar
  const ill = count - protectedDays
  const entered = (nr: string) => entries.filter((x) => x.nr === nr && (!x.start || x.start <= endOfMonth(`${month}-01`))).at(-1)
  const rate = entered('6032')?.rate ?? null
  const certified = entered('6033')?.amount ?? null
  const benefit = ill && rate === null ? null : (rate ?? 0) * (whole && !protectedDays ? 30 : ill) + (protectedDays ? BENEFIT * protectedDays + sumLines(lines, (l) => l.nr === '6020') : 0)
  // The comparison needs the net pay of a full month: only when it can matter.
  const net = paid <= SMALL ? 0 : part(certified ?? certifiedNet(e, person.slip(month, 0, { paid: () => true, full: true, agreed: true, lines: (l) => l.sv !== 'einmal' && l.tax !== 'sonstig' })), whole ? 30 : count)
  return replacementPay({ days: count, paid, inKind, net, benefit, names: days.benefitNames, sure: !(e.contributionGroup[0] === '0' && e.privateHealth > 0 && days.states.sickPay) })
}
