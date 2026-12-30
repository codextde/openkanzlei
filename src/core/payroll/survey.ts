import keys from '../../data/formats/staaten.json' with { type: 'json' }
import { endOfMonth } from '../dates.ts'
import { type Cents, round } from '../money.ts'
import { retirementPhase } from './partialRetirement.ts'
import { weekHours } from './kinds.ts'
import type { EmployeeRecord } from './record.ts'
import { inGross, isConversion, type PayLine, type Slip, sumLines } from './slip.ts'

/**
 * Verdiensterhebung (EVAS 62361, StatistikID 0689): Liefervereinbarung version 4 and Fachliche Spezifikation version 8, both of 27.10.2026,
 * from erhebungsdatenbank.estatistik.de, read on 29.12.2026.
 */
/** Personengruppen that are not reported. */
const unasked = ['104', '107', '108', '111', '112', '123', '127']

export interface SurveyValues {
  hours: number
  overtime: number
  gross: Cents
  once: Cents
  overtimePay: Cents
  surcharges: Cents
  conversion: Cents
}
/** One slip paid in the month; `before`: what it replaces. */
export interface SurveySlip {
  month: string
  slip: Slip
  before: Slip | null
}

const cents2 = (n: number) => round(n, 2)
const quantities = (s: Slip, test: (nr: string) => boolean) => s.lines.reduce((n, l) => (l.unit === 'hour' && test(l.nr) ? n + (l.quantity ?? 0) : n), 0)
const basic = (nr: string) => /^(10[1-8]\d|1500)$/.test(nr)
const isOvertime = (nr: string) => nr === '1100' || nr === '1120'

/** Weekly hours behind a fixed monthly pay, less the lost ones of short-time work; half of them in partial retirement, like the pay. */
export function paidWeek(e: EmployeeRecord, s: Slip): number {
  if (e.payKind === 'hourly') return 0
  const week = retirementPhase(e, s.month) ? e.partialRetirement!.hours / 2 : weekHours(e)
  const lost = quantities(s, (nr) => /^600[012]$/.test(nr))
  return week * (s.days.hours ? Math.max(0, 1 - lost / s.days.hours) : 1)
}
const contractHours = (e: EmployeeRecord, s: Slip) => paidWeek(e, s) * 4.345
/** Hours that are paid one by one. */
export const hourlyPaid = (s: Slip) => quantities(s, basic)
/** Paid by the employer only to be refunded: the supplement to the maternity benefit (U2). */
const refunded = (l: PayLine) => l.nr === '6020'

function valuesOf(s: Slip) {
  const overtime = quantities(s, isOvertime)
  // Only the surcharge is paid: it stands with the other surcharges.
  const extra = sumLines(s.lines, (l) => l.nr === '1110')
  return {
    hourly: quantities(s, basic), overtime, gross: s.gross - sumLines(s.lines, refunded), once: sumLines(s.lines, (l) => inGross(l) && !refunded(l) && (l.tax === 'sonstig' || l.sv === 'einmal' || l.nr === '6010')),
    overtimePay: sumLines(s.lines, (l) => isOvertime(l.nr)) + (overtime ? extra : 0), surcharges: sumLines(s.lines, (l) => /^12[0-6]\d$/.test(l.nr)) + (overtime ? 0 : extra), conversion: sumLines(s.lines, isConversion),
  }
}

/** Why a person is not part of the survey this month; null: the person is. */
export function leftOut(e: EmployeeRecord, month: string, slips: SurveySlip[]): string | null {
  if (e.kind === 'companyPension') return 'Betriebsrente'
  if (unasked.includes(e.personGroup)) return `Personengruppe ${e.personGroup} wird nicht erhoben`
  const now = slips.find((s) => s.month === month)?.slip
  if (!now) return 'Keine Abrechnung im Monat'
  if (now.days.from > `${month}-01` || now.days.to < endOfMonth(`${month}-01`)) return 'Kein voller Monat: Eintritt oder Austritt'
  if (now.days.paidWorkdays < now.days.workdays) return 'Tage ohne Entgelt im Monat'
  if (contractHours(e, now) + quantities(now, basic) <= 0) return 'Keine bezahlten Stunden'
  return null
}

