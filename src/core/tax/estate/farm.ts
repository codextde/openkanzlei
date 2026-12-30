import data from '../../../data/steuer/erbschaft-luf.json'
import type { IsoDate } from '../../dates.ts'
import { type Cents, formatEuro, round, sum } from '../../money.ts'
import { down, german, positive, type Step, up } from './params.ts'
import { type FarmJoint, jointDebts, livestockLimits, type Portion, splitFarm } from './farmJoint.ts'
import type { Property } from './property.ts'
import { valueProperty } from './rights.ts'

export const farmForms = { field: 'Ackerbau', dairy: 'Milchvieh', forage: 'Sonstiger Futterbau', pigs: 'Veredlung', plantMix: 'Pflanzenbau-Verbund', animalMix: 'Vieh-Verbund', mixed: 'Pflanzen- und Viehverbund' } as const
export type FarmForm = keyof typeof farmForms
export const farmSizes = ['Kleinbetrieb, unter 40 EGE', 'Mittelbetrieb, 40 bis 100 EGE', 'Großbetrieb, über 100 EGE'] as const
export const farmGroups = { agriculture: 'Landwirtschaft', forest: 'Forstwirtschaft', wine: 'Weinbau', garden: 'Gartenbau', special: 'Hopfen, Spargel, Tabak', other: 'Sonstige Nutzung', side: 'Nebenbetrieb', quarry: 'Abbauland', poor: 'Geringstland', waste: 'Unland' } as const
export type FarmGroup = keyof typeof farmGroups
export const forestAges = ['1 bis 20 Jahre', '21 bis 40 Jahre', '41 bis 60 Jahre', '61 bis 80 Jahre', '81 bis 100 Jahre', '101 bis 120 Jahre', '121 bis 140 Jahre', '141 bis 160 Jahre', '161 bis 180 Jahre', 'über 180 Jahre'] as const

const trees = { beech: 'Buche', oak: 'Eiche', spruce: 'Fichte', pine: 'Kiefer' } as const
const quality = ['I. Ertragsklasse und besser', 'II. Ertragsklasse', 'III. Ertragsklasse und schlechter']
/** Codes that can be chosen for each kind of use. */
export const farmCodes: Partial<Record<FarmGroup, Record<string, string>>> = {
  forest: { ...Object.fromEntries(Object.entries(trees).flatMap(([key, name]) => quality.map((q, n) => [`${key}${n + 1}`, `${name}, ${q}`]))), other: 'Übrige forstwirtschaftliche Fläche' },
  wine: { bottle: 'Flaschenwein', barrel: 'Fasswein', grapes: 'Trauben' },
  garden: { vegetables: 'Gemüse im Freiland', vegetablesGlass: 'Gemüse unter Glas', flowers: 'Blumen im Freiland', flowersGlass: 'Blumen unter Glas', nursery: 'Baumschule', fruit: 'Obst' },
  special: { hops: 'Hopfen', asparagus: 'Spargel', tobacco: 'Tabak' },
}
export const regions: string[] = data.regions
type MarginRow = [code: string, name: string, group: 'field' | 'dairy' | 'forage' | 'pigs', unit: string, value: number | number[]]
export const margins = data.margins as unknown as MarginRow[]
export const livestockUnits = data.livestock.units as unknown as [string, number][]

