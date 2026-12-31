import { addDays, addMonths, endOfMonth, formatDate, formatMonth, type IsoDate, weekday } from '../dates.ts'
import { holidays, type Place } from '../tax/deadlines.ts'
import type { Finding } from './checks.ts'
import type { MonthAbsence, MonthDays } from './month.ts'
import type { EmployeeRecord } from './record.ts'

/** Transfer-Kurzarbeitergeld (§ 111 SGB III): people whose job is gone, in a unit of its own until they find another one. Rules: Fachliche Weisungen of the Bundesagentur für Arbeit of 04.05.2026. */
export type Transfer = NonNullable<EmployeeRecord['transfer']>
/** § 111 Abs. 1 Satz 2 SGB III. */
const MONTHS = 12
/** Last day a period can have. */
export const lastDay = (start: IsoDate): IsoDate => addDays(addMonths(start, MONTHS), -1)
/** The claim begins on the day after a profiling that came late (§ 111 Abs. 4 Satz 2 SGB III). */
const claimStart = (t: Pick<Transfer, 'start' | 'profiled'>): IsoDate => (t.profiled && t.profiled >= t.start ? addDays(t.profiled, 1) : t.start)
export const coversMonth = (t: Pick<Transfer, 'start' | 'end'>, month: string): boolean => t.start <= endOfMonth(`${month}-01`) && t.end >= `${month}-01`

export interface TransferMonth {
  /** Planned hours of the month that are lost; public holidays, leave and other paid time off stay with the employer. */
  hours: number
  /** Of these on days of an illness, with the holidays among them that are paid at the level of the benefit. */
  sick: number
  /** Hours of public holidays paid at the level of the benefit (§ 2 Abs. 2 EFZG). */
  held: number
  /** Lost hours of an illness from the time before: they belong to the health insurer (§ 47b Abs. 4 SGB V). */
  before: number
}
export function transferMonth(e: Pick<EmployeeRecord, 'transfer' | 'week'>, month: string, days: Pick<MonthDays, 'workDates' | 'paidDates'>, absences: MonthAbsence[], place: Place): TransferMonth | null {
  const t = e.transfer
  if (!t || !coversMonth(t, month)) return null
  const free = new Set(holidays(Number(month.slice(0, 4)), place).map((h) => h.date))
  const result: TransferMonth = { hours: 0, sick: 0, held: 0, before: 0 }
  for (const day of days.workDates.filter((d) => d >= claimStart(t) && d <= t.end && days.paidDates.has(d))) {
    const away = absences.filter((a) => a.start <= day && a.end >= day)
    if (away.some((a) => a.kind !== 'sick')) continue
    const hours = e.week[weekday(day) - 1]!
    const benefit = t.holidays === 'benefit'
    if (away.length && (!free.has(day) || benefit)) result.sick += hours
    if (free.has(day)) {
      if (benefit) result.held += hours
      continue
    }
    result.hours += hours
    if (away.some((a) => a.start < t.start)) result.before += hours
  }
  return result
}

/** The month for the payroll: hours somebody has entered count instead. */
export function transferLoss(e: EmployeeRecord, month: string, days: MonthDays, absences: MonthAbsence[], place: Place, entries: { nr: string; quantity: number | null }[]): { lost: TransferMonth | null; warnings: string[] } {
  const own = transferMonth(e, month, days, absences, place)
  const entered = (nr: string) => entries.filter((m) => m.nr === nr)
  if (!own || entered('6006').length) return { lost: null, warnings: own || !entered('6006').length ? [] : ['Transfer-Kurzarbeitergeld: Die Zeit in der Transfergesellschaft fehlt beim Mitarbeiter.'] }
  const worked = entries.filter((m) => m.nr === '1010').reduce((n, m) => n + (m.quantity ?? 0), 0)
  const insurer = entered('6002').reduce((n, m) => n + (m.quantity ?? 0), 0)
  return {
    lost: { ...own, hours: Math.max(0, own.hours - insurer), sick: Math.max(0, own.sick - insurer) },
    warnings: [
      ...(worked && e.payKind === 'hourly' && own.hours > insurer ? [`Transfer-Kurzarbeitergeld: ${worked.toLocaleString('de-DE')} Arbeitsstunden sind erfasst, trotzdem zählen alle Stunden des Monats als ausgefallen. Bitte die Ausfallstunden selbst mit der Lohnart 6006 erfassen.`] : []),
      ...(own.before && !insurer && /^[19]/.test(e.contributionGroup) ? [`Krank seit der Zeit vor dem Übergang: Diese Stunden zahlt die Krankenkasse. Bitte ${own.before.toLocaleString('de-DE')} Stunden mit der Lohnart 6002 erfassen (§ 47b Abs. 4 SGB V).`] : []),
    ],
  }
}

