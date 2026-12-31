import { z } from 'zod'
import { makeDate, monthsBetween, startOfMonth, year } from '../../../../core/dates.ts'
import { leaseAccounts, supportAccounts } from '../../../../core/industry/farming/accounts.ts'
import { type LandUse, landUse, landUses, paymentKinds } from '../../../../core/industry/farming/data.ts'
import { type Cents, round, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, zCents, zDate } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { balances } from '../../ledger/service.ts'
import { packAccount } from '../store.ts'

const text = (max: number) => z.string().trim().max(max).nullable()
export const zParcel = z.object({
  name: z.string().trim().min(1, 'Bezeichnung fehlt').max(80), municipality: text(80), district: text(80), field: text(20), parcel: text(40),
  area: z.number().positive('Größe fehlt').max(100_000), use: z.string().refine((u) => landUses.some((x) => x.key === u), 'Nutzung fehlt'),
  held: z.enum(['own', 'leased', 'out']), partner: text(80), rent: zCents.nonnegative().max(100_000_000).nullable(), from: zDate, until: zDate.nullable(), notes: text(500),
})
export type ParcelInput = z.infer<typeof zParcel>
export interface Parcel extends ParcelInput {
  id: number
}

export const zPayment = z.object({ year: z.number().int().min(2000).max(2100), kind: z.enum(Object.keys(paymentKinds) as [keyof typeof paymentKinds, ...(keyof typeof paymentKinds)[]]), amount: zCents.positive('Betrag fehlt'), paidOn: zDate.nullable(), notes: text(200) })
export interface Payment extends z.infer<typeof zPayment> {
  id: number
}

/** Deletes or changes only what belongs to the client. */
export function ownRow<T>(db: Db, table: 'farmParcels' | 'farmPayments' | 'farmHerds' | 'farmMoves' | 'farmStock' | 'farmGains' | 'farmCrops', clientId: number, id: number): T {
  const row = db.one<T>(`SELECT * FROM ${table} WHERE id = ? AND clientId = ?`, [id, clientId])
  if (!row) throw new AppError('Diesen Eintrag gibt es nicht.', undefined, 404)
  return row
}
export function saveRow(db: Db, table: Parameters<typeof ownRow>[1], clientId: number, id: number | undefined, values: Parameters<Db['insert']>[1]): number {
  if (id === undefined) return db.insert(table, { clientId, ...values })
  ownRow(db, table, clientId, id)
  db.update(table, id, values)
  return id
}

export function saveParcel(db: Db, client: Client, id: number | undefined, parcel: ParcelInput): number {
  if (parcel.until && parcel.until < parcel.from) throw new AppError('Das Ende liegt vor dem Beginn.', 'until')
  return saveRow(db, 'farmParcels', client.id, id, parcel)
}

/** "Musterhusen, Flur 3, Flurstück 41/2" */
export const placeOf = (p: Pick<Parcel, 'municipality' | 'district' | 'field' | 'parcel'>): string => [p.municipality, p.district && p.district !== p.municipality ? p.district : null, p.field && `Flur ${p.field}`, p.parcel && `Flurstück ${p.parcel}`].filter(Boolean).join(', ')
export const parcelsOf = (db: Db, clientId: number): Parcel[] => db.all<Parcel>('SELECT * FROM farmParcels WHERE clientId = ? ORDER BY name, id', [clientId])
const activeOn = (p: Parcel, day: string) => p.from <= day && (p.until === null || p.until >= day)

/** 15 May decides about the area (§ 13a Abs. 1 Satz 1 Nr. 3 EStG); a short year without it takes its last day. */
export function areaDay(fy: Pick<FiscalYear, 'start' | 'end'>): string {
  const day = [year(fy.start), year(fy.end)].map((y) => makeDate(y, 5, 15)).find((d) => d >= fy.start && d <= fy.end)
  return day ?? fy.end
}

export interface LandSums {
  own: number
  leased: number
  out: number
  /** Own and leased land the farm works itself. */
  farmed: number
  /** Hectares that count for the livestock limit. */
  counted: number
  /** Agricultural use without special uses, for § 13a. */
  plain: number
  forest: number
  special: Record<string, number>
}
export function landSums(parcels: Parcel[], day: string): LandSums {
  const active = parcels.filter((p) => activeOn(p, day))
  const area = (rows: Parcel[], weight: (p: Parcel) => number = () => 1) => round(sum(rows.map((p) => p.area * weight(p))), 4)
  const worked = active.filter((p) => p.held !== 'out')
  const kind = (k: LandUse['kind']) => worked.filter((p) => landUse(p.use).kind === k)
  const special: Record<string, number> = {}
  for (const p of kind('special')) special[landUse(p.use).special!] = round((special[landUse(p.use).special!] ?? 0) + p.area, 4)
  return {
    own: area(active.filter((p) => p.held === 'own')), leased: area(active.filter((p) => p.held === 'leased')), out: area(active.filter((p) => p.held === 'out')),
    farmed: area(worked), counted: area(worked, (p) => landUse(p.use).factor), plain: area(kind('farm')), forest: area(kind('forest')), special,
  }
}

/** Months of a contract inside the year. */
const monthsIn = (p: Parcel, fy: FiscalYear): number => {
  const from = p.from > fy.start ? p.from : fy.start
  const to = p.until && p.until < fy.end ? p.until : fy.end
  return to < from ? 0 : monthsBetween(startOfMonth(from), to) + 1
}
export const rentIn = (p: Parcel, fy: FiscalYear): Cents => round((p.area * (p.rent ?? 0) * monthsIn(p, fy)) / 12)

const booked = (db: Db, client: Client, fy: FiscalYear, accounts: string[]) => {
  const own = balances(db, client.id, fy)
  return sum(accounts.map((nr) => (own.get(nr)?.balance ?? 0) - (own.get(nr)?.opening ?? 0)))
}

export function landView(db: Db, client: Client, fy: FiscalYear) {
  const parcels = parcelsOf(db, client.id)
  const day = areaDay(fy)
  const rows = parcels.map((p) => ({ ...p, useLabel: landUse(p.use).label, active: activeOn(p, day), rentYear: p.held === 'own' ? 0 : rentIn(p, fy) }))
  const due = sum(rows.filter((p) => p.held === 'leased').map((p) => p.rentYear))
  const paid = booked(db, client, fy, leaseAccounts.map((a) => packAccount(client, a)))
  const payments = db.all<Payment>('SELECT * FROM farmPayments WHERE clientId = ? ORDER BY year DESC, id', [client.id])
  const support = -booked(db, client, fy, [supportAccounts.direct, supportAccounts.further].map((a) => packAccount(client, a.nr)))
  const inYear = payments.filter((p) => p.paidOn !== null && p.paidOn >= fy.start && p.paidOn <= fy.end)
  return {
    day, rows, sums: landSums(parcels, day),
    lease: { due, booked: paid, difference: due - paid, income: sum(rows.filter((p) => p.held === 'out').map((p) => p.rentYear)) },
    payments: payments.map((p) => ({ ...p, label: paymentKinds[p.kind] })),
    support: { listed: sum(inYear.map((p) => p.amount)), booked: support },
  }
}