export interface FarmUse {
  id: string
  group: FarmGroup
  code: string
  /** Forest: age class 1 to 10. */
  age: number
  /** m² */
  owned: number
  worked: number
  /** Other uses: average profit of five years for each hectare after wages of the family (§ 163 Abs. 2, 8 BewG). */
  profit: Cents
  /** Other uses and side businesses: market value of machines and stock. */
  stock: Cents
  /** Einzelertragswert (§ 163 Abs. 8 BewG): regular result of up to five years, and the wage for work nobody is paid for. */
  results?: (Cents | null)[]
  wage?: Cents
  /** Shared farm: partner who owns the land; empty for the company. */
  owner?: string
}
export interface FarmHome {
  id: string
  /** Property whose data are used; its value goes into the farm. */
  property: string
  use: 'owner' | 'staff'
  /** Built area in m². */
  built: number
  near: boolean
  debts: Cents
  owner?: string
}
export interface Farm {
  id: string
  name: string
  place: string
  register: string
  taxOffice: string
  region: string
  form: 'auto' | FarmForm
  size: 'auto' | 0 | 1 | 2
  margins: { code: string; amount: number }[]
  uses: FarmUse[]
  animals: { unit: string; count: number }[]
  /** Debts of the business part. */
  debts: Cents
  /** Stückländerei: let for at least 15 more years (§ 160 Abs. 7 BewG). */
  leasedOut: boolean
  homes: FarmHome[]
  /** Proof of a lower value of the business part (§ 165 Abs. 3 BewG). */
  lower: Cents
  liquidation: { landValue: Cents; other: Cents }
  joint?: FarmJoint | null
}
export const emptyFarm = (id: string): Farm => ({ id, name: '', place: '', register: '', taxOffice: '', region: 'Oberbayern', form: 'auto', size: 'auto', margins: [], uses: [], animals: [], debts: 0, leasedOut: false, homes: [], lower: 0, liquidation: { landValue: 0, other: 0 } })

export interface FarmResult {
  value: Cents | null
  /** Wirtschaftsteil, the part that can be favoured under §§ 13a, 13b ErbStG. */
  business: Cents | null
  going: Cents
  minimum: Cents
  liquidation: Cents
  homes: { id: string; property: string; use: 'owner' | 'staff'; value: Cents | null }[]
  /** Shared farm: what belongs to each partner; `value`, `business` and `homes` are then the part that passes. */
  portions: Portion[]
  margin: Cents
  form: FarmForm | null
  size: 0 | 1 | 2 | null
  steps: Step[]
  notes: string[]
  missing: string[]
}
const K = data.factor
const ha = (m2: number) => `${german(m2 / 10_000, 2)} ha`

/** Standard margins, form and size of the agricultural use (§ 163 Abs. 3 BewG, R B 163 (3) ErbStR). */
export function classify(f: Farm): { margin: Cents; form: FarmForm | null; size: 0 | 1 | 2 | null; units: number } {
  const at = Math.max(0, regions.indexOf(f.region))
  const grazing = f.margins.some((m) => /^J\/0[1-9]|^J[ma]|^J\/10/.test(m.code) && m.amount > 0)
  const by = { field: 0, dairy: 0, forage: 0, pigs: 0 }
  for (const m of f.margins) {
    const row = margins.find((r) => r[0] === m.code)
    if (!row || (grazing && row[3] === 'ha' && row[2] === 'forage')) continue
    by[row[2]] += round(((typeof row[4] === 'number' ? row[4] : row[4][at]!) * m.amount * 100) / (row[3] === '100 Tiere' ? 100 : 1))
  }
  const forage = by.forage + by.dairy
  const margin = by.field + forage + by.pigs
  const units = margin / 100 / data.egeDivisor
  const third = margin / 3
  const auto: FarmForm | null = !margin
    ? null
    : by.field > 2 * third ? 'field' : forage > 2 * third ? (by.dairy * 3 > forage * 2 ? 'dairy' : 'forage') : by.pigs > 2 * third ? 'pigs'
      : by.field > third && forage <= third && by.pigs <= third ? 'plantMix' : by.field <= third ? 'animalMix' : 'mixed'
  const [small, big] = data.sizes as [number, number]
  return { margin, units, form: f.form === 'auto' ? auto : f.form, size: f.size !== 'auto' ? f.size : !margin ? null : units < small ? 0 : units <= big ? 1 : 2 }
}

