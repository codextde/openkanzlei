import type { Cents } from '../../money.ts'
import { mulDiv, type State } from '../est.ts'
import { decimals, euro, metres, number, T, usefulRate } from './tables.ts'
import type { Building, Facts, Group, Line, Model } from './types.ts'

type AreaModel = Exclude<Model, 'bund' | 'bw'>
/** Free areas: Art. 2 BayGrStG, § 2 HmbGrStG, § 3 NGrStG */
const FREE_GARAGE = 50
const FREE_SHED = 30

interface CountedArea { building: Building; living: number; useful: number }
/** Areas that count after the free areas; nothing below 30 m² in total. */
export function countedAreas(model: AreaModel, facts: Facts): CountedArea[] {
  const rows = facts.buildings.map((building) => ({ building, living: Math.floor(building.living), useful: Math.floor(building.useful) }))
  const main = rows.reduce((n, r) => n + r.living + r.useful, 0)
  // § 5 Abs. 2, 5 HGrStG: garages of dwellings and sheds below 30 m² never count, larger sheds count as living area.
  const shed = Math.floor(facts.shedArea)
  if (model === 'he') {
    const counted = shed >= FREE_SHED ? shed : 0
    if (main + counted < 30) return []
    if (counted && rows[0]) rows[0].living += counted
    return rows
  }
  if (main + shed + Math.floor(facts.garageArea) < 30) return []
  const extra = Math.max(0, Math.floor(facts.garageArea) - FREE_GARAGE) + Math.max(0, shed - FREE_SHED)
  if (extra && rows[0]) rows[0].useful += extra
  return rows
}

interface LandParts { full: number; half: number; rest: number; cents: number }
/** Art. 3 Abs. 1 BayGrStG, § 3 Abs. 1 HmbGrStG, § 4 Abs. 2 NGrStG; amount in cents, not rounded. */
export function landParts(area: number, living: number, useful: number, open: boolean): LandParts {
  const mostlyLiving = living > 0 && living * 10 >= (living + useful) * 9
  const ten = mostlyLiving ? Math.min(area, living * 10) : area
  let parts = { full: ten, half: area - ten, rest: 0 }
  if (open && area > 10_000) {
    const full = mostlyLiving ? ten : 10_000
    parts = { full, half: Math.max(0, 10_000 - full), rest: area - Math.max(full, 10_000) }
  }
  const degressive = Math.min((parts.rest * 0.04) ** 0.7 * 100, parts.rest * T.area.land)
  return { ...parts, cents: parts.full * T.area.land + (parts.half * T.area.land) / 2 + degressive }
}

const down = (value: number): number => Math.floor(value + 1e-7)
/** Bodenrichtwert against the average of the municipality to the power of 0.3, cut after two decimals (§ 7 HGrStG, § 5 NGrStG); in 1/100. */
export function locationFactor(price: Cents, average: Cents): number {
  return down((price / average) ** 0.3 * 100)
}

function price(model: AreaModel, facts: Facts): Cents {
  const area = facts.zones.reduce((n, z) => n + z.area, 0)
  if (model === 'he' && facts.rural) return (facts.average ?? 0) / 10
  if (facts.zones.length === 1 || area === 0) return facts.zones[0]?.price ?? 0
  const weighted = facts.zones.reduce((n, z) => n + z.area * z.price, 0) / area
  return model === 'ni' ? Math.floor(weighted / 100) * 100 : weighted
}

/** Percentages of the rate that remain after all reductions, 10,000 = 100 %. */
function reduced(model: AreaModel, facts: Facts, b: Building, use: 'living' | 'useful'): { rate: number; reasons: string[] } {
  const reasons: string[] = []
  if (use === 'living' && model === 'hh' && facts.normal) reasons.push('normale Wohnlage')
  if (use === 'living' && (model === 'by' || model === 'ni') && b.farmer) reasons.push('Wohnung am Betrieb')
  if (b.monument) reasons.push('Baudenkmal')
  if (use === 'living' && b.subsidised) reasons.push('gefördert')
  // Hesse adds both reductions (AE HGrStG zu § 6), the others apply them one after the other.
  return { rate: model === 'he' ? 10_000 - 2_500 * reasons.length : 10_000 * 0.75 ** reasons.length, reasons }
}

export interface AreaResult { landValue: number; buildingValue: number; value: Cents | null; base: Cents; landBase: Cents; groups: Group[]; factor: number | null }

