import data from '../../data/lohn/bauKug.json' with { type: 'json' }
import { addMonths, endOfMonth, monthsBetween } from '../dates.ts'
import type { Cents } from '../money.ts'
import { nextWorkday } from '../tax/deadlines.ts'
import type { State } from '../tax/est.ts'
import type { MonthDays } from './month.ts'
import type { EmployeeRecord } from './record.ts'
import type { Slip } from './slip.ts'

/** Figures of a person with short-time work, as the lists for the Agentur für Arbeit want them. */
export interface ShortTimeFigures {
  /** Soll-Entgelt and Ist-Entgelt, not rounded. */
  target: Cents
  actual: Cents
  /** Rechnerische Leistungssätze for both. */
  high: Cents
  low: Cents
  /** 1: 67 percent with a child, 2: 60 percent. */
  rate: 1 | 2
  taxClass: number
  factor: number | null
  /** Lost hours of the month the health insurer pays (§ 47b Abs. 4 SGB V). */
  sickHours?: number
  /** In a transfer company: lost hours on days of an illness. */
  sickLost?: number
}

/** 6000: Kurzarbeitergeld. 6001: Saison-Kurzarbeitergeld with the extra benefits of § 102 SGB III. 6006: Transfer-Kurzarbeitergeld, see transfer.ts. 6002: the same amount as sick pay. */
export const shortTimeKinds = { normal: 'Kurzarbeitergeld', seasonal: 'Saison-Kurzarbeitergeld', transfer: 'Transfer-Kurzarbeitergeld' } as const
export type ShortTimeKind = keyof typeof shortTimeKinds
const lines: Record<ShortTimeKind, string> = { normal: '6000', seasonal: '6001', transfer: '6006' }
export const forms = data.vordrucke

/** Last day for the claim of a month (§ 325 Abs. 3 SGB III); a weekend or holiday moves it to the next working day. */
export const claimDeadline = (month: string, state: string): string => nextWorkday(endOfMonth(addMonths(`${month}-01`, data.fristMonate)), state as State)
/** Longest duration in force in a month (§ 104 Abs. 1 SGB III and the regulations of § 109 Abs. 4). */
export const longestDuration = (month: string): number => data.bezugsdauer.filter((d) => d.ab <= month).at(-1)?.monate ?? 12

/** Months with short-time work since the period began; three months without it start a new one (§ 104 Abs. 2 and 3 SGB III). */
export function durationOf(months: string[]): { start: string; used: number } | null {
  let result: { start: string; used: number } | null = null
  let last = ''
  for (const month of [...new Set(months)].sort()) {
    if (!result || monthsBetween(`${last}-01`, `${month}-01`) > data.unterbrechungMonate) result = { start: month, used: 0 }
    result.used++
    last = month
  }
  return result
}

/** Why a month of short-time work needs a second look. */
export function shortTimeProblems(nr: string, month: string, e: Pick<EmployeeRecord, 'construction'>): string[] {
  const season = ['12', '01', '02', '03'].includes(month.slice(5))
  return [
    ...(nr === '6001' && !season ? ['Saison-Kurzarbeitergeld gibt es nur von Dezember bis März (§ 101 SGB III).'] : []),
    ...(nr === '6000' && season && e.construction?.staff === 'worker' ? ['In der Schlechtwetterzeit gilt am Bau das Saison-Kurzarbeitergeld, Lohnart 6001.'] : []),
  ]
}

/** Sick pay at the level of Kurzarbeitergeld is for people who were ill before the month began and still have their pay. */
export function sickAtKugProblems(e: Pick<EmployeeRecord, 'contributionGroup'>, days: Pick<MonthDays, 'from' | 'sick'>): string[] {
  const text = 'Krankengeld in Höhe des Kurzarbeitergelds (Lohnart 6002)'
  if (!/^[19]/.test(e.contributionGroup)) return [`${text} gibt es nur für gesetzlich Versicherte mit Anspruch auf Krankengeld.`]
  if (!days.sick.from) return [`${text}: In diesem Monat ist keine Krankheit mit Entgeltfortzahlung eingetragen.`]
  return days.sick.from > days.from ? [`${text}: Die Krankheit begann erst in einem Monat mit Kurzarbeit. Dann zahlt die Agentur für Arbeit, bitte Lohnart 6000, 6001 oder 6006 verwenden.`] : []
}

