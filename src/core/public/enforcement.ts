import data from '../../data/public/enforcement.json' with { type: 'json' }
import { splitCsv } from '../bank/csv.ts'
import { addDays, isDate, weekday, year } from '../dates.ts'
import { type Cents, parseCents } from '../money.ts'
import { holidays, type Place } from '../tax/deadlines.ts'
import type { ArrestRule } from './arrest.ts'
import { reminderFee } from './dunning.ts'
import type { ReminderFee } from './state.ts'

/** A fee for each step; above the last step `more` for every `each` begun, up to `max`. */
export interface Steps {
  kind: 'steps'
  steps: { upTo: Cents | null; fee: Cents }[]
  each: Cents
  more: Cents
  max: Cents | null
}
/** A fixed amount and a share of what the fee is taken from. */
export interface Base {
  kind: 'base'
  base: Cents
  percent: number
}
export const visitResults = {
  seized: 'Gepfändet', nothing: 'Nichts Pfändbares gefunden', paid: 'Vor Ort gezahlt', proof: 'Zahlung oder Stundung nachgewiesen', before: 'Vor dem Besuch gezahlt', absent: 'Niemand angetroffen', withdrawn: 'Auftrag zurückgenommen',
} as const
export type VisitResult = keyof typeof visitResults

export interface EnforcementRule {
  sources: { name: string; url: string }[]
  laws: Record<'seize' | 'wages' | 'account' | 'declare' | 'lift' | 'order' | 'report' | 'night' | 'plan' | 'assist' | 'costs' | 'disclose' | 'enter' | 'goods' | 'sale' | 'land' | 'arrest', string> & { /** Why a bank waits a month before it pays. */ wait: string | null }
  /** Words that make a copy enforceable, Art. 24 VwZVG. */
  clause: string | null
  fee: Steps | Extract<ReminderFee, { kind: 'share' }> | null
  /** What the fee is taken from: the main claims alone, or penalties and interest as well. Costs never count. */
  feeBase: 'main' | 'claims'
  /** Several seizures for one claim cost one fee. */
  oneSeizure?: boolean
  /** Fee that arises when the enforcement office gets the case, once for each person. */
  start: Steps | null
  /** Share of the fee an officer's visit costs. */
  visit: Record<Exclude<VisitResult, 'absent' | 'withdrawn'>, number>
  /** One way in kilometres. null: the program does not know the rule. */
  travel: { upTo: number | null; fee: Cents }[] | null
  planFee: { percent: number; min: Cents; max: Cents } | null
  /** Days a rate may be late before the plan ends by law. */
  planGrace: number | null
  /** What an authority without enforcement of its own pays for each request. */
  assist: { amount: Cents; law: string; who: string } | null
  disclosure: DisclosureRule
  sale: SaleRule
  /** null: the enforcement law of the state names no arrest. */
  arrest: ArrestRule | null
  /** `fee`: for a mortgage; `sale`: for asking the court to sell the land or put it under receivership. */
  land: { fee: Base | null; feeLaw: string; sale: (Base & { /** Smallest claim that costs a fee. */ from?: Cents }) | null; saleLaw: string }
}
export interface DisclosureRule {
  /** Earliest day of the appointment: a month after the summons was served, or the end of the two weeks for paying. */
  wait: 'month' | 'demand'
  /** When the entry order goes to the central court after it was served. */
  enter: 'month' | 'demand'
  /** null: the municipality has to set it. */
  fee: Cents | null
  feeLaw: string
  /** Law by which a bailiff of the court takes the disclosure instead. */
  officer: string | null
  /** Which municipalities may not do it themselves. */
  limited?: string
}
export interface SaleRule {
  /** null: the program does not know the fee. */
  onSite: Steps | Base | null
  online: Steps | Base | null
  /** Online the fee is one for each thing. */
  perThing: boolean
  /** For each hour above three. */
  hour: Cents | null
  /** Part of the fee when the debtor pays before the sale, and the most it may be. */
  averted: number | null
  avertedMax: Cents | null
  /** Per cent of the usual value a bid has to reach. null: the law of the state names none. */
  least: number | null
  /** Fee of a sale without proceeds. */
  none?: Cents
  feeLaw: string
}
/** Only states whose law is open to everybody without an account; the others name law and amounts themselves. */
export const enforcementRules = data as unknown as Record<string, EnforcementRule>
type Rule = EnforcementRule | null

export function stepped(rule: Steps, amount: Cents): Cents {
  if (amount <= 0) return 0
  const step = rule.steps.find((s) => s.upTo === null || amount <= s.upTo)
  if (step) return step.fee
  const last = rule.steps.at(-1)!
  return Math.min(last.fee + Math.ceil((amount - last.upTo!) / rule.each) * rule.more, rule.max ?? Infinity)
}
/** Fee for a seizure of `amount`. `own`: what the municipality set where the program has no rule. */
export function seizureFee(rule: Rule, amount: Cents, own: Cents | null = null): Cents {
  if (!rule?.fee) return amount > 0 ? (own ?? 0) : 0
  return rule.fee.kind === 'share' ? reminderFee(amount, { fee: rule.fee }, false) : stepped(rule.fee, amount)
}
export const startFee = (rule: Rule, amount: Cents): Cents => (rule?.start ? stepped(rule.start, amount) : 0)
export const visitFee = (rule: Rule, result: VisitResult, amount: Cents, own: Cents | null = null): Cents =>
  result === 'absent' || result === 'withdrawn' ? 0 : Math.round(seizureFee(rule, amount, own) * (rule?.visit ?? { seized: 1, nothing: 0, paid: 0, proof: 0, before: 0 })[result])
