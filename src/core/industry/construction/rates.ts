import table from '../../../data/industry/construction.json'
import { rateAt } from '../rates.ts'
import type { Rate } from '../types.ts'

export const constructionRates = table as Rate[]
export const buildRate = (key: string, date: string): number => rateAt(constructionRates, key, date)
