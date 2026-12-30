import { z } from 'zod'
import { year as yearOf } from '../../../../core/dates.ts'
import { at, churchNr } from '../../../../core/industry/church/accounts.ts'
import { type Shift, shiftGain, shiftTable } from '../../../../core/industry/church/shifts.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../../module.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { post } from '../../ledger/service.ts'
import { requirePack } from '../store.ts'
import { booksAt, entriesFrom, takeBack } from './books.ts'
import { capitalView } from './capital.ts'

interface Row extends Shift {
  id: number
  name: string
  note: string | null
}
const shiftsOf = (db: Db, clientId: number) => db.all<Row>('SELECT id, date, name, book, proceeds, costs, note FROM churchShifts WHERE clientId = ? ORDER BY date DESC, id DESC', [clientId])
const originOf = (fy: FiscalYear) => `church:shifts:${fy.id}`

export function shiftView(db: Db, c: Client, fy: FiscalYear) {
  const rows = shiftsOf(db, c.id)
  const books = booksAt(db, c, fy, fy.end)
  const net = rows.filter((r) => r.date >= fy.start && r.date <= fy.end).reduce((n, r) => n + shiftGain(r), 0)
  const upTo = rows.filter((r) => r.date <= fy.end).reduce((n, r) => n + shiftGain(r), 0)
  const capital = capitalView(db, c, fy, fy.end)
  const booked = entriesFrom(db, c.id, originOf(fy)).length > 0
  // A loss of the year counts at once, a gain only when it stands in the balance sheet.
  const there = books.of(at.shifts) + (booked ? 0 : Math.min(0, net))
  const room = capital.goal === 'nominal' ? capital.kept - capital.nominal : capital.realGap === null ? null : -capital.realGap
  return {
    rows: rows.map((r) => ({ ...r, gain: shiftGain(r) })), years: shiftTable(rows), net, booked,
    /** What the income and expense accounts of the pack show for the year. */
    ledger: books.of(at.shiftGain, at.shiftLoss), reserve: books.of(at.shifts), balance: upTo,
    /** § 83c Abs. 1 Satz 3 BGB: gains may serve the purpose if the statutes do not forbid it and the Grundstock is kept. */
    usable: capital.shiftsExcluded ? 0 : room === null ? null : Math.max(0, Math.min(there, room)),
    shiftsExcluded: capital.shiftsExcluded,
  }
}

/** Moves the net result of the year from the profit into the item for regrouping, or takes a loss out of it. */
export function bookShifts(db: Db, c: Client, fy: FiscalYear, userId: number | null): number[] {
  const { net, booked } = shiftView(db, c, fy)
  if (booked) throw new AppError('Das Umschichtungsergebnis dieses Jahres ist schon eingestellt.')
  if (net === 0) throw new AppError('Für dieses Jahr gibt es kein Umschichtungsergebnis.')
  const chart = getChart(db, c)
  const nr = (n: number) => chart.std(churchNr(c.chart, n))
  const base = { date: fy.end, amount: Math.abs(net), account: nr(at.shifts), phase: 'close' as const, origin: originOf(fy) }
  return post(db, c.id, [net > 0 ? { ...base, side: 'H', contra: nr(at.toShifts), text: `Umschichtungsergebnis ${fy.name}` } : { ...base, side: 'S', contra: nr(at.fromShifts), text: `Umschichtungsverlust ${fy.name}` }], { userId, origin: 'closing' })
}

const amount = zCents.nonnegative()
export const shiftApi = {
  churchShifts: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    requirePack(c.db, c.clientId, 'church')
    return shiftView(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId))
  }),
  churchSaveShift: client('rewe:write', { id: zId.optional(), date: zDate, name: z.string().trim().min(2).max(120), book: amount, proceeds: amount, costs: amount, note: z.string().trim().max(200).nullable() }, (c, i) => {
    requirePack(c.db, c.clientId, 'church')
    const { clientId: _, id, ...row } = i as typeof i & { clientId?: number }
    const before = id ? c.db.one<Row>('SELECT * FROM churchShifts WHERE id = ? AND clientId = ?', [id, c.clientId]) : null
    if (id && !before) throw new AppError('Diese Umschichtung gibt es nicht.', undefined, 404)
    for (const date of new Set([i.date, before?.date ?? i.date])) refuseBooked(c.db, c.clientId, date)
    if (id) c.db.update('churchShifts', id, row)
    const saved = id ?? c.db.insert('churchShifts', { clientId: c.clientId, ...row })
    c.audit(id ? 'update' : 'create', 'churchShift', saved, row)
    return { id: saved }
  }),
  churchRemoveShift: client('rewe:write', { id: zId }, (c, i) => {
    const row = c.db.one<Row>('SELECT * FROM churchShifts WHERE id = ? AND clientId = ?', [i.id, c.clientId])
    if (!row) throw new AppError('Diese Umschichtung gibt es nicht.', undefined, 404)
    refuseBooked(c.db, c.clientId, row.date)
    c.db.remove('churchShifts', i.id)
    c.audit('delete', 'churchShift', i.id, row)
    return true
  }),
  churchBookShifts: client('rewe:write', { fiscalYearId: zId }, (c, i) => {
    requirePack(c.db, c.clientId, 'church')
    const entryIds = bookShifts(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), c.user.id)
    c.audit('book', 'churchShifts', i.fiscalYearId, { entryIds })
    return { entryIds }
  }),
  churchUnbookShifts: client('rewe:write', { fiscalYearId: zId }, (c, i) => {
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    takeBack(c.db, c.clientId, originOf(fy), c.user.id)
    c.audit('undo', 'churchShifts', fy.id)
    return true
  }),
}

function refuseBooked(db: Db, clientId: number, date: string): void {
  const fy = db.one<FiscalYear>('SELECT * FROM fiscalYears WHERE clientId = ? AND start <= ? AND "end" >= ?', [clientId, date, date])
  if (fy && entriesFrom(db, clientId, originOf(fy)).length) throw new AppError(`Das Umschichtungsergebnis ${yearOf(fy.end)} ist schon eingestellt. Bitte zuerst zurücknehmen.`)
}