export const travelFee = (rule: Rule, km: number, own: Cents | null = null): Cents => (rule?.travel ? rule.travel.find((t) => t.upTo === null || km <= t.upTo)!.fee : (own ?? 0))
export const planFee = (rule: Rule, amount: Cents): Cents => (rule?.planFee ? Math.min(Math.max(Math.round((amount * rule.planFee.percent) / 100), rule.planFee.min), rule.planFee.max) : 0)

export interface PlanState {
  state: 'running' | 'late' | 'broken' | 'done'
  behind: Cents
  /** First rate that is not paid in full. */
  next: string | null
}
/** Where a payment plan stands when `paid` has come in since it began. `grace` null: the law of the state does not end it by itself. */
export function planState(rates: { date: string; amount: Cents }[], paid: Cents, day: string, grace: number | null): PlanState {
  let sum = 0
  const next = rates.find((r) => (sum += r.amount) > paid)?.date ?? null
  if (!next) return { state: 'done', behind: 0, next }
  const behind = Math.max(0, rates.filter((r) => r.date <= day).reduce((n, r) => n + r.amount, 0) - paid)
  return { state: !behind ? 'running' : grace !== null && addDays(next, grace) < day ? 'broken' : 'late', behind, next }
}

export const route = <T extends { zip: string | null; city: string | null; street: string | null }>(stops: T[]): T[] =>
  [...stops].sort((a, b) => (a.zip ?? '').localeCompare(b.zip ?? '') || (a.city ?? '').localeCompare(b.city ?? '', 'de') || (a.street ?? '').localeCompare(b.street ?? '', 'de', { numeric: true }))

/** Between 21 and 6 o'clock, on Sundays and holidays an officer needs a written permission. */
export const atNight = (date: string, time: string, place: Place): boolean => time >= '21:00' || time < '06:00' || weekday(date) === 7 || holidays(year(date), place).some((h) => h.date === date)

export interface RequestRow {
  theirNr: string
  name: string
  street: string
  zip: string
  city: string
  text: string
  noticeDate: string
  due: string
  remindedOn: string
  amount: Cents
  extra: Cents
}
export const requestColumns = ['Aktenzeichen', 'Schuldner', 'Straße', 'PLZ', 'Ort', 'Forderung', 'Bescheid vom', 'Fällig am', 'Gemahnt am', 'Betrag', 'Nebenforderungen']
const iso = (text: string): string => {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text)
  return m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : text
}
/** Requests of another authority as a table. A line that lacks what a request must say is named and not taken. */
export function readRequests(text: string): { rows: RequestRow[]; problems: string[] } {
  const lines = splitCsv(text, text.includes(';') ? ';' : ',').map((l) => l.map((c) => c.trim()))
  const columns = requestColumns.map((c) => lines[0]?.findIndex((h) => h.toLowerCase() === c.toLowerCase()) ?? -1)
  if (columns.includes(-1)) return { rows: [], problems: [`Die Datei braucht diese Spalten: ${requestColumns.join(', ')}.`] }
  const rows: RequestRow[] = []
  const problems: string[] = []
  lines.slice(1).forEach((line, i) => {
    if (!line.some(Boolean)) return
    const [theirNr, name, street, zip, city, claim, noticeDate, due, remindedOn, sum, side] = columns.map((c) => line[c] ?? '') as [string, string, string, string, string, string, string, string, string, string, string]
    const [amount, extra] = [parseCents(sum), side ? parseCents(side) : 0]
    const wrong = [
      name.length < 2 && 'Der Schuldner fehlt.', !claim && 'Der Grund der Forderung fehlt.',
      !isDate(iso(noticeDate)) && 'Das Datum des Bescheids fehlt oder stimmt nicht.', !isDate(iso(due)) && 'Das Datum der Fälligkeit fehlt oder stimmt nicht.',
      !remindedOn ? 'Das Datum der Mahnung fehlt.' : !isDate(iso(remindedOn)) && `Das Datum der Mahnung „${remindedOn}“ stimmt nicht.`,
      (!amount || amount < 0) && `Der Betrag „${sum}“ stimmt nicht.`, (extra === null || extra < 0) && `Die Nebenforderungen „${side}“ stimmen nicht.`,
    ].filter((x): x is string => Boolean(x))
    if (wrong.length) problems.push(...wrong.map((w) => `Zeile ${i + 2}: ${w}`))
    else rows.push({ theirNr, name, street, zip, city, text: claim, noticeDate: iso(noticeDate), due: iso(due), remindedOn: iso(remindedOn), amount: amount!, extra: extra! })
  })
  return { rows, problems }
}
