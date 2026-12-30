import data from '../../../data/steuer/meldungen.json'
import { type Cents, sum } from '../../money.ts'

export interface Quantity {
  material: string
  kg: number
}
const { plastic, packaging } = data
export const plasticKinds: [id: string, name: string, rate: number][] = plastic.rates as [string, string, number][]
export const packagingKinds: [id: string, name: string][] = packaging.materials as [string, string][]
export const quantitySources = { plastic: plastic.source, packaging: packaging.source }
/** Grams are kept, a float sum of kilograms is not. */
const total = (list: Quantity[]) => Math.round(sum(list.map((q) => q.kg * 1000))) / 1000

/** Yearly notice under § 11 EWKFondsG with the levy to expect (§§ 12, 14 EWKFondsG, § 2 EWKFondsV). */
export function plasticSheet(list: Quantity[]): { rows: { id: string; name: string; kg: number; rate: number; levy: Cents }[]; kg: number; levy: Cents; audit: boolean } {
  const rows = plasticKinds.map(([id, name, rate]) => {
    const kg = total(list.filter((q) => q.material === id))
    return { id, name, kg, rate, levy: Math.round(kg * rate * 100 + 1e-7) }
  }).filter((r) => r.kg > 0)
  const kg = total(list)
  // Below 100 kg, or when only bottles with a deposit are reported, nobody has to audit (§ 11 Abs. 4 EWKFondsG).
  return { rows, kg, levy: sum(rows.map((r) => r.levy)), audit: kg >= plastic.auditFrom && rows.some((r) => r.id !== 'deposit') }
}
/** Quantities by material for the data notice (§ 9 VerpackDG) and the test for the statement of completeness (§ 10 Abs. 4 VerpackDG). */
export function packagingSheet(list: Quantity[]): { rows: { id: string; name: string; kg: number }[]; kg: number; small: boolean; statement: boolean } {
  const of = (id: string) => total(list.filter((q) => q.material === id))
  const rows = packagingKinds.map(([id, name]) => ({ id, name, kg: of(id) })).filter((r) => r.kg > 0)
  const kg = total(list)
  const others = total(list.filter((q) => !['glass', 'paper', 'other'].includes(q.material)))
  return { rows, kg, small: kg < packaging.small, statement: of('glass') >= packaging.statement.glass || of('paper') >= packaging.statement.paper || others >= packaging.statement.others }
}
