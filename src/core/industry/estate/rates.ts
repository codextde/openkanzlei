import table from '../../../data/industry/estate.json'
import { rateAt } from '../rates.ts'
import type { Rate } from '../types.ts'

export const estateRates = table as Rate[]
export const estateRate = (key: string, date: string): number => rateAt(estateRates, key, date)
