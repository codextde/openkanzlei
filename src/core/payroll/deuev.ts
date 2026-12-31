import { addDays, addMonths, endOfMonth, type IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'
import type { Place } from '../tax/deadlines.ts'
import { type AccidentAccount, type AccidentJob, accidentSlips, accidentYear, accountOn, inAccidentInsurance, insuredMonth, releasedOn } from './accident.ts'
import { dueBy } from './due.ts'
import { type Gap, type MonthAbsence, payGaps } from './gaps.ts'
import { twoOffices } from './keys.ts'
import { MINIJOB_CENTER, successorOf } from './params.ts'
import type { EmployeeRecord } from './record.ts'
import { seaGroup } from './sea.ts'
import { type Slip, svParts } from './slip.ts'

/** Notifications of an employment after the DEÜV; the numbers are the official reasons (Abgabegründe). */
export const noticeReasons = {
  '10': 'Anmeldung: Beginn der Beschäftigung',
  '11': 'Anmeldung: Wechsel der Krankenkasse',
  '12': 'Anmeldung: Wechsel der Beitragsgruppe',
  '13': 'Anmeldung: sonstige Gründe',
  '17': 'Beginn der Elternzeit',
  '20': 'Sofortmeldung',
  '30': 'Abmeldung: Ende der Beschäftigung',
  '31': 'Abmeldung: Wechsel der Krankenkasse',
  '32': 'Abmeldung: Wechsel der Beitragsgruppe',
  '33': 'Abmeldung: sonstige Gründe',
  '34': 'Abmeldung: Unterbrechung länger als ein Monat',
  '35': 'Abmeldung: Arbeitskampf länger als ein Monat',
  '37': 'Ende der Elternzeit',
  '40': 'An- und Abmeldung zugleich',
  '49': 'Abmeldung wegen Todes',
  '50': 'Jahresmeldung',
  '51': 'Unterbrechungsmeldung: Bezug von Entgeltersatzleistungen',
  '52': 'Unterbrechungsmeldung: Elternzeit',
  '53': 'Unterbrechungsmeldung: Wehrdienst',
  '54': 'Sondermeldung: einmalig gezahltes Entgelt',
  '55': 'Störfall: Wertguthaben ausgezahlt',
  '56': 'Altersteilzeit: zusätzliche Rentenbeiträge während des Krankengelds',
  '57': 'Gesonderte Meldung für die Rentenversicherung',
  '58': 'GKV-Monatsmeldung',
  '70': 'Insolvenz: Jahresmeldung für Freigestellte',
  '71': 'Insolvenz: Vortag der Insolvenz oder der Freistellung',
  '72': 'Insolvenz: Ende der Beschäftigung von Freigestellten',
  '92': 'UV-Jahresmeldung',
} as const
export type NoticeReason = keyof typeof noticeReasons

export interface NoticeDraft {
  reason: NoticeReason
  start: IsoDate
  end: IsoDate | null
  due: IsoDate
  /** Day named by the law, when a weekend or holiday moves it. */
  moved?: IsoDate | null
  personGroup: string
  contributionGroup: string
  insurer: string | null
  /** Contributable pay in full euros; null for registrations. */
  pay: number | null
  /** Pay the pension is calculated from, when the reduced contributions of the Übergangsbereich apply. */
  pensionPay: number | null
  /** 0 no, 1 all months, 2 some months in the Übergangsbereich. */
  midijob: 0 | 1 | 2
  /** Accident insurance: hours of the year, and the pay of every Gefahrtarifstelle in full euros. */
  hours?: number
  accident?: { nr: string; pay: number; /** Only when it is not the usual carrier. */ office?: string; firm?: string }[]
  /** Pay of one month, for an insurer that sums up several jobs. */
  month?: Omit<MonthlyPay, 'from' | 'to' | 'asked'>
  /** End of parental leave: its first day. */
  leaveFrom?: IsoDate
  /** The address has changed since the last notice and goes along. */
  address?: boolean
  /** Months of the period without a pay slip, although there was work. */
  without?: string[]
  /** Months cut by the period whose pay slip is not divided: the pay is only an estimate. */
  undivided?: string[]
  /** Takes the place of a notice that was withdrawn: it keeps the day it came up. */
  corrected?: true
}

/** Pay of a month as the insurer has asked for it (§ 11b DEÜV), in cents. */
export interface MonthlyPay {
  from: IsoDate
  to: IsoDate
  /** Day of the request. */
  asked: IsoDate
  /** SV days. */
  days: number
  health: Cents
  pension: Cents
  unemployment: Cents
  once: Cents
}

export interface NoticeInput {
  /** Where the holidays come from. */
  place: Place
  /** Record on a day. */
  record: (day: IsoDate) => EmployeeRecord
  /** Days on which master data changed. */
  changes: IsoDate[]
  absences: MonthAbsence[]
  /** Effective pay slips by month. */
  slips: Map<string, Slip>
  /** Those of them with one sum for two periods with different pay. */
  undivided?: string[]
  /** Carriers of the accident insurance, their yearly limits, and the hours really worked in a month. */
  accident?: { accounts: AccidentAccount[]; cap: (year: number, account: number) => Cents | null; hours?: AccidentJob['hours'] }
  /** Insolvency: day of the opening or refusal. */
  insolvency?: IsoDate | null
  /** The last employment of the firm ended on this day: the yearly notices do not wait for the next year. */
  closed?: IsoDate | null
  /** Events before this month are not reported from here. */
  since: string
  /** Last month that is locked: up to here the pay is certain. */
  until: string
  today: IsoDate
  instant: boolean
  insurer: (e: EmployeeRecord) => string | null
  /** Times under the social security of another state. */
  foreign?: { start: IsoDate; end: IsoDate }[]
  /** Last days of the months the pension insurance asked for (§ 194 SGB VI). */
  asked?: IsoDate[]
  /** Months an insurer asked for because of several jobs. */
  monthly?: MonthlyPay[]
  /** Keys of the notices that are already submitted. */
  sent?: Set<string>
  /** Pay of the program used before, in the year of the change. */
  carried?: (year: number) => CarriedPay | null
  /** The same for the accident insurance. */
  accidentBefore?: (year: number) => AccidentJob['before']
  /** Jobs of less than a week, as entered: days in a row are one. */
  jobs?: { from: IsoDate; to: IsoDate }[]
  /** Other employments of the same person here: one report for all, by the one that began last. */
  others?: (AccidentJob & { last: boolean })[]
}

export const euro = (cents: Cents) => Math.floor(cents / 100 + 0.5)
/** Pay up to the last program change, for the first report made here. */
export interface CarriedPay {
  /** First day the old program has not reported. */
  from: IsoDate
  pay: Cents
  pension: Cents | null
}

/** A period cut at the ends of the years. */
export const yearsOf = (from: IsoDate, to: IsoDate): [IsoDate, IsoDate][] =>
  Array.from({ length: Number(to.slice(0, 4)) - Number(from.slice(0, 4)) + 1 }, (_, n) => Number(from.slice(0, 4)) + n).map((y) => [from > `${y}-01-01` ? from : `${y}-01-01`, to < `${y}-12-31` ? to : `${y}-12-31`])
/** Pay a period of a month reports (GemRS Meldeverfahren, Anlage 3): of the first branch the person is insured in, regular and one-time. */
export function periodPay(p: ReturnType<typeof svParts>[number], month: string) {
  const year = Number(month.slice(0, 4)) - (p.marchRule ? 1 : 0)
  const of = (y: number) => {
    // Partial retirement and short-time work have a second line for pay the employer pays contributions for alone.
    const lines = (['rv', 'alv', 'kv', 'pv'] as const).map((b) => p.lines.filter((l) => l.branch === b && l.year === y && !l.credit)).find((l) => l.length)
    const basis = lines?.reduce((n, l) => n + l.basis, 0) ?? 0
    const branch = lines?.[0]!.branch
    return { basis, once: Math.min(basis, branch === 'kv' ? p.once.kv : branch === 'pv' ? p.once.pv : branch === 'alv' ? (p.once.alv ?? p.once.rvAlv) : p.once.rvAlv) }
  }
  const now = of(Number(month.slice(0, 4)))
  const once = p.marchRule ? 0 : now.once
  // The formulas of the Übergangsbereich leave the pay the employer alone pays for as it is.
  const alone = p.lines.reduce((n, l) => (l.branch === 'rv' && l.alone && !l.credit ? n + l.basis : n), 0)
  return { regular: now.basis - once, once, before: p.marchRule ? of(year).once : 0, pension: p.midijob ? p.counted.rvAlv - (p.marchRule ? 0 : p.once.rvAlv) + alone : now.basis - once }
}

/** Days with pay: employed, insured here and not in a gap. */
function paidDays(i: NoticeInput, from: IsoDate, to: IsoDate, gaps: Gap[]): IsoDate[] {
  const { start, end } = i.record('9999-12-31')
  const away = [...gaps.map((g) => [g.from, g.to] as const), ...(i.foreign ?? []).map((f) => [f.start, f.end] as const)]
  const days: IsoDate[] = []
  for (let d = start > from ? start : from; d <= (end && end < to ? end : to); d = addDays(d, 1)) if (!away.some(([a, b]) => a <= d && b >= d)) days.push(d)
  return days
}

/** Pay from … to …, as reported to the funds. A period of a pay slip that is cut in two is split by its paid days, and nothing is lost or counted twice. */
function payOf(i: NoticeInput, from: IsoDate, to: IsoDate, gaps: Gap[]) {
  const sum = { pay: 0, pension: 0, reduced: 0, months: 0 }
  const undivided: string[] = []
  const add = (pay: Cents, pension: Cents, reduced: boolean) => {
    sum.pay += pay
    sum.pension += pension
    sum.months++
    if (reduced) sum.reduced++
  }
  const before = i.carried?.(Number(from.slice(0, 4)))
  if (before && before.from >= from && before.from <= to) add(before.pay, before.pension ?? before.pay, before.pension !== null)
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = addMonths(`${m}-01`, 1).slice(0, 7)) {
    const s = i.slips.get(m)
    if (!s) continue
    const periods = svParts(s)
    const [first, last] = [`${m}-01`, endOfMonth(`${m}-01`)]
    if ((from > first || to < last) && i.undivided?.includes(m)) undivided.push(m)
    for (const p of periods) {
      const [a, b] = periods.length > 1 ? [p.from, p.to] : [first, last]
      if (a > to || b < from) continue
      const own = periodPay(p, m)
      const days = paidDays(i, a, b, gaps)
      // One-time pay belongs to the end, and pay without any paid day to the last day with contributions.
      const gap = gaps.find((g) => g.from <= b && g.to >= a && g.insuredUntil >= a)
      const at = days.at(-1) ?? (gap && gap.insuredUntil < b ? gap.insuredUntil : b)
      const here = at >= from && at <= to
      const until = (day: IsoDate) => days.filter((d) => d <= day).length
      const part = (n: Cents) => (days.length ? Math.round((n * until(to)) / days.length) - Math.round((n * until(addDays(from, -1))) / days.length) : here ? n : 0)
      const once = here && p.days > 0 ? own.once : 0
      if ((days.length ? part(1_000_000) : here && own.regular) || once) add(part(own.regular) + once, part(own.pension) + once, p.midijob && p.personGroup !== '127')
    }
  }
  return { pay: euro(sum.pay), pensionPay: sum.reduced ? euro(sum.pension) : null, midijob: (sum.reduced === 0 ? 0 : sum.reduced === sum.months ? 1 : 2) as 0 | 1 | 2, ...(undivided.length ? { undivided } : {}) }
}
/** Work on call without a call: a month of the insurance without any pay cannot be right, after a month without pay it ends (§ 7 Abs. 3 SGB IV). */
const nothingPaid = (s: Slip) => s.gross === 0 && svParts(s).every((p) => p.contributionGroup !== '0000' && p.lines.every((l) => l.basis === 0))
/** Months of a period with paid days, but without a pay slip, any pay in it or figures of the old program. */
function monthsWithout(i: NoticeInput, from: IsoDate, to: IsoDate, gaps: Gap[]): string[] {
  const first = [...i.slips.keys()].sort()[0] ?? ''
  const list: string[] = []
  for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = addMonths(`${m}-01`, 1).slice(0, 7)) {
    const [a, b] = [`${m}-01`, endOfMonth(`${m}-01`)]
    const slip = i.slips.get(m)
    if ((slip && !(from <= a && b <= to && nothingPaid(slip))) || (m < first && i.carried?.(Number(m.slice(0, 4))))) continue
    if (paidDays(i, a > from ? a : from, b < to ? b : to, gaps).length) list.push(m)
  }
  return list
}

