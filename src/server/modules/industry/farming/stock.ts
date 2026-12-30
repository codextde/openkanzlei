import { z } from 'zod'
import { stockKinds, type StockKind } from '../../../../core/industry/farming/accounts.ts'
import { animalOf, herdValues } from '../../../../core/industry/farming/data.ts'
import { stockOn } from '../../../../core/industry/farming/register.ts'
import { type Cents, round, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, zCents } from '../../../module.ts'
import { type FiscalYear, fiscalYear, fiscalYearAt } from '../../clients/index.ts'
import { addDays } from '../../../../core/dates.ts'
import { post } from '../../ledger/service.ts'
import { packAccount } from '../store.ts'
import { herdsOf, movesOf } from './herds.ts'
import { ownRow, saveRow } from './land.ts'
import { farmSettings, stockBalance } from './settings.ts'

export const zStockKind = z.enum(Object.keys(stockKinds) as [StockKind, ...StockKind[]])
export const zStock = z.object({ kind: zStockKind, name: z.string().trim().min(1, 'Bezeichnung fehlt').max(80), quantity: z.number().positive('Menge fehlt').max(100_000_000), unit: z.string().trim().min(1, 'Einheit fehlt').max(12), value: zCents.nonnegative().max(1_000_000_000) })
export type StockInput = z.infer<typeof zStock>
export interface StockRow extends StockInput {
  id: number
  fiscalYearId: number
}
const totalOf = (r: Pick<StockInput, 'quantity' | 'value'>): Cents => round(r.quantity * r.value)

const rowsOf = (db: Db, client: Client, fy: FiscalYear): StockRow[] => db.all<StockRow>('SELECT * FROM farmStock WHERE clientId = ? AND fiscalYearId = ? ORDER BY id', [client.id, fy.id])
const stillOpen = (fy: FiscalYear) => {
  if (fy.status === 'closed') throw new AppError(`Das Wirtschaftsjahr ${fy.name} ist abgeschlossen.`)
}

export function saveStock(db: Db, client: Client, fy: FiscalYear, id: number | undefined, row: StockInput): number {
  stillOpen(fy)
  if (id !== undefined && ownRow<StockRow>(db, 'farmStock', client.id, id).fiscalYearId !== fy.id) throw new AppError('Diese Position gehört zu einem anderen Jahr.')
  if (row.kind === 'field' && farmSettings(db, client.id).fieldStock === 'waived') throw new AppError('Auf die Bewertung des Feldinventars wird verzichtet (R 14 Abs. 3 EStR).')
  return saveRow(db, 'farmStock', client.id, id, { fiscalYearId: fy.id, ...row })
}
export function removeStock(db: Db, client: Client, id: number): void {
  const row = ownRow<StockRow>(db, 'farmStock', client.id, id)
  stillOpen(fiscalYear(db, client.id, row.fiscalYearId))
  db.remove('farmStock', id)
}

/** Group values of the tax administration that fit an animal of the register. */
const valueKeys: Record<string, string> = {
  cow: 'cow', calf: 'female6', young: 'female24', heifer: 'heifer', beefShort: 'male12', beefLong: 'male', sow: 'sow', pig: 'pig', piglet12: 'piglet25', piglet20: 'piglet25', piglet30: 'piglet50',
  runner45: 'piglet50', runner60: 'pig', youngSow: 'youngSow', hen: 'hen', henBought: 'hen', broilerHeavy: 'broiler', broilerLight: 'broiler', pullet: 'pullet', duck: 'duck', turkeyOwn: 'turkey', turkeyBought: 'turkey', goose: 'goose', lamb: 'lamb', ewe: 'ewe', foal: 'horse2', horse: 'horse',
}
/** Takes the animals there on the last day into the inventory; rows of the same name are replaced. */
export function stockFromHerds(db: Db, client: Client, fy: FiscalYear): number {
  stillOpen(fy)
  const moves = movesOf(db, client.id)
  return db.tx(() => {
    const found = herdsOf(db, client.id).map((h) => ({ h, count: stockOn(moves, h.id, fy.end) })).filter((r) => r.count > 0)
    if (!found.length) throw new AppError('Am Ende des Wirtschaftsjahres sind keine Tiere im Register.')
    for (const { h, count } of found) {
      const before = db.one<StockRow>("SELECT * FROM farmStock WHERE clientId = ? AND fiscalYearId = ? AND kind = 'animals' AND name = ?", [client.id, fy.id, h.name])
      const value = before?.value ?? herdValues.find((v) => v.key === valueKeys[animalOf(h.animal).key])?.value ?? 0
      saveRow(db, 'farmStock', client.id, before?.id, { fiscalYearId: fy.id, kind: 'animals', name: h.name, quantity: count, unit: 'Stück', value })
    }
    return found.length
  })
}
/** Copies last year's list as a start; quantities are to be checked. */
export function stockFromLastYear(db: Db, client: Client, fy: FiscalYear): number {
  stillOpen(fy)
  const before = fiscalYearAt(db, client.id, addDays(fy.start, -1))
  const rows = before ? rowsOf(db, client, before) : []
  if (!rows.length) throw new AppError('Im Vorjahr gibt es keine Inventur.')
  if (rowsOf(db, client, fy).length) throw new AppError('Für dieses Jahr gibt es schon Positionen.')
  return db.tx(() => rows.map(({ kind, name, quantity, unit, value }) => db.insert('farmStock', { clientId: client.id, fiscalYearId: fy.id, kind, name, quantity, unit, value }))).length
}

export function stockView(db: Db, client: Client, fy: FiscalYear) {
  const rows = rowsOf(db, client, fy).map((r) => ({ ...r, total: totalOf(r) }))
  const settings = farmSettings(db, client.id)
  const books = client.profitMethod === 'bilanz'
  const kinds = (Object.keys(stockKinds) as StockKind[]).map((kind) => {
    const total = sum(rows.filter((r) => r.kind === kind).map((r) => r.total))
    const booked = books ? stockBalance(db, client, fy, kind) : 0
    return { kind, label: stockKinds[kind].label, account: packAccount(client, stockKinds[kind].stock.nr), total, booked, open: books ? total - booked : 0, waived: kind === 'field' && settings.fieldStock === 'waived' }
  })
  return { rows, kinds, books, day: fy.end, closed: fy.status === 'closed', settings, values: herdValues }
}

/** Brings the stock account to the value of the inventory; the difference goes to the change of stock. */
export function bookStock(db: Db, client: Client, fy: FiscalYear, kind: StockKind, userId: number | null): { id: number; amount: Cents } {
  if (client.profitMethod !== 'bilanz') throw new AppError('Der Mandant ermittelt den Gewinn mit der Einnahmenüberschussrechnung. Bestände ändern den Gewinn dort nicht.')
  const k = stockView(db, client, fy).kinds.find((x) => x.kind === kind)!
  if (k.open === 0) throw new AppError(`Der Bestand auf Konto ${k.account} stimmt schon.`)
  const [id] = post(
    db, client.id,
    [{ date: fy.end, amount: Math.abs(k.open), side: k.open > 0 ? 'S' : 'H', account: k.account, contra: packAccount(client, stockKinds[kind].change.nr), text: `Inventur ${fy.name}: ${k.label}`.slice(0, 60), phase: 'close', origin: `farm:stock:${fy.id}:${kind}` }],
    { userId, origin: 'closing' },
  )
  return { id: id!, amount: k.open }
}