/** What a slip contributes to the claim. */
export interface ShortTimeRow {
  /** Lost hours paid by the Agentur. */
  hours: number
  benefit: Cents
  figures: ShortTimeFigures | null
  /** Hours and money of Mehraufwands- and Zuschuss-Wintergeld. */
  extra: { hours: number; amount: Cents }
  bonus: { hours: number; amount: Cents }
  /** Contributions the Agentur pays back with seasonal short-time work. */
  refund: Cents
}
export function shortTimeRow(slip: Slip, kind: ShortTimeKind): ShortTimeRow | null {
  const get = (nr: string) => {
    const list = slip.lines.filter((l) => l.nr === nr)
    return { hours: list.reduce((n, l) => n + (l.quantity ?? 0), 0), amount: list.reduce((n, l) => n + l.amount, 0), figures: list[0]?.shortTime ?? null }
  }
  const main = get(lines[kind])
  const none = { hours: 0, amount: 0 }
  const only = ({ hours, amount }: { hours: number; amount: Cents }) => ({ hours, amount })
  const [extra, bonus] = kind === 'seasonal' ? [only(get('1530')), only(get('1531'))] : [none, none]
  if (!main.hours && !main.amount && !extra.hours && !bonus.hours) return null
  return { hours: main.hours, benefit: main.amount, figures: main.figures, extra, bonus, refund: kind === 'seasonal' ? -get('5230').amount : 0 }
}
export const rowTotal = (r: ShortTimeRow): Cents => r.benefit + r.extra.amount + r.bonus.amount + r.refund

/** What the employer declares with a claim. */
export const declarations = (kind: ShortTimeKind): string[] => [
  `${shortTimeKinds[kind]}${kind === 'seasonal' ? ' und ergänzende Leistungen sind' : ' ist'} an die Berechtigten ausgezahlt und die Beiträge sind an die Einzugsstelle abgeführt, oder beides ist veranlasst. Nachzahlungen gehen unverzüglich weiter.`,
  ...(kind === 'transfer' ? ['Alle Personen der Liste haben vor dem Übergang an einer Maßnahme zur Feststellung ihrer Eingliederungsaussichten teilgenommen.'] : ['Erholungsurlaub und verwertbare Arbeitszeitguthaben sind vorrangig eingebracht, um die Kurzarbeit zu vermeiden.']),
  ...(kind === 'seasonal' ? ['Arbeitszeitguthaben sind in der Schlechtwetterzeit aufgelöst. Seit der letzten Schlechtwetterzeit wurden sie nur für verstetigten Monatslohn, Ausfall durch Witterung oder Qualifizierung verwendet.'] : []),
  `Die Liste enthält nur Personen mit Anspruch. Der Entgeltausfall beruht allein auf den Gründen, die zum Bezug berechtigen${kind === 'transfer' ? ': einem dauerhaften, unvermeidbaren Arbeitsausfall wegen einer Betriebsänderung' : ''}.`,
  'Die Auszahlung ist bargeldlos oder gegen Einzelquittung erfolgt. Bestreitet jemand die Auszahlung und ist sie nicht nachweisbar, ersetzt der Arbeitgeber der Agentur für Arbeit den Betrag.',
  'Zu Unrecht erhaltene Beträge sind zu erstatten, wenn die Prüfung der Arbeitszeit- und Lohnunterlagen das ergibt.',
  'Die Angaben sind nach bestem Wissen und sorgfältiger Prüfung gemacht. Die Abrechnungsliste ist Teil des Antrags.',
]
