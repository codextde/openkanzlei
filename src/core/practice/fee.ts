import { formatDate, formatMonth } from '../dates.ts'
import { ACTIVITIES, type Activity, type ClosingFigures, closingValue, type Edition, editionOf, fee, findActivity, invoice as feeSums } from '../fees/stbvv.ts'
import { type Cents, formatCents, percentOf, round, sum } from '../money.ts'
import { incomeReturn } from '../tax/incomeReturn.ts'
import { type OwnKind, owesTradeTax } from '../tax/legalForms.ts'
import type { LegalForm } from '../../server/module.ts'

export const lineKinds = { stbvv: 'Gebühr nach StBVV', hours: 'Stunden', flat: 'Pauschale', expense: 'Auslage' } as const
export type LineKind = keyof typeof lineKinds

export interface FeeLineInput {
  engagementId?: number | null
  kind: LineKind
  /** Activity of the StBVV: "33.1". */
  service?: string | null
  text: string
  /** Gegenstandswert in cents. */
  value?: number | null
  /** Tenths for value fees; otherwise cents per piece, unit of time, hour or unit. */
  rate?: number | null
  hectares?: number | null
  quantity: number
  minutes?: number | null
  /** Month of a monthly fee, "2026-11"; keeps a month from being billed twice. */
  period?: string | null
  /** Day of the order: decides which version of the StBVV counts (§ 41). */
  ordered?: string | null
}
export interface FeeLine extends FeeLineInput {
  law: string | null
  table: string | null
  fullFee: Cents | null
  amount: Cents
  /** How the amount comes about, printed below the text (§ 9 Abs. 2 StBVV). */
  detail: string | null
  warnings: string[]
}

const hours = (minutes: number) => `${(minutes / 60).toLocaleString('de-DE', { maximumFractionDigits: 2 })} Stunden`
const plain = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 4 })

/** Lines from a legal matter end in their rule, expenses with the day behind it. */
const byRvg = / RVG( \([\d.]+\))?$/

export function computeLine(i: FeeLineInput): FeeLine {
  const base = { ...i, law: null, table: null, fullFee: null, detail: null, warnings: [] as string[] }
  const edition = editionOf(i.ordered, i.period)
  if (i.kind === 'hours') return { ...base, law: 'Vergütungsvereinbarung, § 4 StBVV', amount: round(((i.minutes ?? 0) * (i.rate ?? 0)) / 60), detail: `${hours(i.minutes ?? 0)} zu ${formatCents(i.rate ?? 0)} €` }
  // Lines from a legal matter carry their rule in the text (§ 10 Abs. 2 RVG).
  // § 14 StBVV, the flat fee for a year or longer, ended with the version of 2020; since then § 4 covers it.
  if (i.kind === 'flat') return { ...base, law: byRvg.test(i.text) ? null : i.period && edition === '2020-07-01' ? '§ 14 StBVV' : 'Vergütungsvereinbarung, § 4 StBVV', amount: round(i.quantity * (i.rate ?? 0)), detail: i.quantity === 1 ? null : `${plain(i.quantity)} × ${formatCents(i.rate ?? 0)} €` }
  if (i.kind === 'expense') return { ...base, law: byRvg.test(i.text) ? null : '§§ 3, 17, 18 StBVV', amount: round(i.quantity * (i.rate ?? 0)), detail: i.quantity === 1 ? null : `${plain(i.quantity)} × ${formatCents(i.rate ?? 0)} €` }
  const activity = i.service ? findActivity(i.service, edition) : undefined
  if (!activity) return { ...base, amount: 0, warnings: [i.service && findActivity(i.service) ? 'Diese Gebühr gibt es erst seit dem 1. Juli 2025. Für ältere Aufträge gilt die Fassung davor (§ 41 StBVV).' : 'Bitte eine Gebühr der StBVV wählen.'] }
  const result = fee({ paragraph: activity.id, value: i.value ?? undefined, tenths: i.rate ?? undefined, hectares: i.hectares ?? undefined, count: i.quantity, minutes: activity.time ? (i.minutes ?? 0) : undefined, ordered: i.ordered, month: i.period })
  const warnings = result.warnings.filter((w) => w !== activity.note)
  if (activity.table && activity.table !== 'Da' && (i.value == null || (!i.value && !activity.minimum))) warnings.push(activity.minimum ? 'Der Gegenstandswert fehlt, gerechnet ist mit dem Mindestwert.' : 'Der Gegenstandswert fehlt.')
  return { ...base, rate: result.rate, value: i.value == null ? null : (result.value ?? null), quantity: activity.time ? 1 : i.quantity, law: result.law, table: activity.table ?? null, fullFee: result.fullFee ?? null, amount: result.fee, detail: result.explanation.replaceAll(' x ', ' × ').replaceAll(' Euro', ' €'), warnings }
}