/** What a person needs before the change (§ 111 Abs. 4 SGB III). */
export function transferFindings(e: EmployeeRecord): Finding[] {
  const t = e.transfer
  if (!t) return []
  const list: Finding[] = []
  const say = (level: 'stop' | 'hint', text: string) => void list.push({ level, field: 'transfer', text: `Transfer-Kurzarbeitergeld: ${text}` })
  if (t.end < t.start) say('stop', 'Das Ende liegt vor dem Beginn.')
  if (t.end > lastDay(t.start)) say('stop', `Höchstens zwölf Monate sind möglich, hier bis zum ${formatDate(lastDay(t.start))} (§ 111 Abs. 1 SGB III).`)
  if (e.contributionGroup[2] !== '1') say('stop', 'Es gibt es nur mit voller Arbeitslosenversicherung, an dritter Stelle der Beitragsgruppen steht dann die 1.')
  if (['119', '120'].includes(e.personGroup)) say('stop', 'Wer eine volle Altersrente bekommt, hat keinen Anspruch.')
  if (!t.registered) say('hint', 'Der Tag der Arbeitsuchendmeldung fehlt. Sie muss vor dem Übergang erfolgt sein.')
  else if (t.registered > t.start) say('stop', 'Die Arbeitsuchendmeldung liegt nach dem Übergang. Dann gibt es keinen Anspruch (§ 111 Abs. 4 SGB III).')
  if (!t.profiled) say('hint', 'Das Profiling fehlt. Ohne diese Maßnahme gibt es keinen Anspruch.')
  else if (t.profiled > addMonths(t.start, 1)) say('stop', 'Das Profiling lässt sich nur innerhalb eines Monats nach dem Übergang nachholen (§ 111 Abs. 4 SGB III).')
  else if (t.profiled >= t.start) say('hint', `Das Profiling kam nach dem Übergang. Anspruch besteht erst ab dem ${formatDate(claimStart(t))}, die Tage davor rechnet das Programm als bezahlte Arbeit.`)
  if (e.pensionFund > 0 && e.start === t.start) say('hint', 'Eine Befreiung von der Rentenversicherung aus der früheren Beschäftigung gilt in der Transfergesellschaft nicht weiter. Bitte die neue Befreiung prüfen.')
  return list
}

/** Who came later than the unit began, or leaves it before it ends, in a month (Kug 208). */
export function transferChange(e: Pick<EmployeeRecord, 'start' | 'end' | 'transfer'>, unit: { start: IsoDate; end: IsoDate }, month: string): { entered: IsoDate | null; left: IsoDate | null } {
  if (!e.transfer) return { entered: null, left: null }
  const from = e.transfer.start > e.start ? e.transfer.start : e.start
  const to = e.end && e.end < e.transfer.end ? e.end : e.transfer.end
  return { entered: from > unit.start && from.startsWith(month) ? from : null, left: to < unit.end && to.startsWith(month) ? to : null }
}

