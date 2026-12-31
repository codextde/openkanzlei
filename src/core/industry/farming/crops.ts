import data from '../../../data/industry/farming.json' with { type: 'json' }
import { round, sum } from '../../money.ts'
import { landUse } from './data.ts'

/** The two ways out of the record exist for fiscal years that begin after this day (Art. 100 EGAO). */
export const cropReliefAfter: string = data.crops.reliefAfter
export const cropNames: string[] = data.crops.names
export const cropReliefs = { forest: 'Forstbetriebswerk oder amtlich anerkanntes Betriebsgutachten liegt vor', released: 'Das Finanzamt hat befreit, ein Flächen- und Nutzungsnachweis liegt vor' } as const
export type CropRelief = keyof typeof cropReliefs

/** Land the farm works itself in a year. */
export interface Plot {
  id: number
  name: string
  area: number
  use: string
}
export interface CropRow {
  parcelId: number | null
  area: number
  crop: string
  /** Sown and harvested on top of the main crop within the year. */
  extra: boolean
}

/** What stands on a plot follows from its use, except where something else is grown every year. */
export const usualCrop = (use: string): string | null => (data.crops.asked.includes(use) ? null : (data.crops.usual as Record<string, string>)[use] ?? landUse(use).label)

/** Plots without a crop, and those whose crops do not cover the whole plot (§ 142 Abs. 1 Satz 2 AO). A plan of the forest stands in for its plots (Abs. 2). */
export function cropGaps<P extends Plot>(plots: P[], rows: CropRow[], relief: CropRelief | null): { open: P[]; off: (P & { listed: number })[] } {
  const needed = plots.filter((p) => landUse(p.use).kind !== 'none' && !(relief === 'forest' && landUse(p.use).kind === 'forest'))
  const listed = needed.map((p) => ({ ...p, main: rows.filter((r) => r.parcelId === p.id && !r.extra) })).map(({ main, ...p }) => ({ p, count: main.length, listed: round(sum(main.map((r) => r.area)), 4) }))
  return {
    open: listed.filter((x) => !x.count).map((x) => needed.find((p) => p.id === x.p.id)!),
    off: listed.filter((x) => x.count && Math.abs(x.listed - x.p.area) >= 0.0001).map((x) => ({ ...needed.find((p) => p.id === x.p.id)!, listed: x.listed })),
  }
}

/** Hectares of every crop, the largest first. */
export const cropSums = (rows: CropRow[]): { crop: string; area: number; extra: number }[] =>
  [...Map.groupBy(rows, (r) => r.crop)].map(([crop, list]) => ({ crop, area: round(sum(list.filter((r) => !r.extra).map((r) => r.area)), 4), extra: round(sum(list.filter((r) => r.extra).map((r) => r.area)), 4) })).sort((a, b) => b.area - a.area || b.extra - a.extra || a.crop.localeCompare(b.crop, 'de'))
