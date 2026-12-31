import { addDays, addMonths, endOfMonth, type IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'
import type { Group, Proof } from './disabilityNoticeKinds.ts'
import { retirementPhase } from './partialRetirement.ts'
import { weekHours } from './kinds.ts'
import type { EmployeeRecord } from './record.ts'

export * from './disabilityNoticeKinds.ts'

/**
 * Counting for the yearly notice of employers (§§ 156 to 160, 163 SGB IX) after the Erläuterungen zum Anzeigeverfahren 2026 of the Bundesagentur
 * für Arbeit and the Schnittstellenbeschreibung IW-Elan 2026 (01.09.2026), both from iw-elan.de, read on 29.12.2026.
 */

export interface Workplace {
  /** training: column 2 of the form, except: column 3, job: column 4, none: no workplace at all. */
  column: 'job' | 'training' | 'except' | 'none'
  /** Places the person fills in this month, and the group for the list; null: nobody the notice counts. */
  units: number
  group: Group | null
  /** Arbeitszeit of the interface: 1 from 18 hours, 2 approved, 3 partial retirement or part-time training, 4 not counted, 5 applied for. */
  time: 1 | 2 | 3 | 4 | 5
}

/** Longest job that is not a workplace: eight weeks (§ 156 Abs. 3). */
const isShort = (e: EmployeeRecord) => {
  if (e.kind === 'casual') return true
  const last = e.limitedUntil ?? (e.kind === 'shortterm' ? e.end : null)
  return last !== null && last < addDays(e.start, 56)
}

function groupOf(e: EmployeeRecord, p: Proof, first: IsoDate): Group | null {
  if (p.group === 'BS1') return 'BS1'
  if (!e.disability || (e.disability.degree < 50 && !e.disability.equal)) return null
  const severe = e.disability.degree >= 50
  if (p.group === 'SBWF2' || p.group === 'GLWF2' || p.group === 'SBBA2' || p.group === 'GLBA2') {
    if (first < addMonths(e.start, 24)) return p.group
  } else if (p.group) return p.group
  if (e.kind === 'trainee') return severe ? 'SBA2' : 'GLA2'
  if (!p.group && p.trainingEnd && p.trainingEnd < endOfMonth(first) && first <= addMonths(p.trainingEnd, 12)) return severe ? 'SBAF2' : 'GLAF2'
  return severe ? 'SB1' : 'GL1'
}

/** One person in the month that begins with `first`. */
export function workplace(e: EmployeeRecord, p: Proof, first: IsoDate): Workplace {
  const last = endOfMonth(first)
  if (e.kind === 'owner' || e.kind === 'companyPension') return { column: 'none', units: 0, group: null, time: 4 }
  const phase = retirementPhase(e, first.slice(0, 7))
  const block = phase === 'work' || phase === 'leave'
  // The block model counts with the hours agreed before, in both phases; the continuous one with the hours worked.
  const hours = block ? e.partialRetirement!.hours : weekHours(e)
  const training = e.kind === 'trainee' || e.kind === 'intern'
  const less = hours < 18
  const byRetirement = phase === 'continuous' && less && e.partialRetirement!.hours >= 18
  const replaced = p.replaced !== null && p.replaced.from <= first && (!p.replaced.to || p.replaced.to >= last)

  const column = training ? 'training' : p.except !== 'no' || isShort(e) || less || replaced ? 'except' : 'job'
  const time = !less ? (replaced && !block ? 4 : 1) : byRetirement || e.kind === 'trainee' ? 3 : replaced && !block ? 4 : p.hours === 'approved' ? 2 : p.hours === 'applied' ? 5 : 4
  // Managing directors speak for the employer; whether one with a contract of employment counts is decided case by case.
  const group = p.except === 'none' || (p.except === 'no' && isShort(e)) || e.kind === 'director' ? null : groupOf(e, p, first)
  const valid = p.from !== null && p.from <= last && (p.group === 'BS1' || !e.disability?.until || e.disability.until >= first)
  const units = group && valid && time < 4 ? Number(/\d$/.exec(group)![0]) : 0
  return { column, units, group, time }
}

export interface Levy {
  /** Jobs on average of the months, cut to two decimals as the form wants it. */
  average: number
  /** 0: under 20 jobs, no duty; 1: under 40; 2: under 60; 3: from 60. */
  group: 0 | 1 | 2 | 3
  /** Sums of the year in months: places asked, filled and missing. */
  required: number
  filled: number
  missing: number
  /** Filled places on average, and from 60 jobs their share in percent. */
  averageFilled: number
  rate: number
  amount: Cents
  total: Cents
}
/** Amounts of a year as they stand in params.json, by share or by people. */
export interface LevyAmounts {
  pflichtquote: number
  monat: { ab3Unter5: Cents; ab2Unter3: Cents; ueber0Unter2: Cents; null: Cents }
  unter40: { unterEinem: Cents; null: Cents }
  unter60: { unterZwei: Cents; unterEinem: Cents; null: Cents }
}
const cut = (n: number) => Math.floor(n * 100 + 1e-9) / 100

/** Steps 2 to 7 of the form: with the sums of the year, not month by month. */
export function levy(months: { jobs: number; filled: number }[], p: LevyAmounts): Levy {
  const jobs = months.reduce((n, m) => n + m.jobs, 0)
  const filled = months.reduce((n, m) => n + m.filled, 0)
  const count = months.length || 1
  const [average, people] = [jobs / count, filled / count]
  const group = average < 20 ? 0 : average < 40 ? 1 : average < 60 ? 2 : 3
  const required = group === 3 ? Math.floor((jobs * p.pflichtquote + 50) / 100) : group * months.length
  const missing = Math.max(0, required - filled)
  const rate = jobs ? (filled / jobs) * 100 : 0
  const amount = !missing ? 0
    : group === 1 ? (people > 0 ? p.unter40.unterEinem : p.unter40.null)
    : group === 2 ? (people >= 1 ? p.unter60.unterZwei : people > 0 ? p.unter60.unterEinem : p.unter60.null)
    : rate >= 3 ? p.monat.ab3Unter5 : rate >= 2 ? p.monat.ab2Unter3 : rate > 0 ? p.monat.ueber0Unter2 : p.monat.null
  return { average: cut(average), group, required, filled, missing, averageFilled: cut(people), rate: cut(rate), amount, total: missing * amount }
}

/** Check digit of a Betriebsnummer: digits by 1 and 2 in turn, sum of the digits of the products modulo 10, or that plus 5. */
export function isCompanyNumber(text: string): boolean {
  if (!/^\d{8}$/.test(text)) return false
  const sum = [...text.slice(0, 7)].reduce((n, d, i) => n + [...String(Number(d) * (i % 2 ? 2 : 1))].reduce((s, x) => s + Number(x), 0), 0) % 10
  return Number(text[7]) === sum || Number(text[7]) === (sum + 5) % 10
}
