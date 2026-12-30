import type { z } from 'zod'
import { addDays, addMonths, endOfMonth, formatDate, type IsoDate, makeDate, weekday } from '../dates.ts'
import type { zCommuter } from './record.ts'

/** People who live across the border and go home every day. */
export type Commuter = z.output<typeof zCommuter>
export const commuterCountries = { FR: 'Frankreich', CH: 'Schweiz', AT: 'Österreich' } as const
export type CommuterCountry = keyof typeof commuterCountries

interface Law {
  /** exempt: only the state of residence taxes the pay. cap: German tax up to 4.5 percent. */
  tax: 'exempt' | 'cap'
  article: string
  paper: string
  about: string
}
/** Read on 29.12.2026: gesetze-im-internet.de (KonsVerFRAV, KonsVerCHEV, law of 30.9.1993 on Art. 15a), BMF 20.12.2023 (BStBl 2024 I S. 201). */
export const commuterLaw: Record<CommuterCountry, Law> = {
  FR: { tax: 'exempt', article: 'Art. 13 Abs. 5 DBA Frankreich', paper: 'Freistellungsbescheinigung', about: 'Wohnung und Arbeitsort liegen im Grenzgebiet. Es zählen die Tage ohne Rückkehr und die Arbeitstage außerhalb der Grenzzone (§ 7 KonsVerFRAV).' },
  CH: { tax: 'cap', article: 'Art. 15a DBA Schweiz', paper: 'Ansässigkeitsbescheinigung', about: 'Es zählen die Tage, an denen die Arbeit die Rückkehr verhindert. Eintägige Dienstreisen in Drittstaaten zählen immer (§ 8 KonsVerCHEV).' },
  AT: { tax: 'exempt', article: 'Art. 15 Abs. 6 DBA Österreich', paper: 'Freistellungsbescheinigung', about: 'Hauptwohnsitz und üblicher Arbeitsort liegen in Grenznähe, Homeoffice schadet nicht. Es zählen die Arbeitstage außerhalb der Grenzzone (BMF 20.12.2023).' },
}
export const CAP = 4.5
const LIMIT = { FR: 45, CH: 60, AT: 45 } as const

export const newCommuter = (country: CommuterCountry): Commuter => ({ country, certificate: { received: false, office: null, issued: null, from: null, until: null }, years: [], note: null })

type Job = { start: IsoDate; end: IsoDate | null; week: number[] }
export interface CommuterCheck {
  limit: number
  away: number
  applies: boolean
  reasons: string[]
}

/** Days of the job in a year by the weekly pattern. */
function plannedDays(e: Job, from: IsoDate, to: IsoDate): number {
  let n = 0
  for (let d = from; d <= to; d = addDays(d, 1)) if (e.week[weekday(d) - 1]! > 0) n++
  return n
}
/** Whole months and, in what is left, whole weeks: five days and one day (FG München 15.3.2024, 8 K 883/23). */
function swissLimit(from: IsoDate, to: IsoDate): number {
  let months = 0
  while (addDays(addMonths(from, months + 1), -1) <= to) months++
  const rest = addMonths(from, months)
  let weeks = 0
  while (addDays(rest, 7 * weeks + 6) <= to) weeks++
  return Math.min(LIMIT.CH, months * 5 + weeks)
}

