import { type Cents, percentOf, round } from '../../money.ts'
import { hotelRate } from './split.ts'

export interface StaffMeals {
  /** Value after the SvEV, tax included. */
  value: Cents
  paid: Cents
  /** What is left as a benefit in kind of the staff. */
  benefit: Cents
  rate: number
}
export function staffMeals(i: { month: string; breakfast: number; main: number; paid: Cents }): StaffMeals {
  const day = `${i.month}-01`
  const value = i.breakfast * hotelRate('breakfast', day) + i.main * hotelRate('mainMeal', day)
  return { value, paid: i.paid, benefit: Math.max(0, value - i.paid), rate: hotelRate('food', day) }
}

export const ownTrades = { cafe: 'Café und Konditorei', cold: 'Gaststätte mit kalten Speisen', warm: 'Gaststätte mit kalten und warmen Speisen' } as const
export type OwnTrade = keyof typeof ownTrades

export interface OwnUse {
  net7: Cents
  tax7: Cents
  net19: Cents
  tax19: Cents
}
/** A twelfth of the yearly amounts. Children up to 12 count half, up to 2 not at all. */
export function ownUse(i: { month: string; trade: OwnTrade; adults: number; children: number }): OwnUse {
  const day = `${i.month}-01`
  const people = i.adults + i.children / 2
  const net = (key: 'reduced' | 'full') => round((hotelRate(`own.${i.trade}.${key}`, day) * people) / 12)
  const net7 = net('reduced')
  const net19 = net('full')
  return { net7, tax7: percentOf(net7, hotelRate('takeAway', day)), net19, tax19: percentOf(net19, hotelRate('standard', day)) }
}