/** Profit, rent and stock for each hectare in euros. */
function rates(u: FarmUse, region: string, form: FarmForm | null, size: 0 | 1 | 2 | null): [number, number, number] | null {
  switch (u.group) {
    case 'agriculture': return form && size !== null ? ((data.agriculture as Record<string, number[][][]>)[region]![Object.keys(farmForms).indexOf(form)]![size] as [number, number, number]) : null
    case 'forest': {
      const tree = u.code.slice(0, -1) as keyof typeof trees
      const cls = Number(u.code.at(-1)) - 1
      return trees[tree] ? [data.forest.profit[tree][cls]!, data.forest.rent, data.forestStock[tree][cls]![u.age - 1] ?? 0] : [data.forest.profit.other[0]!, data.forest.rent, 0]
    }
    case 'wine': return (data.wine as unknown as Record<string, [number, number, number]>)[u.code] ?? null
    case 'garden': return (data.garden as unknown as Record<string, [number, number, number]>)[u.code] ?? null
    case 'special': return (data.special as unknown as Record<string, [number, number, number]>)[u.code] ?? null
    case 'quarry': return [data.quarry.profit, data.quarry.rent, 0]
    case 'poor': return [data.poorLand, data.poorLand, 0]
    case 'other': return [u.profit / 100, data.otherRent, 0]
    case 'side': return [0, 0, 0]
    case 'waste': return [0, 0, 0]
  }
}

/** Average yearly profit after the wage, H B 163 (8) ErbStH; null when no year is entered. */
export function ownProfit(u: Pick<FarmUse, 'results' | 'wage'>): Cents | null {
  const known = (u.results ?? []).filter((r) => r !== null)
  return known.length ? round(sum(known) / known.length) - (u.wage ?? 0) : null
}

/** § 169 Abs. 1 BewG with Anlage 19: livestock units kept and the most that still counts as farming. */
export function livestock(animals: Farm['animals'], hectares: number): { units: number; limit: number } {
  let rest = hectares
  let limit = 0
  for (const [size, each] of data.livestock.steps as [number | null, number][]) {
    const part = Math.min(rest, size ?? Infinity)
    limit += part * each
    rest -= part
  }
  return { units: round(sum(animals.map((a) => a.count * (livestockUnits.find(([name]) => name === a.unit)?.[1] ?? 0))), 2), limit: round(limit, 2) }
}

