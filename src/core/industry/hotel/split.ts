import data from '../../../data/industry/hotel.json' with { type: 'json' }
import { type Cents, percentOf, splitGross } from '../../money.ts'
import { rateAt } from '../rates.ts'
import type { Rate } from '../types.ts'
import type { Role } from './roles.ts'

export const hotelRates = data as Rate[]
export const hotelRate = (key: string, date: string): number => rateAt(hotelRates, key, date)

interface Common {
  date: string
}
/** Gross amounts, as they stand on the till roll or the bill. */
export type SplitInput =
  | (Common & { kind: 'takings'; food: Cents; away: Cents; drinks: Cents; /** Served in the night to 1 January 2026, still with the old rate. */ newYearsEve?: boolean })
  /** One price for food and drinks: buffet, brunch, all-inclusive. */
  | (Common & { kind: 'inclusive'; gross: Cents; /** Own share of the drinks in percent instead of the simplified one. */ share?: number | null })
  | (Common & { kind: 'breakfast'; gross: Cents; share?: number | null })
  /** Room with breakfast and extras at one price; `meals`: lunch or dinner inside, at its usual price. */
  | (Common & { kind: 'package'; gross: Cents; meals: Cents; share?: number | null })

export const splitKinds = { takings: 'Tageseinnahmen', breakfast: 'Frühstück', inclusive: 'Buffet, Menü mit Getränken', package: 'Übernachtungspaket' } as const
export type SplitKind = keyof typeof splitKinds

export interface SplitLine {
  role: Role
  gross: Cents
  rate: number
  net: Cents
  tax: Cents
}
export class SplitError extends Error {}

export const newYear = '2026-01-01'

export function split(i: SplitInput): SplitLine[] {
  const rate = (role: Role) => (role === 'lodging' ? hotelRate('lodging', i.date) : role === 'food7' || role === 'breakfast7' || role === 'away' ? hotelRate('takeAway', i.date) : hotelRate('standard', i.date))
  const reduced = hotelRate('food', i.date) < hotelRate('standard', i.date)
  const line = (role: Role, gross: Cents): SplitLine => ({ role, gross, rate: rate(role), ...splitGross(gross, rate(role)) })
  /** Drinks out of a price for both. While food had the full rate there was nothing to split. */
  const both = (gross: Cents, food: Role, full: Role, drinks: Role, own?: number | null): SplitLine[] => {
    if (!reduced) return [line(full, gross)]
    const part = percentOf(gross, own ?? hotelRate('drinksShare', i.date))
    return [line(food, gross - part), line(drinks, part)]
  }
  const lines = (): SplitLine[] => {
    if (i.kind === 'takings') {
      if (i.newYearsEve && i.date !== newYear) throw new SplitError('Die Regel für die Silvesternacht gilt nur für den 01.01.2026.')
      return [line(reduced && !i.newYearsEve ? 'food7' : 'food19', i.food), line('away', i.away), line('drinks', i.drinks)]
    }
    if (i.kind === 'inclusive') return both(i.gross, 'food7', 'food19', 'drinks', i.share)
    if (i.kind === 'breakfast') return both(i.gross, 'breakfast7', 'breakfast19', 'breakfast19', i.share)
    if (i.meals > i.gross) throw new SplitError('Der Preis der Mahlzeiten ist höher als der Paketpreis.')
    const rest = i.gross - i.meals
    const service = percentOf(rest, i.share ?? hotelRate('serviceShare', i.date))
    return [line('lodging', rest - service), line('service', service), ...both(i.meals, 'food7', 'food19', 'drinks')]
  }
  return lines().filter((l) => l.gross !== 0)
}
