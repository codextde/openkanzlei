import { addDays, addMonths, diffDays, type IsoDate, startOfMonth } from '../dates.ts'
import { type Cents, percentOf, round } from '../money.ts'
import { unpaidAbsences, weekHours } from './kinds.ts'
import type { EmployeeRecord } from './record.ts'

/** Collective pay tables. No tables in here: the browser works with the same functions. */

export type AgreementKey = 'vka' | 'bund' | 'tvl' | 'tvaoed' | 'tvaoed-pflege' | 'tval-a' | 'aerzte'
export interface TariffAllowance {
  name: string
  /** Missing or empty: every group. */
  groups?: string[]
  /** For a full-time job, or a percentage of the table amount. */
  amount?: Cents | null
  percent?: number | null
  amountByState?: Record<string, Cents>
}
export interface TariffVersion {
  from: IsoDate
  /** Last day the amounts are agreed for. */
  to?: IsoDate | null
  /** Paid under reserve: the law is not published yet. */
  pending?: boolean
  hours?: number | null
  /** By group: step 1, 2, … */
  amounts: Record<string, (Cents | null)[]>
  allowances?: TariffAllowance[]
  /** Least gain when somebody moves to a higher group. */
  guarantee?: { groups: string[]; amount: Cents }[]
}
export interface Tariff {
  id: string
  name: string
  /** Amounts for a month or for an hour. */
  unit: 'month' | 'hour'
  agreement: AgreementKey | null
  /** Trainees: the steps are the years of training. */
  training?: boolean
  /** Pay of civil servants (official.ts). */
  official?: boolean
  groups: string[]
  /** Months in step 1, 2, … before the next one; the first rule that names the group counts. */
  steps: { groups?: string[]; months: (number | null)[] }[]
  /** A step counts from the first of the month it is reached in, or of the following one. */
  stepFrom: 'month' | 'next'
  /** Step after moving to a higher group: the same one, the one with at least the old pay, or the first one with the old pay kept (§ 20 Abs. 4 TV-Ärzte/VKA). keep: the same one, also the first. */
  up: 'same' | 'amount' | 'first' | 'keep'
  upByAmount?: string[]
  /** Time in the step after moving to a higher group. */
  timeUp: 'restart' | 'keep'
  /** Weekly hours of a full-time job, when a version does not say it. */
  hours?: number | null
  hoursByState?: Record<string, number>
  versions: TariffVersion[]
  note?: string
  source?: { name: string; url: string }
}
/** Where an employee stands in a table. */
export type Place = NonNullable<EmployeeRecord['tariff']>
type Paid = Pick<EmployeeRecord, 'tariff' | 'week' | 'workState' | 'salary' | 'payKind'>

export const newPlace = (table: string, group: string, step: number, since: IsoDate): Place => ({ table, group, step, since, next: null, stopped: false, hours: null, guarantee: 0, fund: true, extraLevy: false })

export const versionAt = (t: Tariff, date: IsoDate): TariffVersion | undefined => t.versions.findLast((v) => v.from <= date)
export const fullHours = (t: Tariff, place: Place, date: IsoDate, state: string): number | null => place.hours ?? versionAt(t, date)?.hours ?? t.hours ?? t.hoursByState?.[state] ?? null
/** Full-time amount of a group and step. */
export const amountAt = (t: Tariff, place: Pick<Place, 'group' | 'step'>, date: IsoDate): Cents | null => versionAt(t, date)?.amounts[place.group]?.[place.step - 1] ?? null

const inGroups = (groups: string[] | undefined, group: string) => !groups?.length || groups.includes(group)
const share = (t: Tariff, e: Paid, date: IsoDate, state: string): number | null => {
  if (t.unit === 'hour') return 1
  const full = fullHours(t, e.tariff!, date, e.workState ?? state)
  return full ? weekHours(e) / full : null
}

/** Pay on a day, or null when the table does not say it. `state` is the client's. */
export function payOn(t: Tariff, e: Paid, date: IsoDate, state: string): Pick<EmployeeRecord, 'salary' | 'payKind'> | null {
  const amount = amountAt(t, e.tariff!, date)
  const part = share(t, e, date, state)
  return amount === null || part === null ? null : { salary: round(amount * part), payKind: t.unit === 'hour' ? 'hourly' : 'salary' }
}