export const soon = (day: IsoDate) => addDays(day, 42)
/** An interruption that has to be reported. `rests`: the registration stays, contributions stop. */
interface Break {
  reason: '30' | '34' | '35' | '51' | '52' | '53'
  /** Last day with contributions. */
  lastDay: IsoDate
  back: IsoDate
  rests: boolean
}
/** Months with contributions beside the benefit are no interruption (§ 23c Abs. 1 SGB IV). */
function restingParts(i: NoticeInput, g: Gap): Gap[] {
  if (g.kind !== 'benefit') return [g]
  const parts: Gap[] = []
  for (let from = g.from; from <= g.to; from = addDays(endOfMonth(from), 1)) {
    if (i.slips.get(from.slice(0, 7))?.replacement?.charged) continue
    const [to, last] = [endOfMonth(from) < g.to ? endOfMonth(from) : g.to, parts.at(-1)]
    if (last && addDays(last.to, 1) === from) last.to = to
    else parts.push({ ...g, from, to, insuredUntil: from === g.from ? g.insuredUntil : addDays(from, -1) })
  }
  return parts
}
const restReasons: Partial<Record<Gap['state'], '52' | '53'>> = { parental: '52', military: '53' }
/** Interruptions of at least one calendar month with a benefit, and of more than one month without (§ 7 Abs. 3 SGB IV, § 9 DEÜV). */
function breaksOf(i: NoticeInput, gaps: Gap[], end: IsoDate | null): Break[] {
  // No branch is insured in Germany any more: reason 30, and 10 when the person is back.
  const abroad = (i.foreign ?? []).map((f): Break => ({ reason: '30', lastDay: addDays(f.start, -1), back: addDays(f.end, 1), rests: false }))
  return [...abroad, ...gaps.filter((g) => !abroad.some((f) => g.from > f.lastDay && g.from < f.back)).flatMap((g): Break[] => {
    if (g.insuredUntil < addDays(g.from, -1)) return []
    const back = addDays(g.to, 1)
    if (g.kind === 'ended') return [{ reason: '30', lastDay: g.insuredUntil, back, rests: false }]
    if (g.kind === 'unpaid') return g.insuredUntil < g.to ? [{ reason: g.state === 'strike' ? '35' : '34', lastDay: g.insuredUntil, back, rests: false }] : []
    const month = endOfMonth(g.from.endsWith('-01') ? g.from : addMonths(g.from, 1))
    const ended = end !== null && end <= g.to && end > endOfMonth(g.from)
    return g.to >= month || ended ? [{ reason: restReasons[g.state] ?? '51', lastDay: g.insuredUntil, back, rests: true }] : []
  })]
}
/** Runs of parental leave; a Minijob for the same employer in between does not end it (GemRS 1.1.14). */
function leavesOf(i: NoticeInput, end: IsoDate | null): { from: IsoDate; to: IsoDate }[] {
  const runs: { from: IsoDate; to: IsoDate }[] = []
  for (const a of i.absences.filter((x) => x.kind === 'parental' && (!end || x.start <= end)).sort((x, y) => x.start.localeCompare(y.start))) {
    const to = end && end < a.end ? end : a.end
    const last = runs.at(-1)
    let day = last ? addDays(last.to, 1) : a.start
    while (day < a.start && i.record(day).personGroup === '109') day = addDays(day, 1)
    if (last && day >= a.start) last.to = to > last.to ? to : last.to
    else runs.push({ from: a.start, to })
  }
  return runs
}

