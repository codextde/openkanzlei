import { type Cents, formatEuro, round } from '../../../core/money.ts'
import type { Compensation } from '../../../core/payroll/infection.ts'
import { absenceRules } from '../../../core/payroll/kinds.ts'
import type { Entry } from '../../../core/payroll/lines.ts'
import type { MonthDays } from '../../../core/payroll/month.ts'
import { line, type PayLine } from '../../../core/payroll/slip.ts'
import { standardWageType } from '../../../core/payroll/wagetypes.ts'
import type { Case, Fiction } from './compute.ts'

interface Input {
  person: Case
  month: string
  lateTaxable: Cents
  other: Fiction
  days: MonthDays
  entries: Entry[]
}
/** Quarantine and ban on work: the lost pay, and the net pay the employer pays instead for up to six weeks (§ 56 Abs. 2, 3 and 5 IfSG). */
export function compensationOf({ person, month, lateTaxable, other, days, entries }: Input): { pay: Compensation; line: PayLine | null } | null {
  const count = days.compensated.length
  if (!count || other.bare) return null
  const away = (['quarantine', 'workBan'] as const).reduce((n, k) => n + (days.states[k]?.calendar ?? 0), 0)
  const whole = person.slip(month, lateTaxable, { ...other, paid: (a) => absenceRules[a.kind] === 'state' || Boolean(other.paid?.(a)) })
  const cut = person.slip(month, lateTaxable, { ...other, bare: true })
  const typed = (nr: string) => entries.filter((m) => m.nr === nr && m.amount !== null).reduce<Cents | null>((n, m) => (n ?? 0) + m.amount!, null)
  const part = (n: Cents) => Math.max(0, round((n * count) / away))
  const gross = typed('6041') ?? part(whole.sv.regular - cut.sv.regular)
  const net = part(whole.net - cut.net)
  const how = [
    `Netto ohne die Fehlzeit ${formatEuro(whole.net)} weniger Netto des gekürzten Monats ${formatEuro(cut.net)}${away > count ? `, davon ${count} von ${away} Tagen` : ''} (§ 56 Abs. 3 IfSG)`,
    `Ausgefallener Lohn ${formatEuro(gross)} brutto, ${count} Tage. Die Behörde erstattet Entschädigung und Beiträge, der Antrag geht bis zwei Jahre nach dem Ende (§ 56 Abs. 11 IfSG)`,
  ]
  return { pay: { gross, levies: !days.states.workBan }, line: typed('6040') === null && net ? line(standardWageType('6040'), net, how, { quantity: count, unit: 'day' }) : null }
}