/** What was settled in a month: corrections with their amount, their hours only when they are new. */
export function surveyValues(record: (month: string) => EmployeeRecord, slips: SurveySlip[]): SurveyValues {
  const sum: SurveyValues = { hours: 0, overtime: 0, gross: 0, once: 0, overtimePay: 0, surcharges: 0, conversion: 0 }
  for (const { month, slip, before } of slips) {
    const [now, old] = [valuesOf(slip), before && valuesOf(before)]
    sum.hours += now.hourly - (old?.hourly ?? 0) + (before ? 0 : contractHours(record(month), slip))
    for (const k of ['overtime', 'gross', 'once', 'overtimePay', 'surcharges', 'conversion'] as const) sum[k] += now[k] - (old?.[k] ?? 0)
  }
  return { ...sum, hours: cents2(sum.hours), overtime: cents2(sum.overtime) }
}

const sexKeys = { m: '1', w: '2', d: '3', x: '4' } as const
/** Amtlicher Staatsangehörigkeitsschlüssel, three digits. */
export const nationality = (iso: string): string | undefined => (keys.codes as Record<string, string>)[iso]
const isActivityKey = (key: string | null) => /^\d{5}[12349][1234569][12][1234]$/.test(key ?? '')

export function surveyGaps(e: EmployeeRecord, v: SurveyValues): string[] {
  const gaps: string[] = []
  if (!e.birthDate) gaps.push('Geburtsdatum')
  if (!nationality(e.nationality)) gaps.push('Staatsangehörigkeit')
  if (e.personGroup && !isActivityKey(e.activityKey)) gaps.push('Tätigkeitsschlüssel mit neun Stellen')
  if ((v.overtime > 0) !== (v.overtimePay > 0) && v.overtime >= 0 && v.overtimePay >= 0) gaps.push(v.overtime ? 'Betrag zu den Überstunden' : 'Stunden zu den Überstunden')
  return gaps
}

const mmyyyy = (d: string | null) => (d ? d.slice(5, 7) + d.slice(0, 4) : '')
const decimal = (n: number) => n.toFixed(2).replace('.', ',')
const euro = (c: Cents) => decimal(c / 100)
export interface SurveyMonthFlags {
  merger: boolean
  shortTime: boolean
  seasonal: boolean
  strike: boolean
  other: boolean
  note: string | null
}
/** People without social insurance, like managing directors with shares, are reported as group 900 with their occupation. */
export const personRow = (number: number, e: EmployeeRecord, v: SurveyValues): string[] => [
  'P', String(number), sexKeys[e.sex], mmyyyy(e.birthDate), nationality(e.nationality) ?? '', mmyyyy(e.start), e.personGroup || '900', e.personGroup ? (e.activityKey ?? '') : '', e.personGroup ? '' : isActivityKey(e.activityKey) ? e.activityKey! : '999999999',
  decimal(v.hours), decimal(v.overtime), euro(v.gross), euro(v.once), euro(v.overtimePay), euro(v.surcharges), euro(v.conversion),
]
export const businessRow = (agreement: number, f: SurveyMonthFlags): string[] => ['B', String(agreement), ...[f.merger, f.shortTime, f.seasonal, f.strike, f.other].map((x) => (x ? '1' : '0')), (f.note ?? '').replace(/"/g, '').replace(/\s+/g, ' ').replace(/;\s*/g, ', ').slice(0, 250)]
/** Columns of the file, for the Datenzuordnung in CORE. */
export const surveyColumns = {
  P: ['BerichtseinheitID', 'Satzart', 'Personalnummer', 'Geschlecht', 'Geburtsdatum', 'Staatsangehoerigkeit', 'Eintrittsdatum', 'Personengruppe', 'Taetigkeitsschluessel', 'Berufsschluessel', 'Arbeitsstundenbezahlt', 'Ueberstundenbezahlt', 'MverdienstGesamt', 'MverdienstDavonSonstBez', 'MverdienstDavonUeberstd', 'MverdienstDavonZuschlaege', 'MverdienstDavonEntgeltumwandlung'],
  B: ['BerichtseinheitID', 'Satzart', 'Tarifbindung', 'Fusion_Aufspaltung', 'KonjunkturellKurz', 'SaisonalKurz', 'Streik', 'SonstigeGruende', 'Bemerkungen'],
} as const
