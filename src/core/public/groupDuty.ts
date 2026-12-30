import data from '../../data/public/group.json' with { type: 'json' }
import { formatDate } from '../dates.ts'
import { type Cents, formatCents, percentOf, sum } from '../money.ts'

/** What the size tests of the states look at: the town or one of its bodies on a balance sheet date. */
export interface SizeFigures {
  assets: Cents
  /** Ordinary income for the town, all income for a body. */
  income: Cents
  expenses: Cents
  provisions: Cents
  debts: Cents
  /** Of the debts, bonds and loans. */
  loans: Cents
}
export interface SizedBody {
  name: string
  /** Share of the town in percent, through all tiers. */
  share: number
  full: boolean
  figures: SizeFigures | null
}
interface Test {
  /** all: balance sheets of town and bodies together. assets, income, owed: the bodies against the town. loans: loans of all against the balance sheets of all. */
  what: 'all' | 'assets' | 'income' | 'owed' | 'loans'
  max?: number
  /** Null: the law names no limit. */
  percent?: number | null
  /** Below the limit; otherwise it may be reached. */
  strict?: boolean
  who?: 'full' | 'majority' | 'all'
  /** Bodies count with the share of the town. */
  byShare?: boolean
  /** Of the town only its debts count, without provisions. */
  base?: 'debts'
}
export interface GroupRule {
  /** none: the state asks for no group accounts. may: the town chooses. */
  kind: 'duty' | 'may' | 'none'
  name: string
  law: string
  /** Name of the report that explains the group accounts. */
  report: string
  /** Months after the year in which they have to be ready. */
  months: number | null
  firstYear?: number
  duty: string
  /** Exempt when at least `need` of the ways hold on this and the last balance sheet date; 0: the town weighs it itself. */
  exempt: { law: string; need: number; ways: Test[][] } | null
  onlyFor?: string
  decision: { who: string; by: string; law: string; note: string } | null
  /** Bodies below this share need not be included; never: balance sheet from which one always counts. */
  minor: { percent: number; never?: number } | null
  minorText: string | null
  /** `indirect`: holdings through others only above this share. */
  holdings: { law: string; from: number; indirect?: number; when: string }
  /** Goodwill is written off. */
  goodwill: boolean
  /** Read at the authority itself, not in a private collection of laws. */
  official: boolean
  source: string
}
const rules = data.states as unknown as Record<string, GroupRule>
export const groupRulesAsOf = data.asOf
/** A town with a chart of its own names its rule itself. */
export const ownGroupRule: GroupRule = {
  kind: 'may', name: 'Gesamtabschluss', law: '', report: 'Bericht zum Gesamtabschluss', months: null, exempt: null, decision: null, minor: null, minorText: null, goodwill: true, official: false, source: '',
  duty: 'Das Programm kennt die Regel Ihres Landes nicht. Tragen Sie unter „Pflicht und Befreiung“ die Rechtsgrundlage und die Entscheidung ein.',
  holdings: { law: '', from: 0, when: 'Ob und bis wann ein Beteiligungsbericht nötig ist, sagt die Gemeindeordnung Ihres Landes.' },
}
export const groupRuleOf = (state: string): GroupRule => rules[state] ?? ownGroupRule

export interface TestResult {
  text: string
  /** The share or the sum that counts. */
  value: string
  limit: string
  ok: boolean | null
}
const percentText = (share: number) => `${share.toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`
const names: Record<Test['what'], string> = {
  all: 'Bilanzsummen der Kommune und ihrer Aufgabenträger zusammen', assets: 'Bilanzsummen der Aufgabenträger im Verhältnis zur Bilanzsumme der Kommune', income: 'Erträge der Aufgabenträger im Verhältnis zu den ordentlichen Erträgen der Kommune',
  owed: 'Rückstellungen und Verbindlichkeiten der Aufgabenträger im Verhältnis zu denen der Kommune', loans: 'Kredite der Kommune und ihrer Aufgabenträger im Verhältnis zu allen Bilanzsummen',
}
const who = { full: 'voll einbezogene Aufgabenträger', majority: 'Beteiligungen über 50 %', all: 'alle einzubeziehenden Aufgabenträger' } as const

