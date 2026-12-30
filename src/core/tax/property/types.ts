import type { Cents } from '../../money.ts'
import type { State } from '../est.ts'

export type Kind = 'vacant' | 'single' | 'double' | 'rental' | 'flat' | 'unit' | 'business' | 'mixed' | 'other' | 'farm'
export type Model = 'bund' | 'bw' | 'by' | 'hh' | 'he' | 'ni'

/** § 249 BewG */
export const KINDS: Record<Kind, string> = {
  vacant: 'Unbebautes Grundstück', single: 'Einfamilienhaus', double: 'Zweifamilienhaus', rental: 'Mietwohngrundstück', flat: 'Wohnungseigentum',
  unit: 'Teileigentum', business: 'Geschäftsgrundstück', mixed: 'Gemischt genutztes Grundstück', other: 'Sonstiges bebautes Grundstück', farm: 'Betrieb der Land- und Forstwirtschaft',
}
export const isHousing = (kind: Kind): boolean => kind === 'single' || kind === 'double' || kind === 'rental' || kind === 'flat'
export const isShared = (kind: Kind): boolean => kind === 'flat' || kind === 'unit'

const OWN: Partial<Record<State, Model>> = { BW: 'bw', BY: 'by', HH: 'hh', HE: 'he', NI: 'ni' }
export const modelOf = (state: State): Model => OWN[state] ?? 'bund'
export const MODELS: Record<Model, string> = {
  bund: 'Bundesmodell', bw: 'Modifiziertes Bodenwertmodell', by: 'Flächenmodell', hh: 'Wohnlagemodell', he: 'Flächen-Faktor-Verfahren', ni: 'Flächen-Lage-Modell',
}

export interface Zone {
  /** Square metres of the parcel in this zone, before the share of a flat owner. */
  area: number
  /** Bodenrichtwert per square metre. */
  price: Cents
  /** baureif, Rohbauland, Bauerwartungsland */
  stage: 'ready' | 'raw' | 'planned'
  /** Selbständig nutzbare Teilfläche (§ 257 Abs. 3 BewG): not discounted. */
  separate: boolean
}

export interface Building {
  name: string
  year: number | null
  /** Kernsanierung finished in */
  renewed: number | null
  /** Abbruchverpflichtung in */
  demolition: number | null
  /** Flats below 60 m², 60 to below 100 m², 100 m² and more: number and total area. */
  homes: { count: number; area: number }[]
  /** Living area for the states that count areas only. */
  living: number
  /** Area used for something else than living. */
  useful: number
  garages: number
  /** Gebäudeart of Anlage 42 BewG and its gross floor area. */
  type: string | null
  gross: number
  monument: boolean
  subsidised: boolean
  /** Dwelling of the farmer beside his farm (BY, NI). */
  farmer: boolean
}

export interface FarmRow {
  use: string
  /** Square metres */
  area: number
  /** Ertragsmesszahl */
  yield: number
  /** Index of the Wuchsgebiet in Anlage 28 */
  forest: number | null
}
export interface Farm {
  rows: FarmRow[]
  animals: { index: number; count: number }[]
  leasedOut: number
  leasedIn: number
  /** Gross floor area of wine cellars, side businesses and other farm buildings that are valued separately. */
  buildings: number
  /** Square metres around wind turbines */
  wind: number
  /** Litres a second through ponds for fish at running water */
  flow?: number
}

export interface Facts {
  kind: Kind
  zones: Zone[]
  numerator: number
  denominator: number
  buildings: Building[]
  /** Mietniveaustufe 1 to 7 */
  level: number
  /** Average Bodenrichtwert of the municipality (HE, NI) */
  average: Cents | null
  /** Außenbereich, § 35 BauGB (HE) */
  rural: boolean
  /** Mainly used for living (BW) */
  living: boolean
  /** Normale Wohnlage (HH) */
  normal: boolean
  /** At least 90 % neither built on nor sealed; matters above 10,000 m². */
  open: boolean
  garageArea: number
  shedArea: number
  /** Percent of the living and useful area with a reduction of § 15 GrStG or § 40 LGrStG. */
  social: number
  company: number
  monument: number
  /** Lower market value shown by an expert report or sale (§ 220 Abs. 2 BewG, § 38 Abs. 4 LGrStG). */
  proven: Cents | null
  /** Share of this municipality in the Messbetrag in percent (§ 22 GrStG). */
  split: number
  /** All municipalities, this one first: square metres, for a farm the value of its part. They go before the percentage. */
  shares?: Share[]
  farm: Farm | null
}
export interface Share { place: string; size: number }

export interface Line { label: string; value: string; strong?: boolean }
export interface Group { title: string; law: string; lines: Line[] }
export interface Assessment {
  model: Model
  /** Grundsteuerwert, or the sum of the Äquivalenzbeträge; null in Hesse, where no value is determined. */
  value: Cents | null
  valueLabel: string
  /** Messbetrag of the whole unit, and the part of this municipality. */
  fullBase: Cents
  base: Cents
  /** Part of land in the Messbetrag, for the states that count areas. */
  landBase: Cents | null
  groups: Group[]
  notes: string[]
}

export const emptyBuilding = (name = 'Gebäude 1'): Building => ({ name, year: null, renewed: null, demolition: null, homes: [0, 1, 2].map(() => ({ count: 0, area: 0 })), living: 0, useful: 0, garages: 0, type: null, gross: 0, monument: false, subsidised: false, farmer: false })
export const emptyFacts = (kind: Kind): Facts => ({
  kind, zones: kind === 'farm' ? [] : [{ area: 0, price: 0, stage: 'ready', separate: false }], numerator: 1, denominator: 1, buildings: kind === 'vacant' || kind === 'farm' ? [] : [emptyBuilding()],
  level: 3, average: null, rural: false, living: isHousing(kind), normal: false, open: false, garageArea: 0, shedArea: 0, social: 0, company: 0, monument: 0, proven: null, split: 100,
  farm: kind === 'farm' ? { rows: [], animals: [], leasedOut: 0, leasedIn: 0, buildings: 0, wind: 0 } : null,
})