/** Beginning and end of a parental leave for members of the statutory health insurance, when a full calendar month is free or the membership is voluntary (GemRS 1.1.14). */
function parentalNotices(i: NoticeInput, end: IsoDate | null): NoticeDraft[] {
  const list: NoticeDraft[] = []
  const chosen = (e: EmployeeRecord) => e.contributionGroup[0] === '9' || (e.contributionGroup[0] === '0' && e.voluntary?.selfPays === true)
  const member = (day: IsoDate) => {
    const e = i.record(day)
    return (/[1-9]/.test(e.contributionGroup[0]!) || chosen(e)) && !['', '109', '110', '190'].includes(e.personGroup)
  }
  const add = (reason: '17' | '37', day: IsoDate, due: IsoDate, more: Partial<NoticeDraft> = {}) => {
    const e = i.record(day)
    if (day >= `${i.since}-01` && day <= addDays(i.today, 60)) list.push({ reason, start: day, end: null, due, personGroup: seaGroup(e), contributionGroup: e.contributionGroup, insurer: i.insurer(e), pay: null, pensionPay: null, midijob: 0, ...more })
  }
  for (const { from, to } of leavesOf(i, end)) {
    const month = endOfMonth(from.endsWith('-01') ? from : addMonths(from, 1))
    // Leaves that were running when this report came in are not part of it.
    if (from < '2024-01-01' || !member(from) || (to < month && !chosen(i.record(from)))) continue
    add('17', from, chosen(i.record(from)) ? soon(from) : addDays(month, 14))
    let told = from
    // A new insurer hears of it from the first day of the membership; the old one hears nothing.
    for (const day of i.changes.filter((d) => d > from && d <= to && member(d) && i.insurer(i.record(d)) !== i.insurer(i.record(addDays(d, -1))))) add('17', (told = day), soon(day))
    if (to <= i.today) add('37', to, soon(to), { leaveFrom: told })
  }
  return list
}

