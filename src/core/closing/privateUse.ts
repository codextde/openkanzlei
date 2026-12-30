import { type Cents, percentOf, round } from '../money.ts'

export type Drive = 'normal' | 'electric' | 'hybrid'
export interface CarInput {
  listPrice: Cents
  drive: Drive
  /** Months with private use. */
  months: number
  /** Distance between home and business, and the days driven per month when below 15. */
  commuteKm: number
  commuteDays: number | null
  method: 'percent' | 'logbook'
  /** Logbook: kilometres in total, private and to the business. */
  km?: { total: number; private: number; commute: number }
  /** All costs of the car in the year with depreciation, and the part with input tax. */
  costs: Cents
  /** Depreciation inside the costs; for electric cars only the share of the list price counts (BMF of 5.11.2021, Rn. 13 and 15). */
  depreciation?: Cents
  costsWithVat: Cents
  vatRate: number
  /** Business use up to 50 %: the flat rule is not allowed (§ 6 Abs. 1 Nr. 4 Satz 2 EStG). */
  businessShare?: number
}
export interface CarResult {
  basis: Cents
  /** Private withdrawal without VAT. */
  withdrawal: Cents
  /** Part of it that VAT is charged on; above the withdrawal for electric cars, as VAT knows no reduced list price. */
  vatBase: Cents
  vat: Cents
  commute: Cents
  /** Commute that may not be deducted after the distance allowance. */
  commuteRefused: Cents
  capped: boolean
  notes: string[]
}

/** Share of the list price that counts, § 6 Abs. 1 Nr. 4 Satz 2 Nr. 1 bis 5 EStG. */
export function listPriceShare(drive: Drive, listPrice: Cents, acquired: string): number {
  if (drive === 'normal') return 1
  if (drive === 'hybrid') return 0.5
  const limit = acquired > '2025-06-30' ? 10_000_000 : acquired >= '2024-01-01' ? 7_000_000 : 6_000_000
  return listPrice <= limit ? 0.25 : 0.5
}

/** Distance allowance: 38 cents from the first kilometre since 2026, before that 30 cents up to 20 km and 38 cents above. */
export const distanceAllowance = (km: number, days: number, year: number): Cents => days * (year >= 2026 ? 38 * km : 30 * Math.min(20, km) + 38 * Math.max(0, km - 20))

export function privateCar(i: CarInput, acquired: string, year: number): CarResult {
  const notes: string[] = []
  const rounded = Math.floor(i.listPrice / 10_000) * 10_000
  const share = listPriceShare(i.drive, i.listPrice, acquired)
  const costs = i.costs - round((i.depreciation ?? 0) * (1 - share))
  const basis = Math.floor((rounded * share) / 10_000) * 10_000
  const workDays = i.commuteDays === null ? 15 * i.months : i.commuteDays * i.months
  if (i.method === 'logbook') {
    const km = i.km ?? { total: 0, private: 0, commute: 0 }
    if (km.total <= 0) return { basis, withdrawal: 0, vatBase: 0, vat: 0, commute: 0, commuteRefused: 0, capped: false, notes: ['Die gefahrenen Kilometer fehlen.'] }
    const part = (amount: Cents, driven: number) => round((amount * driven) / km.total)
    const vatBase = part(i.costsWithVat, km.private)
    if (i.drive !== 'normal' && !i.depreciation) notes.push('Bei Elektro- und Hybridfahrzeugen zählt die Abschreibung nur zu einem Viertel oder zur Hälfte (§ 6 Abs. 1 Nr. 4 Satz 3 EStG). Bitte die Abschreibung eintragen.')
    const commute = part(costs, km.commute)
    return { basis, withdrawal: part(costs, km.private), vatBase, vat: percentOf(vatBase, i.vatRate), commute, commuteRefused: Math.max(0, commute - distanceAllowance(i.commuteKm, workDays, year)), capped: false, notes }
  }
  if (i.businessShare !== undefined && i.businessShare <= 50) notes.push('Bei betrieblicher Nutzung bis 50 % ist die 1-%-Regelung nicht zulässig (§ 6 Abs. 1 Nr. 4 Satz 2 EStG).')
  let flat = round((basis * i.months) / 100)
  const commuteRate = i.commuteDays !== null && i.commuteDays < 15 ? 0.002 * i.commuteDays : 0.03
  let commute = round((basis * i.months * commuteRate * i.commuteKm) / 100)
  const capped = costs > 0 && flat + commute > costs
  if (capped) {
    notes.push(`Die Kosten des Fahrzeugs sind niedriger als der pauschale Wert. Angesetzt sind höchstens die Kosten (BMF vom 18.11.2009, Rz. 18${share < 1 ? '; Abschreibung nur zum Teil, BMF vom 5.11.2021, Rn. 13' : ''}).`)
    commute = round((commute * costs) / (flat + commute))
    flat = costs - commute
  }
  // The full list price also for electric cars; 20 % are taken off for costs without input tax (Abschn. 15.23 Abs. 5 UStAE).
  const vatBase = i.costsWithVat <= 0 ? 0 : capped ? round(flat * 0.8) : round((rounded * i.months * 0.8) / 100)
  return { basis, withdrawal: flat, vatBase, vat: percentOf(vatBase, i.vatRate), commute, commuteRefused: Math.max(0, commute - distanceAllowance(i.commuteKm, workDays, year)), capped, notes }
}
