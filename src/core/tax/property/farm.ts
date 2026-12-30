import type { Cents } from '../../money.ts'
import { mulDiv } from '../est.ts'
import { animals, decimals, euro, farmUses, forests, metres, number, T } from './tables.ts'
import type { Farm, Group, Line } from './types.ts'

/** § 241 Abs. 1 BewG: most Vieheinheiten that still belong to farming, in 1/10000; area in square metres. */
export function livestockLimit(area: number): number {
  let left = area
  let limit = 0
  for (const [hectares, units] of [[20, 10], [10, 7], [20, 6], [50, 3], [Infinity, 1.5]] as const) {
    const part = Math.min(left, hectares * 10_000)
    limit += part * units
    left -= part
  }
  return Math.round(limit)
}

/** §§ 236 to 239 BewG, in BW §§ 29 to 33 LGrStG with the same factors */
export function farmValue(farm: Farm): { value: Cents; yield: Cents; groups: Group[]; notes: string[] } {
  const notes: string[] = []
  const lines: Line[] = []
  let total = 0
  const add = (label: string, cents: Cents) => {
    total += cents
    lines.push({ label, value: euro(cents) })
  }
  let own = 0
  for (const row of farm.rows) {
    const use = farmUses.find((u) => u.key === row.use)
    if (!use) continue
    if (row.use === 'wood') {
      const forest = forests[row.forest ?? -1]
      if (!forest) continue
      add(`${use.name}, ${forest.name}: ${number(row.area / 10_000)} ha × ${decimals(forest.factor / 1000, 2)} €`, mulDiv(row.area, forest.factor, 100_000))
      continue
    }
    const land = ['land', 'shortRotation', 'seed'].includes(row.use)
    if (row.use === 'land') own += row.area
    add(`${use.name}: ${number(row.area / 100)} Ar × ${decimals(use.factor / 1000, 2)} €`, mulDiv(row.area, use.factor, 1000))
    if (land && row.yield) add(`Ertragsmesszahl ${number(row.yield)} × 0,041 €`, mulDiv(row.yield, T.farmExtras.yield, 10))
  }
  const units = farm.animals.reduce((n, a) => n + (animals[a.index]?.units ?? 0) * a.count, 0)
  const worked = Math.max(0, own - farm.leasedOut + farm.leasedIn)
  const excess = Math.max(0, units - 2 * worked)
  if (excess) add(`Verstärkte Tierhaltung: ${decimals(excess / 10_000, 2)} VE über 2,0 VE je Hektar × 79,00 €`, mulDiv(excess, T.farmExtras.livestock, 100_000))
  if (units > livestockLimit(worked)) notes.push(`${decimals(units / 10_000, 2)} Vieheinheiten liegen über der Grenze von ${decimals(livestockLimit(worked) / 10_000, 2)} (§ 241 BewG). Der Bestand darüber gehört nicht zur landwirtschaftlichen Nutzung; bitte prüfen.`)
  if (farm.buildings) add(`Wirtschaftsgebäude: ${metres(farm.buildings)} × 1,23 € × 12`, mulDiv(farm.buildings * 12, T.farmExtras.buildings, 10))
  // Anlage 31 BewG: 12.50 euro up to 500 litres a second, 15 euro above.
  if (farm.flow) add(`Fischzucht am Fließgewässer: ${number(farm.flow)} Liter je Sekunde × ${farm.flow > 500 ? '15,00' : '12,50'} €`, farm.flow * (farm.flow > 500 ? 1500 : 1250))
  if (farm.wind) add(`Standort Windenergieanlage: ${number(farm.wind / 100)} Ar × 59,58 €`, mulDiv(farm.wind, T.farmExtras.wind, 1000))
  const value = Math.floor(mulDiv(total, T.farmExtras.multiplier, 10, 'down') / 10_000) * 10_000
  return {
    value, yield: total, notes,
    groups: [
      { title: 'Reinertrag', law: '§§ 237, 238 BewG, Anlagen 27 bis 33', lines: [...lines, { label: 'Summe der Reinerträge', value: euro(total), strong: true }] },
      { title: 'Grundsteuerwert', law: '§§ 230, 239 BewG', lines: [{ label: `${euro(total)} × 18,6, abgerundet auf volle 100 €`, value: euro(value), strong: true }] },
    ],
  }
}