/** One-time pay with a report of its own, by the month it belongs to: charged to the year before, or paid while no contributions are due (§ 23a Abs. 2 and 4 SGB IV, § 11 DEÜV). */
function alone(i: NoticeInput, gaps: Gap[], end: IsoDate | null): { month: string; day: IsoDate; pay: Cents; paid: IsoDate }[] {
  const sums = new Map<string, { month: string; day: IsoDate; pay: Cents; paid: IsoDate }>()
  for (const [month, s] of [...i.slips].sort(([a], [b]) => a.localeCompare(b))) {
    if (month < i.since || month > i.until) continue
    const paid = endOfMonth(`${month}-01`)
    for (const p of svParts(s)) {
      const own = periodPay(p, month)
      const once = p.marchRule ? own.before : p.days > 0 ? 0 : own.once
      if (!once || ['110', '190'].includes(p.personGroup)) continue
      let day = p.marchRule ? `${Number(month.slice(0, 4)) - 1}-12-31` : paid
      if (end && end < day) day = end
      const gap = gaps.find((g) => g.from <= day && g.to >= day)
      // During a benefit it belongs to the month it is paid in, otherwise to the last month with insurance.
      if (gap && gap.kind !== 'benefit' && gap.insuredUntil < day) day = gap.insuredUntil
      const key = day.slice(0, 7)
      const sum = sums.get(key)
      if (sum) sum.pay += once
      else sums.set(key, { month: key, day, pay: once, paid })
    }
  }
  return [...sums.values()]
}

