import data from '../../data/ust-codes-vat.json' with { type: 'json' }
import type { IsoDate } from '../dates.ts'
import { type Cents, round, sum } from '../money.ts'
import type { VatCode } from './codes.ts'
import { parsePeriod } from './periods.ts'

interface CountryRates {
  code: string
  iso: string
  name: string
  standard: number
  reduced: number[]
  superReduced?: number[]
  parking?: number[]
  regional?: { rate: number; region: string }[]
  /** The rates are checked for sales since that day. */
  confirmedFrom?: IsoDate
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

/** What is wrong with the rate of a sale into a country; null when it applies there. Rates change, so what was sold before they were checked is only a warning. */
export function ossRateProblem(code: string, rate: number, day: IsoDate): { level: 'error' | 'warning'; message: string } | null {
  const c = ossCountry(code)
  if (!c) return null
  const percent = (n: number) => `${n.toLocaleString('de-DE')} %`
  const usual = [c.standard, ...c.reduced, ...(c.superReduced ?? []), ...(c.parking ?? [])]
  if (usual.includes(rate)) return null
  const region = c.regional?.find((r) => r.rate === rate)
  if (region) return { level: 'warning', message: `${percent(rate)} gilt in ${c.name} nur in einzelnen Gebieten: ${region.region}. Sonst sind es ${percent(c.standard)}.` }
  return { level: day >= (c.confirmedFrom ?? '9999') ? 'error' : 'warning', message: `Den Steuersatz ${percent(rate)} gibt es in ${c.name} nicht. Der normale Satz ist ${percent(c.standard)}${c.reduced.length ? `, ermäßigt ${c.reduced.map(percent).join(' oder ')}` : ''}.` }
}

/** 10,000 euros net a year across the EU (§ 3a Abs. 5, § 3c Abs. 4 UStG, from 2027 § 3f UStG). */
export const ossThreshold: Cents = data.oss.threshold * 100
/** From then on the registration for the EU scheme gives up the threshold (§ 3f Satz 4 UStG). */
export const waiverSince: IsoDate = data.oss.waiverSince
export const thresholdLaw = (day: IsoDate): string => (day >= waiverSince ? '§ 3f UStG' : '§ 3c Abs. 4 UStG')

/** From then on small businesses are shut out of the scheme for imports (§ 18k Abs. 1 Satz 4 UStG, Art. 14 Nr. 14 JStG 2026). */
export const smallNoImport: IsoDate = '2027-01-01'

export interface OssSpan {
  from: IsoDate
  until: IsoDate | null
}
export const inSpan = (span: OssSpan | null, day: IsoDate): boolean => span !== null && day >= span.from && (!span.until || day <= span.until)
/** Days on which the registration for the EU scheme gives up the threshold (§ 3f Satz 4 UStG): before 2027 it did not. */
export const ossWaiver = (registration: OssSpan | null): OssSpan | null =>
  !registration || (registration.until && registration.until < waiverSince) ? null : { from: registration.from > waiverSince ? registration.from : waiverSince, until: registration.until }

/** eu: § 18j UStG. import: goods from third countries up to 150 euros a consignment, § 18k UStG. nonEu: services of businesses outside of the EU, § 18i UStG. */
export const ossSchemes = {
  eu: { code: 'OSS', rhythm: 'quarter', title: 'One-Stop-Shop' },
  import: { code: 'IOSS', rhythm: 'month', title: 'One-Stop-Shop, Import' },
  nonEu: { code: 'OSSN', rhythm: 'quarter', title: 'One-Stop-Shop, Nicht-EU-Regelung' },
} as const satisfies Record<string, { code: VatCode; rhythm: 'month' | 'quarter'; title: string }>
export type OssScheme = keyof typeof ossSchemes
/** Highest value of a consignment without the tax (§ 18k Abs. 1 UStG). */
export const importLimit: Cents = 15_000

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

/** Sales to customers in Germany are part of the import and the non-EU scheme; under the EU scheme they stay in the German return. */
export function ossLines(sales: OssSale[], scheme: OssScheme = 'eu'): OssLine[] {
  const groups = new Map<string, OssLine>()
  for (const s of sales) {
    const code = s.country ? ossCountry(s.country)?.code : undefined
    if (!code || (scheme === 'eu' && code === 'DE') || !s.rate) continue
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
  /** Quarter or month that was reported wrongly. */
  period: string
  country: string
  before: Cents
  after: Cents
}

const amount = (cents: Cents) => (cents / 100).toFixed(2)

/**
 * Upload file of the BZSt. EU scheme, version 2.0: countries (1), services (2), goods sent from Germany (3), corrections (6).
 * Import and non-EU scheme, version 3.0: countries (1), sales (2), corrections (3).
 */
export function ossCsv(lines: OssLine[], corrections: OssCorrection[] = [], scheme: OssScheme = 'eu'): string {
  const countries = [...new Set([...lines.map((l) => l.country), ...corrections.map((c) => c.country)])].sort()
  const sale = (l: OssLine) => [scheme === 'eu' && !l.service ? 3 : 2, l.country, l.rate === ossCountry(l.country)?.standard ? 'STANDARD' : 'REDUCED', l.rate.toFixed(2), amount(l.net), amount(l.tax)].join(',')
  const correction = (c: OssCorrection) => {
    const { year, number } = parsePeriod(c.period)
    return [scheme === 'eu' ? 6 : 3, c.country, year, number, amount(c.before), amount(c.after)].join(',')
  }
  return [
    ...(scheme === 'eu' ? ['#v2.0'] : ['#v3.0', '#ve3.3.0']),
    ...countries.map((c) => `1,${c}`),
    ...(scheme === 'eu' ? [...lines.filter((l) => l.service), ...lines.filter((l) => !l.service)] : lines).map(sale),
    ...(scheme === 'eu' ? corrections : corrections.toSorted((a, b) => a.country.localeCompare(b.country) || a.period.localeCompare(b.period))).map(correction),
  ].join('\n') + '\n'
}

/** Tax per country that differs from what was reported for a period. */
export function ossCorrections(period: string, filed: OssLine[], now: OssLine[]): OssCorrection[] {
  const taxOf = (lines: OssLine[], country: string) => sum(lines.filter((l) => l.country === country).map((l) => l.tax))
  return [...new Set([...filed, ...now].map((l) => l.country))]
    .sort()
    .map((country) => ({ period, country, before: taxOf(filed, country), after: taxOf(now, country) }))
    .filter((c) => c.before !== c.after)
}
