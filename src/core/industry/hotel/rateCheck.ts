import { type Cents, splitGross } from '../../money.ts'
import type { Role } from './roles.ts'
import { hotelRate, newYear } from './split.ts'

export interface RevenueLine {
  entryId: number
  date: string
  account: string
  /** What the settings say the account is for; null when it takes several things. */
  role: Role | null
  rate: number
  gross: Cents
  text: string
}
export interface WrongRate extends RevenueLine {
  should: number
  /** food: still the old rate. early: the new rate before it began. drinks: the reduced rate. */
  reason: 'food' | 'early' | 'drinks'
}

const away = /mitnehm|außer haus|liefer|take.?away|abhol/i
const drinks = /getränk|\bbier|\bwein|spirituos|cocktail/i
const food = /speise|küche|\bessen\b|menü|mittagstisch/i

/** Compares the rate of each sale with the law of its day. A clear booking text goes before the account. */
export function findWrongRates(lines: RevenueLine[]): WrongRate[] {
  return lines.flatMap((l): WrongRate[] => {
    const says = { food: food.test(l.text), drinks: drinks.test(l.text) }
    const byAccount = l.role === 'drinks' || l.role === 'breakfast19' ? 'drinks' : l.role === 'food7' || l.role === 'food19' ? 'food' : null
    const open = l.role === null || l.role === 'drinks' || byAccount === 'food'
    // "Speisen und Getränke" in one line says nothing about its rate.
    const kind = open && says.food !== says.drinks ? (says.food ? 'food' : 'drinks') : byAccount
    const standard = hotelRate('standard', l.date)
    if (kind === 'drinks') return l.rate < standard && l.rate > 0 ? [{ ...l, should: standard, reason: 'drinks' }] : []
    if (kind !== 'food' || away.test(l.text) || l.date === newYear || l.rate === 0) return []
    const should = hotelRate('food', l.date)
    return l.rate === should ? [] : [{ ...l, should, reason: l.rate > should ? 'food' : 'early' }]
  })
}

/** Tax in the same price at another rate, minus the tax in it now. */
export const taxDifference = (gross: Cents, now: number, should: number): Cents => splitGross(gross, should).tax - splitGross(gross, now).tax