/** Does the rule for commuters hold with the days known for a year? */
export function commuterCheck(c: Commuter, e: Job, year: number): CommuterCheck {
  const [first, last] = [makeDate(year, 1, 1), makeDate(year, 12, 31)]
  const [from, to] = [e.start > first ? e.start : first, e.end && e.end < last ? e.end : last]
  const whole = from === first && to === last
  const entry = c.years.find((y) => y.year === year)
  const away = entry?.away ?? 0
  const perWeek = Math.min(5, e.week.filter((h) => h > 0).length)
  const reasons: string[] = []
  let limit: number
  if (c.country === 'CH') {
    const full = whole ? LIMIT.CH : swissLimit(from, to)
    limit = Math.floor((full * perWeek) / 5)
    if (!whole) reasons.push('Kein ganzes Jahr: fünf Tage je vollem Monat und ein Tag je voller Woche.')
    if (perWeek < 5) reasons.push(`Nur ${perWeek} Arbeitstage in der Woche: Die Grenze sinkt im gleichen Verhältnis (§ 9 Abs. 2 KonsVerCHEV).`)
  } else if (whole && (c.country === 'FR' || perWeek === 5)) limit = LIMIT[c.country]
  else {
    const work = entry?.work ?? plannedDays(e, from, to)
    limit = Math.min(LIMIT[c.country], Math.floor(work / 5))
    reasons.push(`20 % von ${work} Arbeitstagen, höchstens ${LIMIT[c.country]}${entry?.work == null ? '. Die Arbeitstage sind aus dem Wochenplan geschätzt, bitte ohne Urlaub und Feiertage eintragen' : ''}.`)
  }
  const applies = away <= limit
  return { limit, away, applies, reasons: [`${year}: ${away} Tage eingetragen, ${applies ? 'erlaubt sind' : 'mehr als die erlaubten'} ${limit}.`, ...reasons, commuterLaw[c.country].about] }
}

const covers = (c: Commuter, first: IsoDate, last: IsoDate) => c.certificate.received && (!c.certificate.from || c.certificate.from <= last) && (!c.certificate.until || c.certificate.until >= first)

/** What the rule does to the tax of a month; null: full German tax. */
export function commuterTax(c: Commuter | null, e: Job, month: string): 'exempt' | 'cap' | null {
  if (!c || !covers(c, `${month}-01`, endOfMonth(`${month}-01`)) || !commuterCheck(c, e, Number(month.slice(0, 4))).applies) return null
  return commuterLaw[c.country].tax
}

/** Reasons for full tax, and what has to be done for the year. */
export function commuterProblems(c: Commuter | null, e: Job, month: string): string[] {
  if (!c) return []
  const { paper } = commuterLaw[c.country]
  const name = `Grenzgänger ${commuterCountries[c.country]}`
  const check = commuterCheck(c, e, Number(month.slice(0, 4)))
  if (!check.applies) return [`${name}: ${check.away} Tage ohne Rückkehr oder außerhalb der Grenzzone sind mehr als ${check.limit}. Der Lohn wird für das ganze Jahr voll versteuert.${c.country === 'CH' ? ' Die Tage sind auf dem amtlichen Vordruck zu bescheinigen (§ 10 KonsVerCHEV).' : ''}`]
  if (!c.certificate.received) return [`${name}: Die ${paper} fehlt. Bis dahin wird der Lohn voll versteuert.`]
  if (!covers(c, `${month}-01`, endOfMonth(`${month}-01`))) return [`${name}: Die ${paper} gilt nicht für diesen Monat${c.certificate.until ? `, sie endet am ${formatDate(c.certificate.until)}` : ''}. Der Lohn wird voll versteuert.`]
  return []
}

/** First day a change touches: the whole year of changed days, or the time of the paper. */
export function commuterFrom(before: Commuter | null | undefined, after: Commuter | null | undefined, start: IsoDate): IsoDate {
  const rest = (c: Commuter | null | undefined) => JSON.stringify(c ? [c.country, c.certificate] : null)
  if (rest(before) !== rest(after)) {
    const from = [before, after].flatMap((c) => (c ? [c.certificate.from ?? start] : [])).sort()[0]
    return from && from > start ? from : start
  }
  const years = (c: Commuter | null | undefined) => new Set((c?.years ?? []).map((y) => JSON.stringify(y)))
  const [old, now] = [years(before), years(after)]
  const changed = [...[...old].filter((y) => !now.has(y)), ...[...now].filter((y) => !old.has(y))].map((y) => (JSON.parse(y) as { year: number }).year).sort()[0]
  return changed && `${changed}-01-01` > start ? `${changed}-01-01` : start
}
