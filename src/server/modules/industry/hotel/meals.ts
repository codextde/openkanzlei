import { endOfMonth, formatMonth, today } from '../../../../core/dates.ts'
import { type OwnUse, ownUse, type StaffMeals, staffMeals } from '../../../../core/industry/hotel/meals.ts'
import type { EntryInput } from '../../../../core/ledger/types.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, corporations } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { post } from '../../ledger/service.ts'
import { monthsOf } from '../../reports/data.ts'
import { hotelOf } from './settings.ts'

export interface MealRecord {
  month: string
  breakfast: number
  main: number
  paid: number
  adults: number
  children: number
}
export interface MealRow extends MealRecord {
  staff: StaffMeals
  own: OwnUse
  entered: boolean
  booked: number[]
}
const origin = (month: string) => `hotel:meals:${month}`
const bookedFor = (db: Db, clientId: number, month: string): number[] =>
  db.all<{ id: number }>('SELECT id FROM entries e WHERE clientId = ? AND origin = ? AND reversalOf IS NULL AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id)', [clientId, origin(month)]).map((r) => r.id)

function toRow(db: Db, client: Client, r: MealRecord, entered: boolean): MealRow {
  return { ...r, entered, staff: staffMeals(r), own: ownUse({ ...r, trade: hotelOf(db, client).own }), booked: bookedFor(db, client.id, r.month) }
}
const readMonth = (db: Db, clientId: number, month: string) => db.one<MealRecord>('SELECT month, breakfast, main, paid, adults, children FROM hotelMeals WHERE clientId = ? AND month = ?', [clientId, month])

/** Every month up to today; the household of the owner is taken over from the last month that has one. */
export function mealRows(db: Db, client: Client, fy: FiscalYear): MealRow[] {
  const last = db.one<Pick<MealRecord, 'adults' | 'children'>>('SELECT adults, children FROM hotelMeals WHERE clientId = ? ORDER BY month DESC LIMIT 1', [client.id]) ?? { adults: 0, children: 0 }
  return monthsOf(fy).filter((m) => m <= today().slice(0, 7)).map((month) => {
    const stored = readMonth(db, client.id, month)
    return toRow(db, client, stored ?? { month, breakfast: 0, main: 0, paid: 0, ...last }, Boolean(stored))
  })
}

export function saveMeals(db: Db, client: Client, r: MealRecord): void {
  if (bookedFor(db, client.id, r.month).length) throw new AppError(`${formatMonth(r.month)} ist schon gebucht. Bitte zuerst die Buchungen zurücknehmen.`)
  if (corporations.includes(client.legalForm) && r.adults + r.children > 0) throw new AppError('Bei einer Kapitalgesellschaft gibt es keinen Eigenverbrauch. Mahlzeiten der Geschäftsführung zählen zum Personal.', 'adults')
  db.run('INSERT OR REPLACE INTO hotelMeals (clientId, month, breakfast, main, paid, adults, children) VALUES ($clientId, $month, $breakfast, $main, $paid, $adults, $children)', { clientId: client.id, month: r.month, breakfast: r.breakfast, main: r.main, paid: r.paid, adults: r.adults, children: r.children })
}

/** Meals of the staff as a benefit in kind and those of the owner as private use, at the end of the month. A second call changes nothing. */
export function bookMeals(db: Db, client: Client, month: string, userId: number | null): number[] {
  const booked = bookedFor(db, client.id, month)
  if (booked.length) return booked
  const stored = readMonth(db, client.id, month)
  if (!stored) throw new AppError(`Für ${formatMonth(month)} ist noch nichts eingetragen.`)
  const { staff, own } = toRow(db, client, stored, true)
  const { other } = hotelOf(db, client)
  const small = client.vatMethod === 'none'
  const line = (amount: number, account: string, contra: string, text: string): EntryInput => ({ date: endOfMonth(`${month}-01`), amount, side: 'S', account, contra, text, origin: origin(month) })
  const staffAccount = staff.rate === 7 ? other.staff7 : other.staff19
  const entries = [
    line(staff.benefit, other.staffCost, staffAccount, `Mahlzeiten Personal ${formatMonth(month)}`),
    line(own.net7 + (small ? 0 : own.tax7), other.private, other.own7, `Eigenverbrauch ${formatMonth(month)}`),
    line(own.net19 + (small ? 0 : own.tax19), other.private, other.own19, `Eigenverbrauch ${formatMonth(month)}`),
  ].filter((e) => e.amount > 0)
  if (entries.length === 0) throw new AppError('Es gibt nichts zu buchen.')
  return post(db, client.id, entries, { userId, origin: 'manual' })
}