/** § 16 StBVV: 20 % of the fees, at most 20 euros, for each matter on the invoice. */
export function postage(lines: Pick<FeeLine, 'kind' | 'amount' | 'engagementId'>[]): { amount: Cents; matters: number } {
  const matters = Map.groupBy(lines.filter((l) => l.kind === 'stbvv' || l.kind === 'hours'), (l) => l.engagementId ?? 0)
  const parts = [...matters.values()].map((list) => feeSums(list.map((l) => l.amount), { vatPercent: 0 }).expenses)
  return { amount: sum(parts), matters: parts.filter((p) => p > 0).length }
}

export interface Totals {
  net: Cents
  vat: Cents
  gross: Cents
}
export function totals(amounts: Cents[], vatRate: number): Totals {
  const net = sum(amounts)
  const vat = percentOf(net, vatRate)
  return { net, vat, gross: net + vat }
}

/** One entry of an engagement's fee plan; empty value and rate mean: from the books, middle of the range. */
export interface PlannedService {
  service: string
  value: number | null
  rate: number | null
  quantity: number
  /** Farm land for table D (§ 39 Abs. 6); empty: from the farming pack. */
  hectares?: number | null
}
export const monthlyServices = ['33.1', '33.2', '33.3', '33.4', '33.5', '34.2', '34.3', '34.4', '24.1.7', '24.1.15']

/** § 39 Abs. 2 StBVV: the books of a farm are paid by the year. */
export const yearlyBooks = ['39.2.1', '39.2.2', '39.2.3', '39.2.4']

/** What decides about the usual fees; the optional facts come from the tax module. */
export interface FeeClient {
  legalForm: LegalForm
  profitMethod: string
  vatMethod: string
  tradeTaxRate: number | null
  /** Kind of income of a sole owner or a partnership. */
  income?: OwnKind | null
  /** Files a trade tax return. */
  tradeTax?: boolean
  /** Profit of a farm by average rates (§ 13a EStG). */
  flat?: boolean
  /** The profit of a sole owner is also assessed on its own (§ 180 AO). */
  assessed?: boolean
  /** A partnership taxed like a corporation (§ 1a KStG). */
  option?: boolean
}
export function defaultServices(kind: string, c: FeeClient): PlannedService[] {
  const of = (...ids: (string | false)[]): PlannedService[] => ids.filter((id): id is string => Boolean(id)).map((service) => ({ service, value: null, rate: null, quantity: 1 }))
  const own = incomeReturn(c.legalForm)
  const farm = c.income === 'farm'
  if (kind === 'bookkeeping') return of(farm ? '39.2.1' : '33.1')
  if (kind === 'payroll') return of('34.2')
  if (kind === 'accounts') {
    if (farm && c.flat) return of('26.1')
    // § 25 is for profits, § 27 for rent and capital; § 39 replaces § 35 but not § 25.
    const main = c.profitMethod === 'euer' ? of(c.income === 'rent' || c.income === 'capital' ? '27.1' : '25.1') : farm ? of('39.3.2', '39.3.3') : of('35.1.1a', own === 'kst' && '35.1.1b', '35.1.3a')
    return [...main, ...of(Boolean(c.flat) && '26.1')]
  }
  if (kind === 'returns') return of(c.option ? '24.1.3' : own !== null && { est: '24.1.1', fest: '24.1.2', kst: '24.1.3' }[own], Boolean(c.assessed) && own === 'est' && '24.1.2', (c.tradeTax ?? (c.tradeTaxRate !== null && owesTradeTax(c.legalForm, c.tradeTaxRate, c.income ?? undefined))) && '24.1.5', c.vatMethod !== 'none' && c.legalForm !== 'privat' && '24.1.8')
  return []
}

