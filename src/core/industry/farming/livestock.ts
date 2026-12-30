import { round, sum } from '../../money.ts'
import { animalOf, type HerdUse, speciesList, speciesOf, unitSteps } from './data.ts'

/** Vieheinheiten that belong to agriculture on this area (§ 241 Abs. 1 BewG, § 13 Abs. 1 Nr. 1 EStG). */
export function limitUnits(hectares: number): number {
  let rest = hectares
  let units = 0
  for (const step of unitSteps) {
    const part = Math.min(rest, step.hectares ?? rest)
    units += part * step.units
    rest -= part
  }
  return round(units, 2)
}

/** Anlage 34 BewG; pigs raised from bought ones count with the difference (R 13.2 Abs. 1 EStR). */
export function unitsOf(h: { animal: string; boughtAs: string | null; average: number; produced: number }): number {
  const animal = animalOf(h.animal)
  const factor = animal.units - (h.boughtAs ? animalOf(h.boughtAs).units : 0)
  return round(factor * (animal.per === 'stock' ? h.average : h.produced), 2)
}

export interface HerdUnits {
  id: number
  species: string
  use: HerdUse
  units: number
}
export interface Branch {
  species: string
  use: HerdUse
  units: number
  dependence: 'more' | 'less' | null
  /** false: more than the area carries, commercial. */
  farm: boolean
  herds: number[]
}

const order = { more: 0, less: 1, none: 2 }
const rank = (b: Pick<Branch, 'dependence'>) => order[b.dependence ?? 'none']

/** Puts herds together to branches and says which of them stay agricultural (§ 241 Abs. 2 and 3 BewG). */
export function classify(herds: HerdUnits[], hectares: number): { units: number; limit: number; over: number; branches: Branch[] } {
  const groups = new Map<string, Branch>()
  for (const h of herds) {
    const key = `${h.species}|${h.use}`
    const b = groups.get(key) ?? { species: h.species, use: h.use, units: 0, dependence: speciesOf(h.species).dependence, farm: true, herds: [] }
    b.units = round(b.units + h.units, 2)
    b.herds.push(h.id)
    groups.set(key, b)
  }
  const place = (b: Branch) => speciesList.findIndex((s) => s.key === b.species)
  const branches = [...groups.values()].sort((a, b) => rank(a) - rank(b) || a.units - b.units || place(a) - place(b))
  const units = round(sum(branches.map((b) => b.units)), 2)
  const limit = limitUnits(hectares)
  if (units > limit) {
    let used = 0
    for (const b of branches) {
      b.farm = round(used + b.units, 2) <= limit
      if (b.farm) used += b.units
    }
  }
  return { units, limit, over: Math.max(0, round(units - limit, 2)), branches }
}