/** Grundbesitzwert of a farm, §§ 158 to 175 BewG. */
export function valueFarm(f: Farm, date: IsoDate, properties: Property[]): FarmResult {
  const steps: Step[] = []
  const notes: string[] = []
  const missing: string[] = []
  const { margin, form, size, units } = classify(f)
  const agrarian = f.uses.some((u) => u.group === 'agriculture')
  if (agrarian) {
    if (margin) steps.push({ label: 'Summe der Standarddeckungsbeiträge', law: '§ 163 Abs. 3 BewG, Anlage 2 zu R B 163 ErbStR', amount: margin }, { label: `Betriebsgröße ${german(units, 2, 2)} EGE`, law: '§ 163 Abs. 3 Satz 4 BewG', text: size === null ? '' : farmSizes[size]!.split(',')[0]! })
    if (form) steps.push({ label: `Betriebsform in ${f.region}`, law: 'R B 163 Abs. 3 ErbStR', text: farmForms[form] })
    if (!form || size === null) missing.push('Standarddeckungsbeiträge oder Betriebsform und Größe der landwirtschaftlichen Nutzung')
  }
  if (!f.uses.length) missing.push('Nutzungen mit Fläche')
  let going = 0
  const grounds: { owner: string; value: number }[] = []
  let stock = 0
  const goingSteps: Step[] = []
  const minimumSteps: Step[] = []
  for (const u of f.uses) {
    const r = rates(u, f.region, form, size)
    const name = u.group === 'other' ? u.code || farmGroups.other : [farmGroups[u.group], farmCodes[u.group]?.[u.code]].filter(Boolean).join(', ')
    if (!r) {
      if (u.group !== 'agriculture') missing.push(`Art der Nutzung: ${name}`)
      continue
    }
    const value = (euro: number, area: number) => round(((euro * 1000 * area) / 10_000) * K) / 10 // cents
    const [profit, rent, equipment] = r
    const single = ['other', 'side', 'quarry'].includes(u.group)
    const own = single ? ownProfit(u) : null
    if (u.group === 'side' && own === null) missing.push(`Ergebnisse von fünf Jahren: ${name}`)
    const parts = [own === null ? value(profit, u.owned) : own * K, value(rent, u.owned), single ? u.stock : value(equipment, u.worked)] as const
    going += parts[0]
    grounds.push({ owner: u.owner ?? '', value: parts[1] })
    stock += parts[2]
    if (own !== null) goingSteps.push({ label: `${name}: Reingewinn ${formatEuro(own)} im Jahr × ${german(K)}`, law: '§ 163 Abs. 8, 11 BewG', text: formatEuro(round(parts[0])) })
    else goingSteps.push({ label: `${name}: ${ha(u.owned)} × ${german(profit, 0, 2)} € × ${german(K)}`, law: '§ 163 BewG', text: formatEuro(round(parts[0])) })
    if (u.group !== 'side') minimumSteps.push({ label: `${name}: Boden ${ha(u.owned)} × ${german(rent, 0, 2)} € × ${german(K)}`, law: '§ 164 Abs. 2, 3 BewG', text: formatEuro(round(parts[1])) })
    if (parts[2]) minimumSteps.push({ label: single ? `${name}: Besatzkapital zum gemeinen Wert` : `${name}: Besatzkapital ${ha(u.worked)} × ${german(equipment, 0, 2)} € × ${german(K)}`, law: '§ 164 Abs. 4, 5 BewG', text: formatEuro(round(parts[2])) })
  }
  const near = (cents: number) => round(cents / 100) * 100
  going = near(going)
  const livestockOnly = f.joint?.kind === 'livestock'
  const debts = f.debts + jointDebts(f.joint)
  const minimum = positive(near(sum(grounds.map((g) => g.value)) + stock - debts))
  if (livestockOnly) notes.push('Eine gemeinschaftliche Tierhaltung zählt mit dem Mindestwert (R B 164 Abs. 10 ErbStR).')
  if (!f.leasedOut && !livestockOnly) steps.push(...goingSteps, { label: 'Wirtschaftswert', law: '§ 163, § 165 Abs. 1 BewG', amount: going })
  else if (f.leasedOut) notes.push('Stückländereien zählen nur mit dem Mindestwert (§ 162 Abs. 2 BewG).')
  steps.push(...minimumSteps)
  if (debts) steps.push({ label: 'Verbindlichkeiten des Wirtschaftsteils', law: '§ 164 Abs. 6 BewG', text: formatEuro(-debts) })
  steps.push({ label: 'Mindestwert', law: '§ 164 BewG', amount: minimum })
  let business: Cents | null = missing.length ? null : f.leasedOut || livestockOnly ? minimum : Math.max(going, minimum)
  if (f.lower > 0 && (business === null || f.lower < business)) {
    business = f.lower
    missing.length = 0
    steps.push({ label: 'Nachgewiesener niedrigerer Wert', law: '§ 165 Abs. 3 BewG', amount: business })
  }
  if (business !== null) steps.push({ label: 'Wert des Wirtschaftsteils', law: '§ 165 Abs. 2 BewG', amount: business, strong: true })
  const cut = 1 - data.liquidationPercent / 100
  const liquidation = f.liquidation.landValue + f.liquidation.other > 0 ? positive(near(f.liquidation.landValue * cut) + near(f.liquidation.other * cut) - debts) : 0
  if (liquidation) notes.push(`Bei einem Verkauf innerhalb von ${data.keepYears} Jahren tritt rückwirkend der Liquidationswert von ${formatEuro(liquidation)} an die Stelle des Wirtschaftsteils (§ 162 Abs. 3, § 166 BewG).`)

  let homes = (f.leasedOut ? [] : f.homes).map((h) => {
    const p = properties.find((x) => x.id === h.property)
    if (!p) return { id: h.id, property: h.property, use: h.use, value: null }
    const limit = h.built > 0 ? h.built * data.landTimesBuilt : p.area
    const r = valueProperty({ ...p, area: Math.min(p.area, limit) }, date)
    const name = h.use === 'owner' ? 'Wohnteil' : 'Betriebswohnung'
    if (r.value === null) {
      missing.push(...r.missing.map((m) => `${name} ${p.name}: ${m}`))
      return { id: h.id, property: h.property, use: h.use, value: null }
    }
    const proven = r.value !== r.statutory
    const discount = h.near && !proven ? up((r.value * data.nearHofPercent) / 100) : 0
    const value = positive(down(r.value) - discount - h.debts)
    if (p.area > limit) steps.push({ label: `${name} ${p.name}: Boden höchstens ${data.landTimesBuilt} × ${german(h.built)} m²`, law: '§ 167 Abs. 2 BewG', text: `${german(limit)} m²` })
    steps.push({ label: `${name} ${p.name}`, law: '§ 167 Abs. 1 BewG', amount: r.value })
    if (discount) steps.push({ label: `Ermäßigung ${data.nearHofPercent} % wegen der Nähe zur Hofstelle`, law: '§ 167 Abs. 3 BewG', amount: -discount })
    if (h.debts) steps.push({ label: 'Verbindlichkeiten', law: '§ 168 Abs. 1 BewG', amount: -h.debts })
    return { id: h.id, property: h.property, use: h.use, value }
  })
  let value = business === null || homes.some((h) => h.value === null) ? null : business + sum(homes.map((h) => h.value!))
  if (value !== null) steps.push({ label: 'Grundbesitzwert des Betriebs', law: '§ 168 BewG', amount: value, strong: true })
  const portions = f.joint && business !== null && value !== null ? splitFarm(f.joint, { business, grounds, stock, debts: f.debts, homes: homes.map((h, i) => ({ owner: f.homes[i]!.owner ?? '', value: h.value! })) }) : []
  const mine = portions.find((p) => p.id === f.joint!.mine)
  if (f.joint && portions.length && !mine) missing.push('Beteiligter, dessen Anteil übergeht')
  if (f.joint && Math.abs(sum(f.joint.partners.map((p) => p.share)) - 100) > 0.01) missing.push('Anteile der Beteiligten, zusammen 100 %')
  if (mine) {
    business = mine.given.business
    homes = homes.map((h, i) => ({ ...h, value: mine.given.homes[i]! })).filter((h) => h.value)
    value = business + sum(homes.map((h) => h.value!))
    steps.push(...portions.map((p) => ({ label: `Davon ${p.name || 'ohne Namen'}`, law: '§ 168 Abs. 3 bis 6 BewG', text: formatEuro(p.value) })), { label: `Anteil, der übergeht: ${mine.name}`, law: 'R B 168 ErbStR', amount: value, strong: true })
  }
  if (f.joint?.kind === 'livestock') notes.push(...livestockLimits(f.joint, f.animals, f.uses))
  else if (f.animals.length) {
    const l = livestock(f.animals, sum(f.uses.filter((u) => u.group === 'agriculture').map((u) => u.worked)) / 10_000)
    if (l.units > l.limit) notes.push(`${german(l.units)} Vieheinheiten bei höchstens ${german(l.limit)}: Ein Teil der Tiere gehört nicht zur Landwirtschaft, sondern zu einem Gewerbebetrieb (§ 169 BewG).`)
  }
  return { value: missing.length ? null : value, business, going, minimum, liquidation, homes, portions, margin, form: agrarian ? form : null, size: agrarian ? size : null, steps, notes, missing }
}
