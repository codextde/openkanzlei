import rules from '../../data/lohn/tarif-regeln.json' with { type: 'json' }
import data from '../../data/lohn/tarif-tabellen.json' with { type: 'json' }
import type { Cents } from '../money.ts'
import type { EmployeeRecord } from './record.ts'
import type { AgreementKey, Tariff } from './tariff.ts'

/** Pay tables of the public service with the rules around them; sources stand in the data files. */

export const shippedTariffs: Tariff[] = (data.tables as unknown as Omit<Tariff, 'unit' | 'groups' | 'stepFrom' | 'timeUp'>[]).map((t) => ({ ...t, unit: 'month', stepFrom: 'month', timeUp: 'restart', groups: Object.keys(t.versions[0]!.amounts) }))
export const tariffsRead = data.read

interface Agreement {
  name: string
  /** Weeks of a month for the hourly pay (§ 24 Abs. 3). */
  weeks: number
  /** Employer's share of a savings contract for a full-time job. */
  vwl: Cents
  vwlEast?: { until: string; amount: Cents }
  /** Pool of the Leistungsentgelt in percent of last year's monthly pay; 0: none. */
  lob: number
  /** Pay the Jahressonderzahlung is taken from; missing: July to September. */
  base?: 'november' | 'autumn'
  /** Empty: the agreement has none. */
  yearly: { from: number; groups: Record<string, number>; care?: Record<string, number> }[]
  /** General groups the others are treated like. */
  like: Record<string, string>
  sources: { name: string; url: string }[]
}
const agreements = rules.agreements as unknown as Record<AgreementKey, Agreement>
export const agreement = (key: AgreementKey): Agreement => agreements[key]
/** Weeks of an average month for the hourly pay: as the agreement says, otherwise 4.35 (R 3b Abs. 2 LStR). */
export function monthWeeks(e: Pick<EmployeeRecord, 'tariff'>): number {
  const key = e.tariff && shippedTariffs.find((t) => t.id === e.tariff!.table)?.agreement
  return key ? agreements[key].weeks : 4.35
}

/** Percentage of the Jahressonderzahlung; `care`: hospitals and care homes (§ 52a BT-B). */
export function yearlyPercent(key: AgreementKey, group: string, year: number, care: boolean): number | null {
  const a = agreements[key]
  const rule = a.yearly.findLast((r) => r.from <= year)
  if (!rule) return null
  const list = Object.entries((care && rule.care) || rule.groups)
  const of = (g: string | undefined) => list.find(([names]) => g && names.split(' ').includes(g))?.[1]
  return of(group) ?? of(a.like[group]) ?? list.find(([names]) => names === '*')?.[1] ?? null
}

export interface FundRates {
  /** Levy (Umlage) of the employer, and the part the employee pays from the net pay; percent. */
  levy: number
  levyOwn: number
  /** Funded contributions of employer and employee (§ 3 Nr. 63 EStG). */
  capital: number
  capitalOwn: number
  /** Levy the employer taxes at 20 percent, at most, per month. */
  flatMonth: Cents
}
type Fund = { name: string; rates: ({ from: string } & Omit<FundRates, 'flatMonth'>)[]; flatMonth: Cents; sources: { name: string; url: string }[] }
export const funds = rules.funds as unknown as Record<'vbl-west' | 'vbl-ost', Fund>
export function fundRates(key: keyof typeof funds, month: string): FundRates | null {
  const rate = funds[key].rates.findLast((r) => r.from <= month)
  return rate ? { ...rate, flatMonth: funds[key].flatMonth } : null
}
export const levyTax = rules.levyTax
export const payLimits = rules.payLimit