/** What the firm has to have for the unit: days of the steps, and how the quality is assured. */
export interface TransferConditions {
  /** Betriebsänderung agreed on, with Interessenausgleich and Sozialplan. */
  agreed: IsoDate | null
  /** Advice by the Agentur für Arbeit. */
  advised: IsoDate | null
  /** The notice has arrived at the Agentur für Arbeit. */
  reported: IsoDate | null
  /** The third party that runs the unit is licensed until this day (§ 178 SGB III). */
  licensedUntil: IsoDate | null
  /** The firm runs the unit itself and has a system of quality. */
  quality: boolean
  /** The final report has gone to the Agentur für Arbeit. */
  finished: IsoDate | null
}
export const noConditions: TransferConditions = { agreed: null, advised: null, reported: null, licensedUntil: null, quality: false, finished: null }

export interface TransferCheck {
  key: string
  label: string
  state: 'done' | 'open' | 'failed'
  note: string | null
}
/** The conditions of § 111 SGB III as a list, with what is still missing on a day. */
export function transferChecks(unit: { start: IsoDate; end: IsoDate; conditions: TransferConditions }, people: { name: string; transfer: Transfer | null }[], day: IsoDate): TransferCheck[] {
  const { agreed, advised, reported, licensedUntil, quality, finished } = unit.conditions
  const check = (key: string, label: string, state: TransferCheck['state'], note: string | null = null): TransferCheck => ({ key, label, state, note })
  const dated = (key: string, label: string, date: IsoDate | null, failed: string | null = null) => check(key, label, failed ? 'failed' : date ? 'done' : 'open', failed ?? (date ? formatDate(date) : 'Der Tag fehlt.'))
  const missing = (key: string, label: string, fits: (t: Transfer) => boolean) => {
    const names = people.filter((p) => !p.transfer || !fits(p.transfer)).map((p) => p.name)
    return check(key, label, people.length && !names.length ? 'done' : 'open', names.length ? `Es fehlt: ${names.join('; ')}` : people.length ? null : 'Noch ist niemand zugeordnet.')
  }
  const final = addMonths(unit.end, 1)
  return [
    dated('advised', 'Beratung durch die Agentur für Arbeit vor der Entscheidung über Interessenausgleich und Sozialplan', advised, advised && agreed && advised > agreed ? `Die Beratung am ${formatDate(advised)} kam nach der Einigung am ${formatDate(agreed)}.` : null),
    dated('agreed', 'Einigung über die Betriebsänderung und die Transfergesellschaft', agreed),
    dated('reported', 'Anzeige über den Arbeitsausfall bei der Agentur für Arbeit', reported, reported && reported.slice(0, 7) > unit.start.slice(0, 7) ? `Eingegangen am ${formatDate(reported)}: Geld gibt es erst ab ${formatMonth(reported.slice(0, 7))} (§ 99 Abs. 2 SGB III).` : null),
    quality && !licensedUntil ? check('quality', 'Eigenes System zur Sicherung der Qualität', 'done') : licensedUntil && licensedUntil >= unit.end ? check('quality', 'Zulassung des Trägers der Transfergesellschaft (§ 178 SGB III)', 'done', `Gilt bis ${formatDate(licensedUntil)}`) : dated('quality', 'Zulassung des Trägers der Transfergesellschaft (§ 178 SGB III)', licensedUntil, licensedUntil && `Sie gilt nur bis ${formatDate(licensedUntil)}, die Transfergesellschaft läuft bis ${formatDate(unit.end)}.`),
    missing('registered', 'Alle vor dem Übergang arbeitsuchend gemeldet', (t) => t.registered !== null && t.registered <= t.start),
    missing('profiled', 'Alle mit Profiling', (t) => t.profiled !== null && t.profiled <= addMonths(t.start, 1)),
    finished ? check('report', 'Abschlussbericht an die Agentur für Arbeit', 'done', `Abgegeben am ${formatDate(finished)}`) : check('report', 'Abschlussbericht an die Agentur für Arbeit', 'open', `${day > final ? 'Er war fällig bis' : 'Fällig bis'} ${formatDate(final)}`),
  ]
}