/** Figures of one year, each worked out when a fee needs it; null where nothing is known. */
export interface Figures {
  year: number
  /** Turnover, all income, all costs and wages as booked. */
  books: () => { turnover: Cents; income: Cents; expenses: Cents; wages: Cents } | null
  closing: () => ClosingFigures | null
  /** Positive income (§ 24 Abs. 1 Nr. 1, 2) or the income of a company before losses (Nr. 3). */
  income: () => Cents | null
  /** Gewerbeertrag before the allowance and losses. */
  tradeIncome: () => Cents | null
  /** Rent or, when higher, the costs of the one property. */
  rent: () => Cents | null
  /** § 39 Abs. 5 and 6, § 26 StBVV; null without a farm. */
  farm: () => { hectares: number; turnover: Cents; deposits: Cents; expenses: Cents; withdrawals: Cents; flat: Cents | null } | null
}
/** Land of a farm that counts for table D. */
export const hectaresOf = (service: string, f: Figures): number | null => (service.startsWith('39.') ? (f.farm()?.hectares ?? null) : null)
/** Gegenstandswert after the rule of the activity; null where only the adviser knows it. */
export function valueOf(service: string, f: Figures, edition: Edition): Cents | null {
  const [section] = service.split('.')
  const positive = (n: Cents | null) => (n === null ? null : Math.max(0, n))
  if (section === '35' && service !== '35.1.4' && service !== '35.1.5') {
    const closing = f.closing()
    return closing && closingValue(closing).value
  }
  if (['24.1.1', '24.1.2', '24.1.3'].includes(service)) return positive(f.income())
  if (service === '24.1.5') return positive(f.tradeIncome())
  if (service === '27.1') return f.rent()
  if (service === '26.1') return positive(f.farm()?.flat ?? null)
  if (service.startsWith('39.2') || service.startsWith('39.3')) {
    const farm = f.farm()
    if (!farm) return null
    const value = Math.max(farm.turnover + farm.deposits, farm.expenses + farm.withdrawals)
    return service.startsWith('39.3') && value > 10_000_000 ? round((value + 10_000_000) / 2) : value
  }
  if (section !== '33' && section !== '25' && !['24.1.7', '24.1.8', '24.1.15'].includes(service)) return null
  const books = f.books()
  if (!books) return null
  // § 33 Abs. 6: the turnover, since July 2025 with all other income.
  if (section === '33') return Math.max(edition === '2020-07-01' ? books.turnover : books.income, books.expenses)
  if (section === '25') return Math.max(books.income, books.expenses)
  if (service === '24.1.15') return round((books.wages * 0.2) / 12)
  return round(books.turnover / 10 / (service === '24.1.7' ? 12 : 1))
}

export const activityLabel = (service: string): string => findActivity(service)?.label ?? service
export const lawLabel = (id: string): string => {
  const [section, sub, no] = id.split('.')
  return `§ ${section}${sub ? ` Abs. ${sub}` : ''}${no ? ` Nr. ${no}` : ''}`
}
export const activities: readonly Activity[] = ACTIVITIES
export { type Edition, editionOf, findActivity, timeFee } from '../fees/stbvv.ts'

/** "1. Januar 2026 bis 31. Dezember 2026" is what § 14 Abs. 4 Nr. 6 UStG wants to know. */
export const spanLabel = (from: string | null, to: string | null): string => (!from && !to ? '' : !from || !to || from === to ? formatDate(from ?? to) : from.endsWith('-01') && to.slice(0, 7) === from.slice(0, 7) && Number(to.slice(8)) >= 28 ? formatMonth(from) : `${formatDate(from)} bis ${formatDate(to)}`)
