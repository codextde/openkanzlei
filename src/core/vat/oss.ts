import data from '../../data/ust-codes-vat.json' with { type: 'json' }
import { type Cents, round, sum } from '../money.ts'
import { parsePeriod } from './periods.ts'

interface CountryRates {
  code: string
  iso: string
  name: string
  standard: number
  reduced: number[]
  superReduced?: number[]
  parking?: number[]
  regional?: { rate: number }[]
}
const rates = [...(data.rates as unknown as CountryRates[]), ...(data.other as unknown as CountryRates[])]
/** Greece is EL in VAT matters, GR elsewhere. */
const byCode = new Map(rates.flatMap((r) => [[r.code, r] as const, [r.iso ?? r.code, r] as const]))

export const ossCountries = rates.map((r) => ({ code: r.code, name: r.name }))
export const ossCountry = (code: string): CountryRates | undefined => byCode.get(code.toUpperCase())
export const ossRates = (code: string): number[] => {
  const c = ossCountry(code)
  return c ? [...new Set([c.standard, ...c.reduced, ...(c.superReduced ?? []), ...(c.parking ?? []), ...(c.regional ?? []).map((r) => r.rate)])] : []
}

/** 10,000 euros net a year across the EU (§ 3a Abs. 5, § 3c Abs. 4 UStG). */
export const ossThreshold: Cents = data.oss.threshold * 100

export interface OssSale {
  country: string | null
  rate: number | null
  /** What the customer paid, foreign tax included. */
  gross: Cents
  service: boolean
}
export interface OssLine {
  country: string
  rate: number
  service: boolean
  net: Cents
  tax: Cents
}

/** Splits the foreign tax off a gross price. */
export function ossSplit(gross: Cents, rate: number): { net: Cents; tax: Cents } {
  const tax = round((gross * rate) / (100 + rate))
  return { net: gross - tax, tax }
}

export function ossLines(sales: OssSale[]): OssLine[] {
  const groups = new Map<string, OssLine>()
  for (const s of sales) {
    const code = s.country ? ossCountry(s.country)?.code : undefined
    if (!code || code === 'DE' || !s.rate) continue
    const key = `${code}|${s.rate}|${s.service}`
    const line = groups.get(key) ?? { country: code, rate: s.rate, service: s.service, net: 0, tax: 0 }
    const { net, tax } = ossSplit(s.gross, s.rate)
    line.net += net
    line.tax += tax
    groups.set(key, line)
  }
  return [...groups.values()].filter((l) => l.net !== 0 || l.tax !== 0).sort((a, b) => a.country.localeCompare(b.country) || Number(b.service) - Number(a.service) || b.rate - a.rate)
}

export interface OssCorrection {
  /** Quarter that was reported wrongly. */
  period: string
  country: string
  before: Cents
  after: Cents
}

const amount = (cents: Cents) => (cents / 100).toFixed(2)

/** Upload file of the BZSt for the EU scheme, version 2.0: countries, services (2), goods sent from Germany (3), corrections (6). */
export function ossCsv(lines: OssLine[], corrections: OssCorrection[] = []): string {
  const countries = [...new Set([...lines.map((l) => l.country), ...corrections.map((c) => c.country)])].sort()
  const sale = (l: OssLine) => [l.service ? 2 : 3, l.country, l.rate === ossCountry(l.country)?.standard ? 'STANDARD' : 'REDUCED', l.rate.toFixed(2), amount(l.net), amount(l.tax)].join(',')
  return [
    '#v2.0',
    ...countries.map((c) => `1,${c}`),
    ...lines.filter((l) => l.service).map(sale),
    ...lines.filter((l) => !l.service).map(sale),
    ...corrections.map((c) => {
      const { year, number } = parsePeriod(c.period)
      return [6, c.country, year, number, amount(c.before), amount(c.after)].join(',')
    }),
  ].join('\n') + '\n'
}

/** Tax per country that differs from what was reported for a quarter. */
export function ossCorrections(period: string, filed: OssLine[], now: OssLine[]): OssCorrection[] {
  const taxOf = (lines: OssLine[], country: string) => sum(lines.filter((l) => l.country === country).map((l) => l.tax))
  return [...new Set([...filed, ...now].map((l) => l.country))]
    .sort()
    .map((country) => ({ period, country, before: taxOf(filed, country), after: taxOf(now, country) }))
    .filter((c) => c.before !== c.after)
}