export interface Allowance {
  nr: '1420' | '1430'
  name: string
  amount: Cents
}
/** Allowances of the table and the Garantiebetrag, each rounded by itself; for one hour when the table is by the hour. */
export function allowancesOn(t: Tariff, e: Paid, date: IsoDate, state: string): Allowance[] {
  const place = e.tariff!
  const amount = amountAt(t, place, date)
  const part = share(t, e, date, state)
  if (amount === null || part === null) return []
  const own = (versionAt(t, date)?.allowances ?? []).filter((a) => inGroups(a.groups, place.group)).map((a): Allowance => ({ nr: '1420', name: a.name, amount: round((a.amountByState?.[e.workState ?? state] ?? a.amount ?? percentOf(amount, a.percent ?? 0)) * part) }))
  return [...own, ...(place.guarantee ? [{ nr: '1430' as const, name: 'Garantiebetrag', amount: round(place.guarantee * part) }] : [])].filter((a) => a.amount)
}

/** Time that does not count for the next step. */
export interface StepBreak {
  from: IsoDate
  to: IsoDate
}
/** § 17 Abs. 3 TVöD and TV-L: maternity leave, 39 weeks of sickness and less than a month in a calendar year count like work. */
export function stepBreaks(agreement: AgreementKey | null, absences: { kind: string; start: IsoDate; end: IsoDate }[]): StepBreak[] {
  if (agreement !== 'vka' && agreement !== 'bund' && agreement !== 'tvl') return []
  const away = absences.flatMap((a) => {
    const from = a.kind === 'sick' ? addDays(a.start, 39 * 7) : a.start
    return (a.kind === 'sick' || (unpaidAbsences as readonly string[]).includes(a.kind)) && a.kind !== 'maternity' && from <= a.end ? [{ from, to: a.end }] : []
  }).sort((a, b) => a.from.localeCompare(b.from))
  const years = away.flatMap((b) => {
    const list: StepBreak[] = []
    for (let y = Number(b.from.slice(0, 4)); y <= Number(b.to.slice(0, 4)); y++) list.push({ from: b.from > `${y}-01-01` ? b.from : `${y}-01-01`, to: b.to < `${y}-12-31` ? b.to : `${y}-12-31` })
    return list
  })
  const days = (year: string) => years.filter((b) => b.from.startsWith(year)).reduce((n, b) => n + diffDays(b.from, b.to) + 1, 0)
  return years.filter((b) => days(b.from.slice(0, 4)) >= 30)
}
const later = (since: IsoDate, reached: IsoDate, breaks: StepBreak[]) =>
  breaks.reduce((day, b) => {
    const from = b.from > since ? b.from : since
    return b.to < from || from >= day ? day : addDays(day, diffDays(from, b.to) + 1)
  }, reached)

export interface NextStep {
  /** First day with the new pay. */
  from: IsoDate
  place: Place
}
export function nextStep(t: Tariff, place: Place, breaks: StepBreak[] = []): NextStep | null {
  const row = t.versions.at(-1)?.amounts[place.group]
  if (place.stopped || !row || row.slice(place.step).every((a) => a === null)) return null
  const months = t.steps.find((r) => inGroups(r.groups, place.group))?.months[place.step - 1]
  const reached = place.next ?? (months ? later(place.since, addMonths(place.since, months), breaks) : null)
  if (!reached) return null
  const first = startOfMonth(reached)
  return { from: t.stepFrom === 'month' || reached === first ? first : addMonths(first, 1), place: { ...place, step: place.step + 1, since: reached, next: null, guarantee: 0 } }
}