/** Messbetrag in the states that count areas: BayGrStG, HmbGrStG, HGrStG, NGrStG */
export function areaBase(state: State, model: AreaModel, facts: Facts, year: number): AreaResult {
  const total = facts.zones.reduce((n, z) => n + z.area, 0)
  const area = Math.floor((total * facts.numerator) / facts.denominator + 1e-9)
  const counted = countedAreas(model, facts)
  const living = counted.reduce((n, r) => n + r.living, 0)
  const useful = counted.reduce((n, r) => n + r.useful, 0)
  const parts = model === 'he' ? { full: area, half: 0, rest: 0, cents: area * T.area.land } : landParts(area, living, useful, facts.open)
  const factor = model === 'he' || model === 'ni' ? (facts.average ? locationFactor(price(model, facts), facts.average) : 100) : null
  const perUnit = model === 'ni' ? factor! / 100 : 1
  const landAmount = model === 'he' ? parts.cents : down(parts.cents * perUnit)
  const social = model === 'he' && counted.some((r) => r.building.subsidised) ? counted.filter((r) => r.building.subsidised).reduce((n, r) => n + r.living, 0) / Math.max(1, living + useful) : 0
  const landBase = landAmount * (1 - 0.25 * social)
  const landLines: Line[] = [{ label: `${metres(parts.full)} × 0,04 €`, value: euro(Math.round(parts.full * T.area.land)) }]
  if (parts.half) landLines.push({ label: `${metres(parts.half)} über dem Zehnfachen der Wohnfläche × 0,02 €`, value: euro(Math.round(parts.half * 2)) })
  if (parts.rest) landLines.push({ label: `(${metres(parts.rest)} × 0,04 €) hoch 0,7`, value: euro(down(parts.cents - parts.full * T.area.land - parts.half * 2)) })
  if (model === 'ni') landLines.push({ label: 'Lage-Faktor', value: decimals(perUnit, 2) })
  if (social) landLines.push({ label: 'Ermäßigung Wohnraumförderung', value: `${number(25 * social)} %` })
  landLines.push({ label: model === 'he' ? 'Flächenbetrag' : 'Äquivalenzbetrag', value: euro(down(landAmount)), strong: true })

  let buildingBase = 0
  let buildingAmount = 0
  const lines: Line[] = []
  for (const r of counted) for (const use of ['living', 'useful'] as const) {
    if (!r[use]) continue
    const amount = model === 'ni' ? down(r[use] * T.area.building * perUnit) : r[use] * T.area.building
    const share = reduced(model, facts, r.building, use)
    const rate = ((use === 'living' ? T.area.housing : usefulRate(state, year)) * share.rate) / 10_000
    buildingAmount += amount
    buildingBase += (amount * rate) / 100
    lines.push({ label: `${r.building.name}, ${use === 'living' ? 'Wohnfläche' : 'Nutzfläche'} ${metres(r[use])} × 0,50 €${share.reasons.length ? ` (${share.reasons.join(', ')})` : ''}`, value: `${euro(amount)} × ${number(rate)} %` })
  }
  if (!lines.length) lines.push({ label: facts.buildings.length ? 'Weniger als 30 m² Gebäudefläche bleiben außer Ansatz' : 'Keine Gebäude', value: euro(0) })
  const sum = landBase + buildingBase
  const base = model === 'he' ? down((sum * factor!) / 10_000) * 100 : down(sum)
  const law = { by: ['Art. 3 Abs. 1 BayGrStG', 'Art. 3 Abs. 2, Art. 4 BayGrStG', 'Art. 1 Abs. 2 BayGrStG'], hh: ['§ 3 Abs. 1 HmbGrStG', '§ 3 Abs. 2, § 4 HmbGrStG', '§ 1 Abs. 2 HmbGrStG'], he: ['§ 5 Abs. 1 HGrStG', '§ 5 Abs. 2 und 3, § 6 HGrStG', '§§ 4, 7 HGrStG'], ni: ['§ 4 Abs. 2, § 5 NGrStG', '§ 4 Abs. 1, § 6 NGrStG', '§ 2 Abs. 2 NGrStG'] }[model]
  const last: Line[] = [{ label: 'Grund und Boden', value: euro(down(landBase)) }, { label: 'Gebäudeflächen', value: euro(down(buildingBase)) }]
  if (model === 'he') last.push({ label: 'Faktor', value: decimals(factor! / 100, 2) })
  last.push({ label: model === 'he' ? 'Messbetrag, abgerundet auf volle Euro' : 'Messbetrag', value: euro(base), strong: true })
  return {
    landValue: landAmount, buildingValue: buildingAmount, value: model === 'he' ? null : landAmount + buildingAmount, base, landBase: down(landBase), factor,
    groups: [{ title: 'Grund und Boden', law: law[0]!, lines: landLines }, { title: 'Gebäudeflächen', law: law[1]!, lines }, { title: 'Steuermessbetrag', law: law[2]!, lines: last }],
  }
}

/** § 38 Abs. 1, § 40 LGrStG: land value only, 30 % less when mainly used for living. */
export function soilValue(facts: Facts): { value: Cents; groups: Group[]; notes: string[] } {
  const notes: string[] = []
  const share = Math.round(facts.numerator * 10_000)
  const whole = Math.round(facts.denominator * 10_000)
  const rows = facts.zones.map((z) => ({ z, value: mulDiv(z.area * z.price, share, whole) }))
  const lines: Line[] = rows.map((r) => ({ label: `${metres(r.z.area)}${share === whole ? '' : ` × ${number(facts.numerator)}/${number(facts.denominator)}`} × ${euro(r.z.price)}`, value: euro(r.value) }))
  let value = Math.floor(rows.reduce((n, r) => n + r.value, 0) / 10_000) * 10_000
  if (facts.proven !== null) {
    if (Math.abs(value - facts.proven) * 10 > value * 3) {
      value = Math.floor(facts.proven / 10_000) * 10_000
      notes.push('Der Wert aus dem Gutachten gilt, weil er um mehr als 30 % abweicht (§ 38 Abs. 4 LGrStG).')
    } else notes.push('Das Gutachten bleibt ohne Wirkung: Es weicht um höchstens 30 % ab (§ 38 Abs. 4 LGrStG).')
  }
  lines.push({ label: 'Grundsteuerwert, abgerundet auf volle 100 €', value: euro(value), strong: true })
  return { value, notes, groups: [{ title: 'Grundsteuerwert', law: '§ 38 LGrStG', lines }] }
}