/** One report for every calendar year and person (§ 28a Abs. 2a SGB IV), to the insurer of today (GemRS 1.2.3). */
function accidentNotices(i: NoticeInput, keys: (day: IsoDate) => Pick<NoticeDraft, 'personGroup' | 'contributionGroup' | 'insurer'>): NoticeDraft[] {
  const { start, end } = i.record('9999-12-31')
  const list: NoticeDraft[] = []
  const all = [...i.slips.values()]
  for (const y of new Set(all.map((s) => Number(s.month.slice(0, 4))))) {
    const others = (i.others ?? []).map((o) => ({ ...o, slips: accidentSlips(o, y) })).filter((o) => o.slips.some(insuredMonth))
    const slips = accidentSlips({ record: i.record, slips: all }, y)
    if (!slips.some(insuredMonth) || others.some((o) => o.last)) continue
    const over = (day: IsoDate | null) => day !== null && day <= `${y}-12-31` && day.slice(0, 7) <= i.until
    const complete = `${y}-12` <= i.until || [end, ...others.map((o) => o.record('9999-12-31').end)].every(over)
    // With an insolvency the pay up to the day before is reported at once (GemRS 1.1.7).
    const broke = i.insolvency?.startsWith(String(y)) && i.insolvency.slice(0, 7) <= i.until ? i.insolvency : null
    if (`${y}-12` < i.since || !(complete || broke)) continue
    const before = i.accidentBefore?.(y) ?? null
    const accounts = i.accident?.accounts ?? []
    const parts = accidentYear([{ record: i.record, slips, before, released: releasedOn(i.absences), ...(i.accident?.hours ? { hours: i.accident.hours } : {}) }, ...others], { cap: (n) => i.accident?.cap(y, n) ?? null, account: (e, day) => accountOn(accounts, e, day), ...(complete || !broke ? {} : { to: addDays(broke, -1) }) })
    const [from, first] = [start > `${y}-01-01` ? start : `${y}-01-01`, `${slips.map((s) => s.month).sort()[0]}-01`]
    const without = !i.jobs && !before && from < first && i.since > from.slice(0, 7) ? monthsWithout(i, from, addDays(first, -1), []) : []
    const left = [`${y}-12-31`, end ?? '9999-12-31'].sort()[0]!
    const lost = i.changes.filter((d) => d <= left && inAccidentInsurance(i.record(addDays(d, -1)))).sort().at(-1)
    const last = inAccidentInsurance(i.record(left)) || !lost ? left : addDays(lost, -1)
    // Without an insurer today the last known one.
    const insurer = i.insurer(i.record(i.today)) ?? [...i.changes].reverse().map((d) => i.insurer(i.record(d))).find((id) => id) ?? null
    list.push({
      reason: '92', start: `${y}-01-01`, end: `${y}-12-31`, due: broke ? soon(broke) : i.closed?.startsWith(String(y)) ? soon(endOfMonth(i.closed)) : `${y + 1}-02-16`, ...keys(last), insurer, pay: parts.reduce((n, p) => n + p.pay, 0) / 100, pensionPay: null, midijob: 0,
      hours: parts.reduce((n, p) => n + p.hours, 0), accident: parts.map((p) => ({ nr: p.nr, pay: p.pay / 100, ...(p.account ? { office: accounts[p.account]!.office, firm: accounts[p.account]!.firm } : {}) })), ...(without.length ? { without } : {}),
    })
  }
  return list
}

