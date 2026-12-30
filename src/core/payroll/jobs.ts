import { addDays, diffDays, endOfMonth, type IsoDate } from '../dates.ts'
import { type Cents, formatEuro, round } from '../money.ts'
import type { Job } from './record.ts'
import { ceilingTimes, insuredIn, type Slip, type YearState } from './slip.ts'
import { anteiligeBbg, type Branch, type ByBranch, byBranch, inBranch, type SvParams } from './sv.ts'

/** Several insured jobs at the same time: joint principles of the insurers of 12 November 2014 on § 22 Abs. 2 SGB IV. */

/** What the health insurer reported back for a month; it replaces the statement of the employee. */
export interface InsurerAnswer {
  /** Pay from all jobs, each up to the ceiling: health and care, pension and unemployment. */
  totalKv: Cents | null
  totalRv: Cents | null
  /** Part of our one-time pay that is contributable. */
  onceKv: Cents | null
  onceRv: Cents | null
  /** One-time pay of the other employers in this month, as the employee says. */
  otherOnce: Cents
  /** SV days of all jobs together; missing: the program counts them. */
  days?: number | null
}
export interface OtherJobs {
  list: { pay: Cents; full: Cents; pension: boolean; unemployment?: boolean }[]
  /** Pay of a Minijob elsewhere that is insured in the pension insurance. */
  mini: Cents
  /** SV days any of the jobs covers. */
  frame: number
  answer: InsurerAnswer | null
}

export const isMini = (j: Pick<Job, 'contributionGroup'>) => /^[60]5|^61/.test(j.contributionGroup)
/** The other jobs of a month, or of a period of it, next to the days of this one. */
export function otherJobs(jobs: Job[] | undefined, month: string, own: { from: IsoDate; to: IsoDate }, answer: InsurerAnswer | null = null, period = { from: `${month}-01`, to: endOfMonth(`${month}-01`) }): OtherJobs | null {
  const { from: first, to: last } = period
  const wholeMonth = first.endsWith('-01') && last === endOfMonth(first)
  const here = (jobs ?? []).filter((j) => j.start <= last && (!j.end || j.end >= first) && j.contributionGroup !== '0000')
  if (!here.length && !answer) return null
  const part = here.map((j) => {
    const [from, to] = [j.start > first ? j.start : first, j.end && j.end < last ? j.end : last]
    const whole = wholeMonth && from === first && to === last
    return { j, from, to, pay: whole ? j.pay : round((j.pay * (diffDays(from, to) + 1)) / 30) }
  })
  const insured = part.filter(({ j }) => !isMini(j))
  const from = insured.reduce((d, p) => (p.from < d ? p.from : d), own.from)
  const to = insured.reduce((d, p) => (p.to > d ? p.to : d), own.to)
  return {
    list: insured.map(({ j, pay }) => ({ pay, full: j.pay, pension: /[13]/.test(j.contributionGroup[1]!), unemployment: /[12]/.test(j.contributionGroup[2]!) })),
    mini: part.filter(({ j }) => j.contributionGroup.startsWith('61')).reduce((n, p) => n + p.pay, 0),
    frame: wholeMonth && answer?.days ? answer.days : wholeMonth && from === first && addDays(to, 1) > last ? 30 : diffDays(from, to) + 1, answer,
  }
}

export interface Share {
  /** Contributable here and in the other jobs. */
  base: Cents
  elsewhere: Cents
  /** Pay of all jobs, each up to the ceiling. */
  total: Cents
}
/** Regular pay: when all jobs together are above the ceiling, each counts by its proportion. */
export function shareRegular(own: Cents, other: Cents, ceiling: Cents, reported: Cents | null = null): Share {
  const mine = Math.min(own, ceiling)
  const total = Math.max(mine, reported ?? mine + other)
  const base = total > ceiling ? round((mine * ceiling) / total) : mine
  return { base, elsewhere: Math.min(total, ceiling) - base, total }
}
/** One-time pay of several employers in the same month shares the room that is left. */
export function shareOnce(own: Cents, other: Cents, room: Cents): Cents {
  const [mine, theirs] = [Math.min(own, room), Math.min(other, room)]
  return mine + theirs > room ? round((mine * room) / (mine + theirs)) : mine
}