/** Another group from a day on, by the rules of the agreement. */
export function regroup(t: Tariff, place: Place, group: string, date: IsoDate): Place {
  const [from, to] = [t.groups.indexOf(place.group), t.groups.indexOf(group)]
  const base = { ...place, group, next: null, guarantee: 0 }
  const row = (g: string) => versionAt(t, date)?.amounts[g] ?? []
  const possible = (step: number) => Math.max(step, row(group).findIndex((a) => a !== null) + 1)
  if (t.up === 'first') return { ...base, step: 1, since: date, guarantee: to > from ? Math.max(0, (amountAt(t, place, date) ?? 0) - (row(group)[0] ?? 0)) : 0 }
  if (t.up === 'keep') return { ...base, step: Math.min(possible(place.step), row(group).length || 1) }
  if (to <= from) return { ...base, step: possible(place.step) }
  let step = Math.max(2, place.step)
  let gained = 0
  if (t.up === 'amount' || t.upByAmount?.includes(place.group)) {
    // Several groups at once: as if each move had happened by itself (§ 17 Abs. 4 Satz 1 TV-L).
    let at: Cents = amountAt(t, place, date) ?? 0
    step = place.step
    for (const g of t.groups.slice(from + 1, to + 1)) {
      const same = (row(g)[Math.max(2, step) - 1] ?? 0) - at
      const found = row(g).findIndex((a, i) => i >= 1 && a !== null && a >= at)
      step = found < 0 ? row(g).length : found + 1
      gained = (row(g)[step - 1] ?? 0) - at
      at += gained
      if (g === group) return finish(Math.min(guaranteeOf(t, group, date), Math.max(gained, same)))
    }
  }
  gained = (row(group)[step - 1] ?? 0) - (amountAt(t, place, date) ?? 0)
  return finish(guaranteeOf(t, group, date))

  function finish(least: Cents): Place {
    return { ...base, step: possible(step), since: t.timeUp === 'restart' ? date : place.since, guarantee: Math.max(0, least - gained) }
  }
}
const guaranteeOf = (t: Tariff, group: string, date: IsoDate): Cents => versionAt(t, date)?.guarantee?.find((g) => g.groups.includes(group))?.amount ?? 0

export const stepName = (t: Pick<Tariff, 'training'> | undefined, step: number): string => (t?.training ? `${step}. Ausbildungsjahr` : `Stufe ${step}`)

/** Why a place does not work, in a sentence. */
export function placeProblem(t: Tariff | undefined, place: Place): string | null {
  if (!t) return 'Diese Tariftabelle gibt es nicht.'
  const row = t.versions.at(-1)?.amounts[place.group]
  if (!row) return `Die Gruppe ${place.group} gibt es in „${t.name}“ nicht.`
  return t.versions.every((v) => v.amounts[place.group]?.[place.step - 1] == null) || row.slice(place.step - 1).every((a) => a === null) ? `In der Gruppe ${place.group} gibt es keine Stufe ${place.step}.` : null
}

interface Entry {
  validFrom: IsoDate
  patch: Partial<EmployeeRecord>
  note: string | null
}
/** Master data with the pay that follows from the table: new versions and steps become changes of their own. */
export function withPay<C extends Entry>(list: C[], tables: Tariff[], state: string, breaksOf: (t: Tariff) => StepBreak[] = () => []): (C & { derived?: true })[] {
  const result: (C & { derived?: true })[] = []
  let now = {} as EmployeeRecord
  list.forEach((c, n) => {
    now = { ...now, ...c.patch }
    const t = now.tariff && tables.find((x) => x.id === now.tariff!.table)
    if (!t) return void result.push(c)
    const until = list[n + 1]?.validFrom ?? '9999-12-31'
    const breaks = breaksOf(t)
    for (let day: IsoDate | null = c.validFrom; day; ) {
      let place: Place = now.tariff!
      for (let s = nextStep(t, place, breaks); s && s.from <= day; s = nextStep(t, place, breaks)) place = s.place
      // A step the new table no longer has: the time in the next one begins with the table.
      const row = versionAt(t, day)?.amounts[place.group]
      if (row && row[place.step - 1] === null && row.findIndex((a) => a !== null) >= place.step) place = { ...place, step: row.findIndex((a) => a !== null) + 1, since: versionAt(t, day)!.from, next: null }
      const pay = payOn(t, { ...now, tariff: place }, day, state)
      const patch: Partial<EmployeeRecord> = { ...(place === now.tariff ? {} : { tariff: place }), ...(pay && pay.salary !== now.salary ? { salary: pay.salary } : {}), ...(pay && pay.payKind !== now.payKind ? { payKind: pay.payKind } : {}) }
      if (day === c.validFrom) result.push({ ...c, patch: { ...c.patch, ...patch } })
      else result.push({ ...c, id: 0, validFrom: day, patch, note: patch.tariff ? `${stepName(t, place.step)} nach Tarif` : 'Neue Tariftabelle', derived: true })
      now = { ...now, ...patch }
      const coming = [nextStep(t, place, breaks)?.from, t.versions.find((v) => v.from > day!)?.from].filter((d): d is IsoDate => Boolean(d) && d! < until).sort()
      day = coming[0] ?? null
    }
  })
  return result
}