/** A job with two collecting offices is reported to both, each with its own group. */
const byOffice = (d: NoticeDraft): NoticeDraft[] =>
  twoOffices(d) && d.reason !== '92' ? [{ ...d, contributionGroup: '6000', insurer: MINIJOB_CENTER }, { ...d, contributionGroup: '0100' }] : [d]

/** Every notification that is due for one employment, from its data and pay slips. */
export function notices(i: NoticeInput): NoticeDraft[] {
  const { start, end, endReason } = i.record('9999-12-31')
  const groupOn = (day: IsoDate) => i.record(day).personGroup
  if (![start, ...i.changes].some(groupOn)) return []
  const list: NoticeDraft[] = []
  const sinceDay = `${i.since}-01`
  const lastCertain = endOfMonth(`${i.until}-01`)
  const gaps = payGaps(i.record, i.absences).flatMap((g) => restingParts(i, g))
  const keys = (day: IsoDate) => {
    const e = i.record(day)
    return { personGroup: seaGroup(e), contributionGroup: e.contributionGroup, insurer: i.insurer(e) }
  }
  const site = (day: IsoDate) => i.record(day).site ?? null
  // Another professional scheme (Gemeinsame Grundsätze § 28b SGB IV, 2.6); one entered for the first time is no change.
  const scheme = (day: IsoDate) => i.record(day).pensionFundOffice ?? null
  const newScheme = (day: IsoDate) => { const [old, now] = [scheme(addDays(day, -1)), scheme(day)]; return old !== null && now !== null && old !== now }
  const unpaid = (day: IsoDate) => ['110', '190'].includes(groupOn(day))
  const open = (reason: NoticeReason, day: IsoDate, due = soon(day), more: Partial<NoticeDraft> = {}) => {
    if (day >= sinceDay && day <= addDays(i.today, 60)) list.push({ reason, start: day, end: null, due, ...keys(day), pay: null, pensionPay: null, midijob: 0, ...more })
  }
  /** Periods with pay wait until their last month is locked. */
  const close = (reason: NoticeReason, from: IsoDate, to: IsoDate, due = soon(to), rests = false) => {
    if (to < sinceDay || to > lastCertain) return
    const without = rests || unpaid(to) ? [] : monthsWithout(i, from, to, gaps)
    list.push({ reason, start: from, end: to, due, ...keys(to), ...(rests || unpaid(to) ? { pay: 0, pensionPay: null, midijob: 0 as const } : payOf(i, from, to, gaps)), ...(without.length ? { without } : {}) })
  }

  if (i.instant && start >= sinceDay) open('20', start, start)
  const away = (day: IsoDate) => i.foreign?.find((f) => f.start <= day && f.end >= day)
  const idle = (day: IsoDate) => gaps.find((g) => g.from <= day && g.to >= day)
  // Insured from the first day with pay (§ 186 Abs. 1 SGB V), and not before the group says so.
  const insuredFrom = groupOn(start) ? start : i.changes.find((d) => d > start && groupOn(d))!
  const begin = addDays(away(insuredFrom)?.end ?? idle(insuredFrom)?.to ?? addDays(insuredFrom, -1), 1)
  // Short-term workers have registrations only (GemRS 1.1.5).
  const breaks = breaksOf(i, gaps, end).filter((b) => b.lastDay >= begin && (!end || b.lastDay < end) && groupOn(b.lastDay) && (groupOn(b.lastDay) !== '110' || b.reason === '30'))
  const switches = i.changes.filter((d) => d > begin && (!end || d <= end) && !away(d)).flatMap((day): { day: IsoDate; off: NoticeReason | null; on: NoticeReason | null }[] => {
    const before = keys(addDays(day, -1))
    const after = keys(day)
    if (!before.personGroup || !after.personGroup) return before.personGroup === after.personGroup ? [] : [{ day, off: before.personGroup ? '30' : null, on: after.personGroup ? '10' : null }]
    // After a merger of insurers the members are taken over without notices.
    if (twoOffices(before) !== twoOffices(after)) return [{ day, off: '32', on: '12' }]
    if (before.insurer !== after.insurer && !(before.insurer && successorOf(before.insurer, day) === after.insurer)) return [{ day, off: '31', on: '11' }]
    if (before.contributionGroup !== after.contributionGroup) return [{ day, off: '32', on: '12' }]
    // Every period belongs to the Betriebsnummer of its place of work (GemRS 4.4.1).
    return before.personGroup !== after.personGroup || site(addDays(day, -1)) !== site(day) || newScheme(day) ? [{ day, off: '33', on: '13' }] : []
  })
  // Both at once only while neither has gone out (GemRS 1.1.4).
  const inOneMonth = end !== null && !(i.insolvency && i.insolvency > begin && i.insolvency <= end) && end <= addDays(begin, 41) && switches.length === 0 && !i.sent?.has(`10:${begin}`)
  if (inOneMonth) close('40', begin, end)
  else if (!end || begin <= end) open('10', begin)

  /** First day nobody has reported yet; null while the person is not registered. */
  let from: IsoDate | null = begin
  /** The insurance rests with a benefit until this day. */
  let rest: IsoDate | null = null
  const report = (reason: NoticeReason, to: IsoDate, due?: IsoDate) => {
    if (from === null || from > to) return
    close(reason, from, to, due, rest !== null)
    from = addDays(to, 1)
  }
  const until = end ?? lastCertain
  // From the insolvency on: who goes on working is registered again, who is released has reports of its own (GemRS, Anlage 3, I.6).
  const broke = i.insolvency && i.insolvency > begin ? i.insolvency : null
  const released = broke ? i.absences.filter((a) => a.kind === 'released' && a.end >= broke).map((a) => (a.start > broke ? a.start : broke)).sort()[0] : undefined
  const isReleased = (day: IsoDate) => released !== undefined && day >= released
  const years = Array.from({ length: Math.max(0, Number(until.slice(0, 4)) - Number(start.slice(0, 4)) + 1) }, (_, n) => Number(start.slice(0, 4)) + n)
  const events = [
    ...years.flatMap((y) => i.carried?.(y)?.from ?? []).map((day) => ({ day, run: () => {
      if (from !== null && from < day) from = day
    } })),
    // Until the day before a time with a benefit belongs to the old group.
    ...switches.map((s) => ({ day: s.day, run: () => {
      if (s.off && from !== null) report(s.off, addDays(s.day, -1))
      else if (s.off) return
      if (s.on) open(s.on, s.day)
      from = s.on ? s.day : null
    } })),
    ...breaks.map((b) => ({ day: b.back, run: () => {
      if (b.rests) {
        // The insurance ends with the benefit: the days since the last report go into that report.
        if (breaks.some((o) => !o.rests && o.lastDay === addDays(b.back, -1))) return
        rest = null
        if (from !== null) from = b.back
      } else if (from === null && (!end || b.back <= end)) {
        // Another group or insurer from the same day says why; after a time abroad the insurance begins anew.
        const other = b.reason === '30' ? null : switches.find((s) => s.day === b.back)?.on
        open(b.reason === '30' ? '10' : (other ?? '13'), b.back)
        from = b.back
      }
    } })),
    ...breaks.map((b) => ({ day: addDays(b.lastDay, 1), run: () => {
      report(b.reason, b.lastDay, b.rests ? addDays(endOfMonth(addMonths(b.lastDay, 1)), 14) : undefined)
      rest = b.rests ? b.back : null
      if (!b.rests) from = null
    } })),
    ...(broke && broke !== released ? [{ day: broke, run: () => {
      if (from === null || rest !== null) return
      report('33', addDays(broke, -1))
      open('13', broke)
      from = broke
    } }] : []),
    ...(released ? [{ day: released, run: () => { if (rest === null) report('71', addDays(released, -1)) } }] : []),
    ...years.filter((y) => `${y}-12-31` <= until && (!end || end > `${y}-12-31`)).map((y) => ({ day: `${y + 1}-01-01`, run: () => {
      if (from === null) return
      if (rest === null && groupOn(`${y}-12-31`) !== '110') report(isReleased(`${y}-12-31`) ? '70' : '50', `${y}-12-31`, `${y + 1}-02-15`)
      if (from <= `${y}-12-31`) from = `${y + 1}-01-01`
    } })),
    // At the end of the year the yearly notice does it (§ 12 Abs. 5 DEÜV).
    ...(i.asked ?? []).filter((d) => d >= begin && !d.endsWith('-12-31') && (!end || d < end)).map((day) => ({ day: addDays(day, 1), run: () => {
      if (from === null || rest !== null || from > day) return
      close('57', from, day, endOfMonth(addMonths(day, 1)))
      if (day <= lastCertain) from = addDays(day, 1)
    } })),
  ].sort((a, b) => a.day.localeCompare(b.day))
  if (!inOneMonth) for (const event of events) if (!end || event.day <= end) event.run()
  // After a transfer of the business unpaid days end as such (§ 7 Abs. 3 SGB IV).
  if (end && !inOneMonth) report(endReason === 'death' ? '49' : isReleased(end) ? '72' : endReason === 'transfer' && idle(end)?.kind === 'unpaid' ? '34' : '30', end)

  list.push(...parentalNotices(i, end))
  return withOthers(i, list, keys, gaps, end)
}
/** Notices that do not follow the times of the employment, and the days all of them are due. */
export function withOthers(i: NoticeInput, list: NoticeDraft[], keys: (day: IsoDate) => Pick<NoticeDraft, 'personGroup' | 'contributionGroup' | 'insurer'>, gaps: Gap[], end: IsoDate | null): NoticeDraft[] {
  const sinceDay = `${i.since}-01`
  const lastCertain = endOfMonth(`${i.until}-01`)
  list.push(...alone(i, gaps, end).map((o) => ({ reason: '54' as const, start: `${o.month}-01`, end: endOfMonth(`${o.month}-01`), due: soon(o.paid), ...keys(o.day), pay: euro(o.pay), pensionPay: null, midijob: 0 as const })))
  // A credit that is paid out is reported apart from the pay, in the month of the payout, also when no contributions are due for it.
  for (const [month, s] of i.slips) {
    const credit = s.sv.lines.filter((l) => l.credit === true && l.branch === 'rv')
    const paidOut = s.lines.some((l) => (l.nr === '6052' || l.nr === '6063') && l.amount > 0) && s.person.contributionGroup !== '0000'
    if (!(credit.length || paidOut) || month < i.since || month > i.until) continue
    const last = endOfMonth(`${month}-01`)
    list.push({ reason: '55', start: `${month}-01`, end: last, due: soon(last), ...keys(end && end < last ? end : last), pay: euro(credit.reduce((n, l) => n + l.basis, 0)), pensionPay: null, midijob: 0 })
  }
  for (const g of gaps) {
    for (const [from, to] of yearsOf(g.from, g.to)) {
      const pay = [...i.slips].reduce((n, [month, s]) => (month >= from.slice(0, 7) && month <= to.slice(0, 7) ? n + s.sv.lines.reduce((m, l) => (l.credit === 'sickPay' ? m + l.basis : m), 0) : n), 0)
      if (pay && to >= sinceDay && to <= lastCertain) list.push({ reason: '56', start: from, end: to, due: soon(to), ...keys(to), pay: euro(pay), pensionPay: null, midijob: 0 })
    }
  }
  for (const { from, to, asked, ...month } of i.monthly ?? []) if (!['', '109', '110', '117', '190'].includes(i.record(to).personGroup)) list.push({ reason: '58', start: from, end: to, due: soon(asked), ...keys(to), pay: null, pensionPay: null, midijob: 0, month })
  list.push(...accidentNotices(i, keys))
  // Reason 20 is due when the work begins, on whatever day that is.
  return list.flatMap(byOffice).map((d) => (d.reason === '20' ? d : { ...d, ...dueBy(d.due, i.place) })).sort((a, b) => a.start.localeCompare(b.start) || a.reason.localeCompare(b.reason))
}
