import { addDays, diffDays, endOfMonth, formatDate, type IsoDate, weekday } from '../dates.ts'
import { type Cents, formatEuro, round } from '../money.ts'
import { type InsurerAnswer, isMini, otherJobs, splitJobs } from './jobs.ts'
import { type MonthDays, monthDays } from './month.ts'
import { type InsurerRates, yearParams } from './params.ts'
import type { EmployeeRecord, Job } from './record.ts'
import type { MonthPart } from './security.ts'
import type { PayLine } from './slip.ts'
import { anteiligeBbg, type ByBranch, byBranch, type SvParams } from './sv.ts'
import type { WageTax } from './tax.ts'

/**
 * Unständig Beschäftigte: jobs of less than a week, by their nature or agreed in advance (§ 27 Abs. 3 Nr. 1 SGB III, § 232 SGB V, § 163 Abs. 1 SGB VI, § 57 SGB XI).
 * Joint circular of the insurers of 21 November 2018. Every job is an employment of its own, with its own days, tax and notice.
 */
export const isCasual = (e: Pick<EmployeeRecord, 'kind'>): boolean => e.kind === 'casual'
/** A week of insurance has seven days in a row, from the first day of the job. */
export const CASUAL_DAYS = 6

/** Days of a job with its hours. */
export interface CasualDays {
  from: IsoDate
  to: IsoDate
  hours: number
}
export interface Span {
  from: IsoDate
  to: IsoDate
}

/** The keys and the kind of employment belong together. */
export function casualProblem(e: Pick<EmployeeRecord, 'kind' | 'personGroup'>): string | null {
  const group = /^11[78]$/.test(e.personGroup)
  if (group && !isCasual(e)) return `Die Personengruppe ${e.personGroup} ist für unständig Beschäftigte. Bitte zuerst als Art der Beschäftigung „Unständig beschäftigt“ wählen.`
  return isCasual(e) && !group && e.personGroup !== '110' ? `Zu einer unständigen Beschäftigung gehört Personengruppe 118 (berufsmäßig) oder 117 (nicht berufsmäßig), in Monaten bis zur Minijob-Grenze 110. Eingetragen ist ${e.personGroup || 'keine'}.` : null
}

/** Working days in a row are one job, whoever entered them one by one. */
export function joinJobs(rows: Span[]): Span[] {
  const jobs: Span[] = []
  for (const { from, to } of [...rows].sort((a, b) => a.from.localeCompare(b.from))) {
    const last = jobs.at(-1)
    if (last && from <= addDays(last.to, 1)) last.to = to > last.to ? to : last.to
    else jobs.push({ from, to })
  }
  return jobs
}
const length = (s: Span) => diffDays(s.from, s.to) + 1

/** The month of somebody who works by the job: only the days of the jobs count. */
export function casualDays(e: EmployeeRecord, month: string, rows: CasualDays[]): MonthDays {
  const jobs = joinJobs(rows)
  const inside = (day: IsoDate) => jobs.some((j) => j.from <= day && j.to >= day)
  const d = monthDays({ start: e.start, end: e.end, week: e.week }, month, [], inside)
  const days = jobs.reduce((n, j) => n + length(j), 0)
  const hours = rows.reduce((n, r) => n + r.hours, 0)
  return { ...d, from: jobs[0]?.from ?? d.from, to: jobs.at(-1)?.to ?? d.to, whole: false, calendar: days, taxDays: days, svDays: days, minimumDays: days, workdays: days, paidWorkdays: days, hours, paidHours: hours, paidDates: new Set(d.insured.map((x) => x.date)) }
}