export interface Split {
  kv: Share
  pv: Share
  rvAlv: Share
  /** Yearly ceilings cut so that the regular pay of this job comes out at its share. */
  params: SvParams
  /** Pay elsewhere for the Übergangsbereich: of a whole month, and in this one. A second Minijob is not added in the unemployment insurance (§ 27 Abs. 2 SGB III). */
  regular: Cents
  now: Cents
  unemployment: { regular: Cents; now: Cents } | null
  how: { kv: string[]; rv: string[] }
}
export function splitJobs(o: OtherJobs, pay: Cents, svDays: number, p: SvParams): Split {
  const share = (yearly: Cents, list: OtherJobs['list'], reported: Cents | null) => {
    const ceiling = anteiligeBbg(yearly, o.frame)
    return { ...shareRegular(pay, list.reduce((n, j) => n + Math.min(j.pay, ceiling), 0), ceiling, reported), ceiling, yearly }
  }
  const pension = o.list.filter((j) => j.pension)
  const insured = o.list.filter((j) => j.unemployment !== false)
  const sum = (list: OtherJobs['list'], key: 'pay' | 'full') => list.reduce((n, j) => n + j[key], 0)
  const reported = o.answer?.totalRv ? Math.max(0, o.answer.totalRv - pay) : null
  const kv = share(p.bbgKvJahr, o.list, o.answer?.totalKv ?? null)
  const pv = share(p.bbgPvJahr, o.list, o.answer?.totalKv ?? null)
  const rvAlv = share(p.bbgRvAlvJahr, pension, o.answer?.totalRv ?? null)
  const yearly = (s: typeof kv) => (s.total > s.ceiling && svDays ? round((s.base * 360) / svDays) : s.yearly)
  const source = o.answer ? 'nach der Rückmeldung der Krankenkasse' : 'vorläufig nach Angabe des Mitarbeiters'
  const how = (s: typeof kv) => (s.total > s.ceiling ? [`Mehrere Beschäftigungen: zusammen ${formatEuro(s.total)}, über der Grenze von ${formatEuro(s.ceiling)}. Hier zählen ${formatEuro(Math.min(pay, s.ceiling))} × ${formatEuro(s.ceiling)} ÷ ${formatEuro(s.total)} = ${formatEuro(s.base)} (§ 22 Abs. 2 SGB IV), ${source}`] : [])
  return {
    kv, pv, rvAlv, params: { ...p, bbgKvJahr: yearly(kv), bbgPvJahr: yearly(pv), bbgRvAlvJahr: yearly(rvAlv) },
    regular: reported ?? sum(o.list, 'full'), now: reported ?? sum(o.list, 'pay'), unemployment: insured.length < o.list.length ? { regular: sum(insured, 'full'), now: sum(insured, 'pay') } : null, how: { kv: how(kv), rv: how(rvAlv) },
  }
}

/** Contributable pay of this job alone, each month up to the ceilings: what the GKV-Monatsmeldung wants (no. 13.2). `slips` are the months of one year up to the one asked for. */
export function ownPay(slips: (Pick<Slip, 'days' | 'sv'> & { person?: Pick<Slip['person'], 'contributionGroup'> })[], carried: YearState, p: SvParams): { regular: ByBranch; once: ByBranch } {
  const now = slips.at(-1)?.person?.contributionGroup
  const start = now === undefined ? { days: byBranch(() => carried.svDays), pay: carried.counted } : ceilingTimes(carried, now)
  const yearly = { kv: p.bbgKvJahr, pv: p.bbgPvJahr, rvAlv: p.bbgRvAlvJahr, alv: p.bbgRvAlvJahr }
  const branch = (key: Branch) => {
    let days = inBranch(start.days, key)
    let used = inBranch(start.pay, key)
    let last = { regular: 0, once: 0 }
    for (const s of slips) {
      const regular = Math.min(s.sv.regular, anteiligeBbg(yearly[key], s.days.sv))
      // Months without this insurance leave its ceiling alone.
      const counts = !s.person || !now || !insuredIn(now)[key] || insuredIn(s.person.contributionGroup)[key]
      if (counts) days += s.days.sv
      const once = s.sv.marchRule ? inBranch(s.sv.once, key) : Math.min(s.sv.once.total, Math.max(0, anteiligeBbg(yearly[key], days) - used - regular))
      if (counts) used += regular + (s.sv.marchRule ? 0 : once)
      last = { regular, once }
    }
    return last
  }
  const all = { kv: branch('kv'), pv: branch('pv'), rvAlv: branch('rvAlv'), alv: branch('alv') }
  return { regular: byBranch((k) => all[k].regular), once: byBranch((k) => all[k].once) }
}
