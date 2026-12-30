import land from '../../../data/steuer/erbschaft-bewertung.json'
import type { IsoDate } from '../../dates.ts'
import type { Cents } from '../../money.ts'

/** § 178, § 181 BewG */
export const landKinds = {
  undeveloped: 'Unbebautes Grundstück', house: 'Ein- oder Zweifamilienhaus', condo: 'Wohnungseigentum', partOwnership: 'Teileigentum', rental: 'Mietwohngrundstück',
  commercial: 'Geschäftsgrundstück', mixed: 'Gemischt genutztes Grundstück', other: 'Sonstiges bebautes Grundstück',
} as const
export type LandKind = keyof typeof landKinds
export const landMethods = { auto: 'Wie im Gesetz vorgesehen', comparison: 'Vergleichswert', income: 'Ertragswert', cost: 'Sachwert' } as const
export type LandMethod = keyof typeof landMethods
export const landRights = { none: 'Volles Eigentum', leasehold: 'Erbbaurecht', leaseholdLand: 'Grundstück mit Erbbaurecht belastet', building: 'Gebäude auf fremdem Grund', buildingLand: 'Grundstück mit fremdem Gebäude' } as const
export type LandRight = keyof typeof landRights

type BuildingRow = [code: string, name: string, life: number, costs: number[]]
const rows = land.buildings as unknown as BuildingRow[]
export const buildingTypes = new Map(rows.map(([code, name, life, costs]) => [code, { code, name, life, costs }]))

export interface Building {
  id: string
  label: string
  /** Gebäudeart of Anlage 24. */
  code: string
  /** Gross floor area in m²; living space when `living` is set. */
  area: number
  living: boolean
  year: number
  /** Standardstufe 1 to 5; `stages` for single parts. */
  stage: number
  stages: Partial<Record<string, number>>
  /** Points of modernisation in the last ten years. */
  points: number
  /** The building has to be removed in this year. */
  removalYear: number | null
}
export interface Outside {
  id: string
  label: string
  /** Cost of 2010 for each unit. */
  price: Cents
  amount: number
  life: number
  year: number
}
export interface Rent {
  id: string
  label: string
  /** homeRooms: living rooms that are no flat of their own. */
  use: 'home' | 'homeRooms' | 'business'
  area: number
  flats: number
  garages: number
  /** false: own use, empty or free of charge. */
  let: boolean
  monthly: Cents
  usual: Cents
  /** Business only: Gebäudeart for the share of the upkeep. */
  code: string
  /** Building the rent belongs to, for the weighted remaining life. */
  building: string
}
export interface Property {
  id: string
  name: string
  place: string
  /** Gemarkung, Flur, Flurstück, Aktenzeichen */
  register: string
  taxOffice: string
  kind: LandKind
  area: number
  /** Share in the land of a flat. */
  shareNum: number
  shareDen: number
  landValue: Cents
  landValueDate: IsoDate | null
  /** Conversion coefficient for other use or depth (R B 179.2). */
  landFactor: number
  /** Part that can be used or sold on its own (§ 185 Abs. 2 Satz 3 BewG), m². */
  extraArea: number
  method: LandMethod
  comparison: { price: Cents; area: number; withLand: boolean; adjust: number }
  buildings: Building[]
  outside: Outside[]
  rents: Rent[]
  commercialPercent: number
  /** Figures of the Gutachterausschuss; null: the statutory ones. */
  interest: number | null
  costFactor: number | null
  regionFactor: number | null
  right: LandRight
  lease: { ends: IsoDate | null; forever: boolean; rent: Cents; /** Compensation for the building at the end, percent. */ compensation: number; removal: boolean; coefficient: number | null; factor: number | null; interest: number | null }
  /** Cost up to the valuation date of a building that is not finished (§ 196 BewG). */
  construction: Cents
  /** § 198 BewG */
  lower: { proof: 'none' | 'report' | 'price'; value: Cents; date: IsoDate | null; /** A usufruct or right of residence has cut this value already (§ 10 Abs. 6b ErbStG). */ burdened: boolean }
}
export const sampleBuilding = (id: string): Building => ({ id, label: '', code: '1.01', area: 0, living: false, year: 2000, stage: 3, stages: {}, points: 0, removalYear: null })
export const emptyProperty = (id: string): Property => ({
  id, name: '', place: '', register: '', taxOffice: '', kind: 'house', area: 0, shareNum: 1, shareDen: 1, landValue: 0, landValueDate: null, landFactor: 1, extraArea: 0, method: 'auto',
  comparison: { price: 0, area: 0, withLand: true, adjust: 0 }, buildings: [], outside: [], rents: [], commercialPercent: 0, interest: null, costFactor: null, regionFactor: null,
  right: 'none', lease: { ends: null, forever: false, rent: 0, compensation: 100, removal: false, coefficient: null, factor: null, interest: null }, construction: 0, lower: { proof: 'none', value: 0, date: null, burdened: false },
})