export interface CasualPart extends Pick<MonthPart, 'employee' | 'span' | 'svDays'> {
  casual?: { answer: InsurerAnswer | null }
}
/** Every job of a month is settled and documented apart. */
export function casualParts(i: { month: string; rows: Span[]; lines: PayLine[]; record: (day: IsoDate) => EmployeeRecord; answer: InsurerAnswer | null; ratesOf: (e: EmployeeRecord) => InsurerRates | null; u1: (e: EmployeeRecord) => number | null }): MonthPart[] | null {
  const jobs = joinJobs(i.rows)
  if (!jobs.length) return null
  const parts = jobs.map((span): MonthPart => {
    const employee = i.record(span.to)
    const svDays = length(span)
    const weight = i.lines.reduce((n, l) => (l.period && l.period.from >= span.from && l.period.to <= span.to && l.kind === 'earning' ? n + l.amount : n), 0)
    return { from: span.from, to: span.to, span, employee, svDays, minimumDays: svDays, insurer: i.ratesOf(employee), u1: i.u1(employee), jobs: null, usualPay: 0, compensated: 0, benefitDays: 0, weight, casual: { answer: i.answer } }
  })
  return parts.some((p) => p.weight) ? parts : parts.map((p) => ({ ...p, weight: p.svDays }))
}

/** What the rules for these jobs make of the pay of one of them. */
export interface CasualShare {
  /** Contributable regular pay. */
  base: ByBranch
  /** Days the ceilings stand for in the year: a month counts once, whatever the number of its jobs. */
  days: ByBranch
  elsewhere: { kv: Cents; pv: Cents; rvAlv: Cents }
  usualPay: Cents
  /** Pay of all jobs of the month, which the formulas of the Übergangsbereich take; null: those of a part of a month. */
  total: Cents | null
  /** Parts of a monthly premium: private insurance, professional scheme. */
  premium: { health: number; fund: number }
  how: { kv: string[]; rv: string[] }
}
/** Jobs elsewhere in this month. One of less than a week is casual too: its pay is that of the job, its ceiling that of the month. Any other has the ceiling of its days (circular, 3.2.2.2). */
function elsewhereIn(jobs: Job[] | undefined, month: string): { pay: Cents; days: number; pension: boolean }[] {
  const [first, last] = [`${month}-01`, endOfMonth(`${month}-01`)]
  return (jobs ?? []).filter((j) => j.start <= last && (!j.end || j.end >= first) && j.contributionGroup !== '0000' && !isMini(j)).map((j) => {
    const [from, to] = [j.start > first ? j.start : first, j.end && j.end < last ? j.end : last]
    const days = length({ from, to })
    const pension = /[13]/.test(j.contributionGroup[1]!)
    if (j.end && length({ from: j.start, to: j.end }) <= CASUAL_DAYS) return { pay: round((j.pay * days) / length({ from: j.start, to: j.end })), days: 30, pension }
    return from === first && to === last ? { pay: j.pay, days: 30, pension } : { pay: round((j.pay * days) / 30), days, pension }
  })
}
/** The ceiling of the whole month for all jobs together: above it each counts by its proportion (§ 232 Abs. 3 SGB V, § 163 Abs. 1 Satz 3 SGB VI). Rounded as one sum, so that no cent is lost. */
function shareMonth(pay: Cents[], others: { pay: Cents; days: number }[], yearly: Cents, reported: Cents | null) {
  const ceiling = anteiligeBbg(yearly, 30)
  const mine = pay.map((x) => Math.min(x, ceiling))
  const own = mine.reduce((n, x) => n + x, 0)
  const total = Math.max(own, reported ?? own + others.reduce((n, j) => n + Math.min(j.pay, anteiligeBbg(yearly, j.days)), 0))
  let [seen, given] = [0, 0]
  const base = mine.map((x) => {
    seen += x
    const until = total > ceiling ? round((seen * ceiling) / total) : seen
    const part = until - given
    given = until
    return part
  })
  return { mine, base, total, ceiling, elsewhere: Math.min(total, ceiling) - given }
}
export function casualShares(parts: CasualPart[], pay: Cents[], month: string, p: SvParams): CasualShare[] {
  const answer = parts.find((x) => x.casual)?.casual?.answer ?? null
  const others = elsewhereIn(parts.at(-1)!.employee.jobs, month)
  const byMonth = parts.map((x) => x.employee.personGroup !== '117')
  const main = pay.filter((_, n) => byMonth[n])
  const rv = shareMonth(pay, others.filter((j) => j.pension), p.bbgRvAlvJahr, answer?.totalRv ?? null)
  const [kv, pv] = [p.bbgKvJahr, p.bbgPvJahr].map((yearly) => shareMonth(main, others, yearly, answer?.totalKv ?? null)) as [ReturnType<typeof shareMonth>, ReturnType<typeof shareMonth>]
  const all = pay.reduce((n, x) => n + x, 0)
  const total = Math.max(all, answer?.totalRv ?? all + others.reduce((n, j) => n + j.pay, 0))
  const text = (s: typeof rv, at: number, law: string) => [
    `Unständige Beschäftigung: Die Grenze des ganzen Monats von ${formatEuro(s.ceiling)} gilt, gleich wie viele Tage gearbeitet wurde (${law})`,
    ...(s.total > s.ceiling ? [`Alle Beschäftigungen des Monats zusammen ${formatEuro(s.total)}: Hier zählen ${formatEuro(s.mine[at]!)} × ${formatEuro(s.ceiling)} ÷ ${formatEuro(s.total)} = ${formatEuro(s.base[at]!)}`] : []),
  ]
  return parts.map((x, n): CasualShare => {
    const share = total ? pay[n]! / total : x.svDays / 30
    const [at, whole] = [byMonth.slice(0, n).filter(Boolean).length, n ? 0 : 30]
    const pension = { rv: text(rv, n, '§ 163 Abs. 1 SGB VI') }
    if (byMonth[n]) {
      const days = at ? 0 : 30
      return {
        base: { kv: kv.base[at]!, pv: pv.base[at]!, rvAlv: rv.base[n]! }, days: byBranch((k) => (k === 'kv' || k === 'pv' ? days : whole)), elsewhere: { kv: at ? 0 : kv.elsewhere, pv: at ? 0 : pv.elsewhere, rvAlv: n ? 0 : rv.elsewhere },
        usualPay: total, total, premium: { health: share, fund: share }, how: { kv: text(kv, at, '§ 232 Abs. 1 SGB V, § 57 Abs. 1 SGB XI'), ...pension },
      }
    }
    // Not by profession: only the pension insurance has the ceiling of the month, the others that of the days, shared with jobs at the same time (§ 22 Abs. 2 SGB IV).
    const own = splitJobs(otherJobs(x.employee.jobs, month, x.span, null, x.span) ?? { list: [], mini: 0, frame: x.svDays, answer: null }, pay[n]!, x.svDays, p)
    return {
      base: byBranch((k) => (k === 'kv' ? own.kv.base : k === 'pv' ? own.pv.base : k === 'alv' ? own.rvAlv.base : rv.base[n]!)), days: byBranch((k) => (k === 'rvAlv' ? whole : x.svDays)), elsewhere: { kv: own.kv.elsewhere, pv: own.pv.elsewhere, rvAlv: n ? 0 : rv.elsewhere },
      usualPay: round((pay[n]! * 30) / x.svDays), total: null, premium: { health: x.svDays / 30, fund: share }, how: { kv: own.how.kv, ...pension },
    }
  })
}
/** Yearly ceilings that give exactly these bases for the days of the job. */
export function casualLimits(p: SvParams, base: ByBranch, svDays: number): SvParams {
  const yearly = (n: Cents) => round((n * 360) / svDays)
  return { ...p, bbgKvJahr: yearly(base.kv), bbgPvJahr: yearly(base.pv), bbgRvAlvJahr: yearly(base.rvAlv), bbgAlvJahr: yearly(base.alv ?? base.rvAlv) }
}

