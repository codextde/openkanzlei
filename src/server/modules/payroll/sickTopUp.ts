import { addDays, addMonths, endOfMonth, formatDate, type IsoDate } from '../../../core/dates.ts'
import { formatEuro, round } from '../../../core/money.ts'
import { certifiedNet } from '../../../core/payroll/calculate.ts'
import type { Entry } from '../../../core/payroll/lines.ts'
import { type MonthAbsence, type MonthDays, sickEnds } from '../../../core/payroll/month.ts'
import type { EmployeeRecord } from '../../../core/payroll/record.ts'
import { type Benefit, type SickTopUp, sickTopUp, topUpDays, topUpRule } from '../../../core/payroll/sickTopUp.ts'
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
  /** Lines with the Krankengeld (6031); more than one when it changes within the month. */
  entries: (Entry & { start?: IsoDate; end?: IsoDate | null })[]
  table: Tariff | undefined
}
/** First day of the month without pay. */
const firstUnpaid = (e: EmployeeRecord, month: string, absences: MonthAbsence[]): IsoDate =>
  [...sickEnds(e, absences)].flatMap(([id, unpaid]) => {
    const a = absences.find((x) => x.id === id)!
    const day = [a.start, unpaid, `${month}-01`].sort().at(-1)!
    return day <= a.end && day.startsWith(month) ? [day] : []
  }).sort()[0] ?? `${month}-01`
/** Each day counts with the rate that holds on it. */
function benefitsOf(entries: Input['entries'], count: number, from: IsoDate): Benefit[] {
  if (entries.length === 1) return [{ rate: entries[0]!.rate ?? 0, days: count }]
  const sorted = entries.toSorted((a, b) => (a.start ?? '').localeCompare(b.start ?? ''))
  const list: (Benefit & { entry: Entry })[] = []
  for (let n = 0; n < count; n++) {
    const day = addDays(from, n)
    const entry = sorted.findLast((x) => (x.start ?? '') <= day && (!x.end || x.end >= day)) ?? sorted.find((x) => (x.start ?? '') > day) ?? sorted.at(-1)!
    const last = list.at(-1)
    if (last?.entry === entry) last.days += 1
    else list.push({ entry, rate: entry.rate ?? 0, days: 1 })
  }
  return list.map(({ rate, days }) => ({ rate, days }))
}
export function sickPayTopUp({ person, e, month, days, absences, entries, table }: Input): { topUp: SickTopUp | null; warnings: string[] } {
  const sick = days.states.sickPay?.calendar ?? 0
  const rule = topUpRule(table)
  const [entry] = entries as [Input['entries'][number]]
  const claim = topUpDays(e, month, absences, rule)
  const count = Math.min(entry.quantity ?? (table?.agreement ? claim.days : sick), sick)
  const warnings: string[] = []
  const say = (text: string) => void warnings.push(`Krankengeldzuschuss: ${text}`)
  if (!count) {
    if (sick) say(`Für diesen Monat besteht nach der Beschäftigungszeit seit ${formatDate(e.start)} kein Anspruch. Zählen frühere Zeiten mit, bitte die Tage beim Posten eintragen.`)
    return { topUp: null, warnings }
  }
  const slip = person.slip(month, 0, { full: true, agreed: true, paid: () => true, lines: goesOn })
  const result = sickTopUp({ benefits: benefitsOf(entries, count, claim.from ?? firstUnpaid(e, month, absences)), until: entry.quantity === null && table?.agreement ? claim.until : null, net: certifiedNet({ ...e, privateHealth: 0 }, slip), gross: sumLines(slip.lines, goesOn), calendar: days.calendar })
  if (claim.until && claim.until < endOfMonth(`${month}-01`) && entry.quantity === null && count < sick) say(`Der Anspruch endet am ${formatDate(claim.until)}.`)
  if (rule === 'training') say('Auszubildende erhalten ihn nur nach einem anerkannten Arbeitsunfall oder einer Berufskrankheit (§ 12 Abs. 3 TVAöD, § 13 TVA-L). Bitte prüfen.')
  if (e.privateHealth) say('Bei privat Versicherten zählt das Krankengeld, das ihnen gesetzlich versichert zustünde. Bitte prüfen.')
  const start = [...sickEnds(e, absences)].flatMap(([id, end]) => (absences.some((a) => a.id === id && a.start <= days.to && a.end >= days.from) ? [addDays(end, -42)] : [])).sort()[0]
  const before = start ? [1, 2, 3].map((n) => addMonths(`${start.slice(0, 7)}-01`, -n).slice(0, 7)) : []
  const varying = round(before.reduce((n, m) => n + sumLines(person.known.get(m)?.slip.lines ?? [], (l) => /^12\d\d$/.test(l.nr)), 0) / 3)
  if (varying) say(`Vor der Krankheit gab es Zeitzuschläge, im Schnitt ${formatEuro(varying)} im Monat. Sie gehören zum Entgelt nach § 21 und sind hier nicht enthalten. Bitte prüfen.`)
  return { topUp: { ...result, cost: entry.cost, text: entry.text }, warnings }
}
