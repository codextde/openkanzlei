import animalData from '../../../data/industry/farming-animals.json' with { type: 'json' }
import data from '../../../data/industry/farming.json' with { type: 'json' }
import { rateAt } from '../rates.ts'
import type { Rate } from '../types.ts'

export const farmRates = data.rates as Rate[]
export const farmRate = (key: string, date: string): number => rateAt(farmRates, key, date)

export interface LandUse {
  key: string
  label: string
  /** farm: landwirtschaftliche Nutzung. special: Sondernutzung of Anlage 1a EStG. */
  kind: 'farm' | 'special' | 'forest' | 'none'
  special?: string
  /** Share that counts for the livestock limit. */
  factor: number
}
export const landUses = data.uses as LandUse[]
export const landUse = (key: string): LandUse => landUses.find((u) => u.key === key)!

export interface SpecialUse {
  key: string
  label: string
  /** Above it average rates are not allowed. */
  limit: number
  /** Above it the profit counts. */
  small: number
  unit: string
}
export const specialUses: SpecialUse[] = data.specialUses
export const unitSteps: { hectares: number | null; units: number }[] = data.units.steps

export interface Animal {
  key: string
  species: string
  label: string
  /** stock: by the average number kept. produced: by the number sold or used in the year. */
  per: 'stock' | 'produced'
  /** Vieheinheiten per animal. */
  units: number
}
export interface Species {
  key: string
  label: string
  /** Anlage 35 BewG; null when the species is not named there. */
  dependence: 'more' | 'less' | null
}
export const animals = animalData.animals as Animal[]
export const animalOf = (key: string): Animal => animals.find((a) => a.key === key)!
export const speciesList = animalData.species as Species[]
export const speciesOf = (key: string): Species => speciesList.find((s) => s.key === key)!
/** Richtwerte of the tax administration for the inventory, cents per animal. */
export const herdValues: { key: string; label: string; value: number }[] = animalData.values

export const herdUses = { breeding: 'Zucht', fattening: 'Mast', other: 'Übrige Nutzung', draft: 'Zugvieh' } as const
export type HerdUse = keyof typeof herdUses

/** Direct payments of the EU and other support a farm may list. */
export const paymentKinds = {
  basic: 'Einkommensgrundstützung', redistributive: 'Umverteilungseinkommensstützung', young: 'Junglandwirte-Einkommensstützung', eco: 'Öko-Regelungen',
  coupled: 'Gekoppelte Stützung für Mutterkühe, Mutterschafe und -ziegen', environment: 'Agrarumwelt- und Klimamaßnahmen', disadvantaged: 'Ausgleichszulage', other: 'Andere Förderung',
} as const