/** The tax of each job by the table for its days, added up. */
export function sumTaxes(list: { span: Span; tax: WageTax }[]): WageTax {
  const add = (key: 'regular' | 'once') => list.reduce((n, { tax }) => ({ wage: n.wage + tax[key].wage, soli: n.soli + tax[key].soli, church: n.church + tax[key].church }), { wage: 0, soli: 0, church: 0 })
  const churches: WageTax['churches'] = []
  for (const part of list.flatMap(({ tax }) => tax.churches)) {
    const same = churches.find((c) => c.church === part.church)
    if (same) same.amount += part.amount
    else churches.push({ ...part })
  }
  const titled = (key: 'how' | 'howChurch') => list.flatMap(({ span, tax }) => (tax[key].length ? [`${spanText(span)}:`, ...tax[key]] : []))
  return { regular: add('regular'), once: add('once'), churches, how: titled('how'), howChurch: titled('howChurch') }
}
export const spanText = ({ from, to }: Span): string => (from === to ? formatDate(from) : `${formatDate(from)} bis ${formatDate(to)}`)

/** What the month of a casual worker cannot be settled with, and what is worth a look. `jobs`: those that touch the month, whole; `pay` is the pay of the month, `rows` its entries. */
export function casualFindings(e: EmployeeRecord, month: string, jobs: Span[], rows: (CasualDays & { pay: Cents })[], loose: boolean): { problems: string[]; warnings: string[] } {
  const p = yearParams(Number(month.slice(0, 4)))
  const [problems, warnings]: [string[], string[]] = [[], []]
  if (loose) problems.push('Stunden ohne Tage gibt es bei unständig Beschäftigten nicht. Bitte unter „Bewegungsdaten“, „Einsätze“ mit den Tagen erfassen.')
  for (const j of jobs) {
    if (length(j) > CASUAL_DAYS) problems.push(`${spanText(j)}: Zusammen sind das ${length(j)} Tage am Stück. Unständig ist nur eine Beschäftigung von weniger als einer Woche (§ 27 Abs. 3 Nr. 1 SGB III).`)
    else if ([1, 2, 3, 4, 5].every((day) => Array.from({ length: length(j) }, (_, n) => weekday(addDays(j.from, n))).includes(day))) warnings.push(`${spanText(j)}: Eine ganze Arbeitswoche von Montag bis Freitag ist bei einer Fünf-Tage-Woche keine unständige Beschäftigung.`)
    if (j.from < e.start || (e.end && j.to > e.end)) problems.push(`Der Einsatz ${spanText(j)} liegt nicht zwischen Eintritt und Austritt.`)
  }
  const pay = rows.reduce((n, r) => n + r.pay, 0)
  const limit = p.minijob.grenzeMonat
  if (rows.length && e.personGroup !== '110' && pay <= limit) warnings.push(`Der Lohn des Monats von ${formatEuro(pay)} liegt nicht über der Minijob-Grenze von ${formatEuro(limit)}. Dann ist die Beschäftigung kurzfristig (§ 8 Abs. 1 Nr. 2 SGB IV): Bitte für diesen Monat Personengruppe 110 und Beitragsgruppen 0000 eintragen, bei regelmäßiger Arbeit einen Minijob.`)
  if (rows.length && e.personGroup === '110' && pay > limit) warnings.push(`Der Lohn des Monats von ${formatEuro(pay)} liegt über der Minijob-Grenze von ${formatEuro(limit)}. Kurzfristig ist die Beschäftigung dann nur, wenn sie nicht berufsmäßig ist. Sonst gehört für diesen Monat Personengruppe 118 oder 117 hierher.`)
  if (e.taxMode === 'flat25') {
    // Averages of the whole job (§ 40a Abs. 1 and 4 EStG).
    const { jeArbeitstagMax: day, jeStundeMax: hour } = p.pauschalsteuer.kurzfristig
    for (const j of joinJobs(rows)) {
      const own = rows.filter((r) => r.from >= j.from && r.to <= j.to)
      const [sum, hours] = [own.reduce((n, r) => n + r.pay, 0), own.reduce((n, r) => n + r.hours, 0)]
      if (hours && sum / hours > hour) problems.push(`${spanText(j)}: ${formatEuro(round(sum / hours))} in der Stunde. Mit 25 % pauschal versteuern darf der Arbeitgeber höchstens ${formatEuro(hour)} in der Stunde (§ 40a Abs. 4 Nr. 1 EStG).`)
      else if (sum / length(j) > day) warnings.push(`${spanText(j)}: ${formatEuro(round(sum / length(j)))} am Tag. Über ${formatEuro(day)} ist die Pauschsteuer nur erlaubt, wenn die Arbeitskraft unvorhergesehen sofort gebraucht wurde (§ 40a Abs. 1 Satz 2 EStG).`)
    }
  } else if (e.taxMode !== 'elstam') problems.push('Unständig Beschäftigte werden nach ihren Steuermerkmalen versteuert oder mit 25 % pauschal.')
  return { problems, warnings }
}
