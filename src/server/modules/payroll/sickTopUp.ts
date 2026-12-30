import { addDays, addMonths, endOfMonth, formatDate } from '../../../core/dates.ts'
import { formatEuro, round } from '../../../core/money.ts'
import { certifiedNet } from '../../../core/payroll/calculate.ts'
import type { Entry } from '../../../core/payroll/lines.ts'
import { type MonthAbsence, type MonthDays, sickEnds } from '../../../core/payroll/month.ts'
import type { EmployeeRecord } from '../../../core/payroll/record.ts'
import { type SickTopUp, sickTopUp, topUpDays, topUpRule } from '../../../core/payroll/sickTopUp.ts'
import { type PayLine, sumLines } from '../../../core/payroll/slip.ts'
import type { Tariff } from '../../../core/payroll/tariff.ts'
import type { Case } from './compute.ts'

/** Pay that goes on under § 21 TVöD: no overtime, no performance pay, no yearly bonus, nothing in kind. */
export const goesOn = (l: PayLine) => l.kind === 'earning' && l.tax !== 'sonstig' && l.sv !== 'einmal' && !/^(11[012]0|1440|5\d{3}|60\d\d)$/.test(l.nr)

interface Input {
  person: Case
  e: EmployeeRecord
  month: string
  days: MonthDays
  absences: MonthAbsence[]
  entry: Entry
  table: Tariff | undefined
}
export function sickPayTopUp({ person, e, month, days, absences, entry, table }: Input): { topUp: SickTopUp | null; warnings: string[] } {
  const sick = days.states.sickPay?.calendar ?? 0
  const rule = topUpRule(table)
  const claim = topUpDays(e, month, absences, rule)
  const count = Math.min(entry.quantity ?? (table?.agreement ? claim.days : sick), sick)
  const warnings: string[] = []
  const say = (text: string) => void warnings.push(`Krankengeldzuschuss: ${text}`)
  if (!count) {
    if (sick) say(`Für diesen Monat besteht nach der Beschäftigungszeit seit ${formatDate(e.start)} kein Anspruch. Zählen frühere Zeiten mit, bitte die Tage beim Posten eintragen.`)
    return { topUp: null, warnings }
  }
  const slip = person.slip(month, 0, { full: true, agreed: true, paid: () => true, lines: goesOn })
  const result = sickTopUp({ days: count, until: entry.quantity === null && table?.agreement ? claim.until : null, net: certifiedNet({ ...e, privateHealth: 0 }, slip), gross: sumLines(slip.lines, goesOn), benefit: entry.rate ?? 0, calendar: days.calendar })
  if (claim.until && claim.until < endOfMonth(`${month}-01`) && entry.quantity === null && count < sick) say(`Der Anspruch endet am ${formatDate(claim.until)}.`)
  if (rule === 'training') say('Auszubildende erhalten ihn nur nach einem anerkannten Arbeitsunfall oder einer Berufskrankheit (§ 12 Abs. 3 TVAöD, § 13 TVA-L). Bitte prüfen.')
  if (e.privateHealth) say('Bei privat Versicherten zählt das Krankengeld, das ihnen gesetzlich versichert zustünde. Bitte prüfen.')
  const start = [...sickEnds(e, absences)].flatMap(([id, end]) => (absences.some((a) => a.id === id && a.start <= days.to && a.end >= days.from) ? [addDays(end, -42)] : [])).sort()[0]
  const before = start ? [1, 2, 3].map((n) => addMonths(`${start.slice(0, 7)}-01`, -n).slice(0, 7)) : []
  const varying = round(before.reduce((n, m) => n + sumLines(person.known.get(m)?.slip.lines ?? [], (l) => /^12\d\d$/.test(l.nr)), 0) / 3)
  if (varying) say(`Vor der Krankheit gab es Zeitzuschläge, im Schnitt ${formatEuro(varying)} im Monat. Sie gehören zum Entgelt nach § 21 und sind hier nicht enthalten. Bitte prüfen.`)
  return { topUp: { ...result, cost: entry.cost, text: entry.text }, warnings }
}
