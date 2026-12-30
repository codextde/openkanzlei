import { daysInMonth, endOfMonth, formatMonth, today } from '../../../../core/dates.ts'
import { figures, type MonthFigures } from '../../../../core/industry/hotel/figures.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { post } from '../../ledger/service.ts'
import { byMonth } from './books.ts'
import { type Hotel, hotelOf } from './settings.ts'

export interface MonthRecord {
  month: string
  rooms: number
  days: number
  /** Room nights sold; null: the quantity on the lodging account counts. */
  sold: number | null
  /** Persons times nights. */
  guests: number | null
  covers: number | null
  taxedNights: number | null
  /** Amount from the return to the town, when it is not nights times rate. */
  cityTax: number | null
}
export interface MonthRow extends Omit<MonthRecord, 'cityTax'>, MonthFigures {
  entered: boolean
  lodging: number
  food: number
  cityTax: number
  /** Typed in instead of calculated. */
  cityTaxTyped: number | null
  cityTaxEntry: number | null
}

const origin = (month: string) => `hotel:cityTax:${month}`
const taxEntry = (db: Db, clientId: number, month: string) =>
  db.value<number>('SELECT id FROM entries e WHERE clientId = ? AND origin = ? AND reversalOf IS NULL AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id)', [clientId, origin(month)])

const cityTaxOf = (h: Hotel, r: Pick<MonthRecord, 'taxedNights' | 'cityTax'> | undefined): number => (h.cityTax.mode === 'none' || !r ? 0 : (r.cityTax ?? (r.taxedNights ?? 0) * h.cityTax.perNight))

export function monthRows(db: Db, client: Client, fy: FiscalYear): MonthRow[] {
  const h = hotelOf(db, client)
  const records = new Map(db.all<MonthRecord>('SELECT month, rooms, days, sold, guests, covers, taxedNights, cityTax FROM hotelMonths WHERE clientId = ? AND month BETWEEN ? AND ?', [client.id, fy.start.slice(0, 7), fy.end.slice(0, 7)]).map((r) => [r.month, r]))
  const quantities = new Map(db.all<{ month: string; n: number }>("SELECT substr(date, 1, 7) AS month, SUM(quantity) AS n FROM postings WHERE clientId = ? AND fiscalYearId = ? AND account = ? AND quantity IS NOT NULL GROUP BY month", [client.id, fy.id, h.accounts.lodging]).map((r) => [r.month, r.n]))
  const now = today().slice(0, 7)
  return [...byMonth(db, client, fy)].filter(([month]) => month <= now || records.has(month)).map(([month, a]) => {
    const r = records.get(month)
    const base = { rooms: r?.rooms ?? h.rooms, days: r?.days ?? daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5))), sold: r?.sold ?? quantities.get(month) ?? null, guests: r?.guests ?? null, covers: r?.covers ?? null, taxedNights: r?.taxedNights ?? null }
    const food = a.food + a.drinks
    return {
      month, ...base, entered: Boolean(r), lodging: a.lodging, food, cityTax: cityTaxOf(h, r), cityTaxTyped: r?.cityTax ?? null, cityTaxEntry: taxEntry(db, client.id, month),
      ...figures({ rooms: base.rooms, days: base.days, sold: base.sold ?? 0, guests: base.guests ?? 0, lodging: a.lodging, food, covers: base.covers ?? 0, seats: h.seats }),
    }
  })
}

export function saveMonth(db: Db, client: Client, r: MonthRecord): void {
  const length = daysInMonth(Number(r.month.slice(0, 4)), Number(r.month.slice(5)))
  if (r.days > length) throw new AppError(`${formatMonth(r.month)} hat nur ${length} Tage.`, 'days')
  if ((r.sold ?? 0) > r.rooms * r.days) throw new AppError(`Es gab höchstens ${r.rooms * r.days} Zimmernächte.`, 'sold')
  if (r.guests !== null && (r.taxedNights ?? 0) > r.guests) throw new AppError('Es können nicht mehr Nächte abgabepflichtig sein, als Gäste da waren.', 'taxedNights')
  const h = hotelOf(db, client)
  const before = db.one<MonthRecord>('SELECT * FROM hotelMonths WHERE clientId = ? AND month = ?', [client.id, r.month]) ?? undefined
  if (taxEntry(db, client.id, r.month) && cityTaxOf(h, before) !== cityTaxOf(h, r)) throw new AppError(`Die ${h.cityTax.name} für ${formatMonth(r.month)} ist schon gebucht. Bitte zuerst diese Buchung zurücknehmen.`, 'taxedNights')
  db.run('INSERT OR REPLACE INTO hotelMonths (clientId, month, rooms, days, sold, guests, covers, taxedNights, cityTax) VALUES ($clientId, $month, $rooms, $days, $sold, $guests, $covers, $taxedNights, $cityTax)', { clientId: client.id, month: r.month, rooms: r.rooms, days: r.days, sold: r.sold, guests: r.guests, covers: r.covers, taxedNights: r.taxedNights, cityTax: r.cityTax })
}

/**
 * City tax of a month. Owed by the guest it only passes through (durchlaufender Posten, § 10 Abs. 1 UStG) and is taken out of the lodging sales or
 * out of the money received. Owed by the house it belongs to the price of the room and is a cost.
 */
export function bookCityTax(db: Db, client: Client, month: string, from: 'revenue' | 'money', userId: number | null): number {
  const h = hotelOf(db, client)
  const { mode, name } = h.cityTax
  if (mode === 'none') throw new AppError('In den Einstellungen ist keine Kurtaxe hinterlegt.')
  if (taxEntry(db, client.id, month)) throw new AppError(`Die ${name} für ${formatMonth(month)} ist schon gebucht.`)
  const amount = cityTaxOf(h, db.one<MonthRecord>('SELECT * FROM hotelMonths WHERE clientId = ? AND month = ?', [client.id, month]) ?? undefined)
  if (amount <= 0) throw new AppError('Für diesen Monat sind noch keine abgabepflichtigen Nächte eingetragen.')
  const account = mode === 'house' ? h.other.cityTaxCost : from === 'revenue' ? h.accounts.lodging : h.other.money
  const [id] = post(db, client.id, [{ date: endOfMonth(`${month}-01`), amount, side: 'S', account, contra: h.other.cityTax, text: `${name} ${formatMonth(month)}`.slice(0, 60), origin: origin(month) }], { userId, origin: 'manual' })
  return id!
}
