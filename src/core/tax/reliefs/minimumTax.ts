import data from '../../../data/steuer/meldungen.json'
import { type Cents, sum } from '../../money.ts'
import { emptyGlobe, type Globe } from './globe.ts'

const rules = data.minimumTax
type ByYear = Record<string, number>
/** One state of the group with the figures of the country report and those the tests need besides. */
export interface GroupState {
  id: string
  country: string
  revenue: Cents
  profit: Cents
  /** Income tax expense of the group accounts without uncertain positions (§ 87 Abs. 4 MinStG). */
  tax: Cents
  payroll: Cents
  /** Book value of tangible assets, average of both ends of the year. */
  assets: Cents
}
export interface HarbourResult {
  ok: boolean
  /** The first test that is met. */
  test: 'small' | 'rate' | 'routine' | null
  rate: number | null
  needed: number
  allowance: Cents
}
export const lastHarbourYear = 2027

/** CbCR safe harbour, § 84 Abs. 1 MinStG; `year`: calendar year in which the financial year begins. */
export function safeHarbour(s: GroupState, year: number): HarbourResult {
  const needed = (rules.transition as ByYear)[year] ?? 0
  const allowance = Math.round((s.payroll * ((rules.payroll as ByYear)[year] ?? 5) + s.assets * ((rules.assets as ByYear)[year] ?? 5)) / 100)
  const rate = s.profit > 0 ? (s.tax / s.profit) * 100 : null
  const test = !needed || year > lastHarbourYear ? null
    : s.revenue < rules.small.revenue * 100 && s.profit < rules.small.profit * 100 ? 'small' : rate !== null && s.tax * 100 >= s.profit * needed ? 'rate' : s.profit <= allowance ? 'routine' : null
  return { ok: test !== null, test, rate, needed, allowance }
}
/** Transition for minor activity abroad, § 83 Abs. 2 and 3 MinStG. */
export function minorActivity(states: GroupState[]): { ok: boolean; count: number; outside: Cents; home: string } {
  const home = states.toSorted((a, b) => b.assets - a.assets)[0]
  const outside = sum(states.filter((s) => s !== home).map((s) => s.assets))
  return { ok: states.length > 0 && states.length <= rules.minor.states && outside <= rules.minor.assets * 100, count: states.length, outside, home: home?.country ?? '' }
}

/** Notice of the head of the minimum tax group, § 3 Abs. 4 MinStG, in the order of the form of the BZSt. */
export const headReasons = {
  parent: '§ 3 Abs. 3 Satz 1: oberste Muttergesellschaft im Inland', common: '§ 3 Abs. 3 Satz 2: gemeinsame Muttergesellschaft aller inländischen Einheiten', named: '§ 3 Abs. 3 Satz 3: von der obersten Muttergesellschaft bestimmt', largest: '§ 3 Abs. 3 Satz 4: wirtschaftlich bedeutendste Einheit im Inland',
} as const
export interface HeadParty {
  name: string
  street: string
  zip: string
  city: string
  country: string
  taxNumber: string
  /** Wirtschafts-ID, or the foreign number of the parent. */
  otherNumber: string
}
export interface MinimumTax {
  /** Calendar year in which the financial year begins. */
  reason: keyof typeof headReasons
  filer: 'self' | 'agent'
  head: HeadParty
  parent: HeadParty
  contact: { name: string; phone: string; email: string }
  since: string
  states: GroupState[]
  /** Full calculation, where the simplification does not help. */
  globe: Globe
}
const nobody = (country = 'DE'): HeadParty => ({ name: '', street: '', zip: '', city: '', country, taxNumber: '', otherNumber: '' })
export const emptyMinimumTax = (year: number): MinimumTax => ({ reason: 'parent', filer: 'agent', head: nobody(), parent: nobody(''), contact: { name: '', phone: '', email: '' }, since: `${year}-01-01`, states: [], globe: emptyGlobe() })
export const emptyState = (id: string, country: string): GroupState => ({ id, country, revenue: 0, profit: 0, tax: 0, payroll: 0, assets: 0 })
