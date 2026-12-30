import table from '../../../data/industry/estate-costs.json'

/** How a cost is split. heat, hotWater and water need meters. */
export const costKeys = {
  area: 'Wohnfläche', units: 'Wohneinheiten', persons: 'Personen', mea: 'Miteigentumsanteile', water: 'Wasserzähler', heat: 'Heizung nach Verbrauch', hotWater: 'Warmwasser nach Verbrauch', direct: 'Eine Einheit',
} as const
export type CostKey = keyof typeof costKeys
export interface CostKind {
  /** Number in § 2 BetrKV. */
  nr: number
  name: string
  /** Usual key when the contract says nothing else. */
  key: CostKey
  /** Labour in it helps the tenant, § 35a EStG. */
  tax?: 'services' | 'craftsmen'
}
export const costKinds = table.kinds as CostKind[]
export const costKind = (nr: number | null): CostKind | undefined => costKinds.find((k) => k.nr === nr)