function runTest(t: Test, town: SizeFigures, bodies: SizedBody[]): TestResult {
  const chosen = bodies.filter((b) => (t.who === 'full' ? b.full : t.who === 'majority' ? b.share > 50 : true))
  const of = (read: (f: SizeFigures) => Cents) => sum(chosen.map((b) => (b.figures ? (t.byShare ? percentOf(read(b.figures), b.share) : read(b.figures)) : 0)))
  const text = `${names[t.what]}${t.who ? ` (${who[t.who]}${t.byShare ? ', nach dem Anteil der Kommune' : ''})` : ''}`
  if (t.what === 'all') {
    const total = town.assets + of((f) => f.assets)
    return { text, value: `${formatCents(total)} €`, limit: `höchstens ${formatCents(t.max!)} €`, ok: total <= t.max! }
  }
  const owed = (f: SizeFigures) => f.provisions + f.debts
  const [part, whole] = t.what === 'assets' ? [of((f) => f.assets), town.assets] : t.what === 'income' ? [of((f) => f.income), town.income] : t.what === 'owed' ? [of(owed), t.base ? town.debts : owed(town)]
    : [town.loans + of((f) => f.loans), town.assets + of((f) => f.assets)]
  const share = whole ? (part / whole) * 100 : part ? Infinity : 0
  const limit = t.percent ?? null
  return {
    text, value: Number.isFinite(share) ? percentText(share) : 'mehr als 100 %', limit: limit === null ? 'keine feste Grenze' : `${t.strict ? 'unter' : 'höchstens'} ${percentText(limit)}`,
    // Whole numbers, so that a share on the limit is not lost in the division.
    ok: limit === null ? null : t.strict ? part * 100 < limit * whole : part * 100 <= limit * whole,
  }
}
export interface DutyResult {
  years: { end: string; ways: TestResult[][]; held: number; missing: string[] }[]
  /** Null: the law leaves it to the town, or figures are missing. */
  exempt: boolean | null
  text: string
}
/** The size test of a state on this balance sheet date and the one before. */
export function sizeTest(rule: GroupRule, years: { end: string; town: SizeFigures | null; bodies: SizedBody[] }[]): DutyResult | null {
  if (!rule.exempt) return null
  const { need, ways, law } = rule.exempt
  const result = years.map(({ end, town, bodies }) => {
    const tested = town ? ways.map((way) => way.map((t) => runTest(t, town, bodies))) : []
    return { end, ways: tested, held: tested.filter((way) => way.every((t) => t.ok)).length, missing: town ? bodies.filter((b) => !b.figures).map((b) => b.name) : ['Jahresabschluss der Kommune'] }
  })
  const gaps = result.filter((y) => y.missing.length)
  if (!need) return { years: result, exempt: null, text: `Ob der Abschluss entfallen darf, entscheidet die Kommune selbst (${law}).` }
  if (gaps.length) return { years: result, exempt: null, text: `Für den ${gaps.map((y) => formatDate(y.end)).join(' und den ')} fehlen Zahlen: ${[...new Set(gaps.flatMap((y) => y.missing))].join(', ')}.` }
  const exempt = result.length === 2 && result.every((y) => y.held >= need)
  const wanted = need === 1 ? (ways.length === 1 ? 'das Merkmal' : 'eines der Merkmale') : `${need} von ${ways.length} Merkmalen`
  return { years: result, exempt, text: exempt ? `Befreit: An beiden Stichtagen ${need === 1 ? 'liegt' : 'liegen'} ${wanted} vor (${law}).` : `Nicht befreit: Dafür ${need === 1 ? 'müsste' : 'müssten'} an beiden Stichtagen ${wanted} vorliegen (${law}).` }
}

/** Whether a single body may be left out for its size; null when the state gives no number. */
export function minorTest(rule: GroupRule, body: SizeFigures, town: SizeFigures, all: SizeFigures[]): { ok: boolean; text: string } | null {
  if (!rule.minor) return null
  const { percent, never } = rule.minor
  if (never !== undefined) {
    const share = town.assets ? (body.assets / town.assets) * 100 : Infinity
    return { ok: body.assets <= never && share < percent, text: `Bilanzsumme ${formatCents(body.assets)} €, das sind ${percentText(share)} der Bilanzsumme der Kommune` }
  }
  const shares = (['assets', 'income', 'expenses'] as const).map((k) => { const whole = town[k] + sum(all.map((f) => f[k])); return whole ? (body[k] / whole) * 100 : 0 })
  return { ok: shares.every((s) => s < percent), text: `Bilanzsumme ${percentText(shares[0]!)}, Erträge ${percentText(shares[1]!)}, Aufwendungen ${percentText(shares[2]!)} aller Werte` }
}
