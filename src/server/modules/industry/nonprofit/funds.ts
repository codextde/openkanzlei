import { z } from 'zod'
import { year as yearOf } from '../../../../core/dates.ts'
import { at, nonprofitNr } from '../../../../core/industry/nonprofit/accounts.ts'
import { freeMaximum, freeReserve, fundsStatement, type ReserveKind, reserveKindIds, reserveKinds, type UseKind, useKinds } from '../../../../core/industry/nonprofit/funds.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../../module.ts'
import { type FiscalYear, fiscalYear, fiscalYears } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { post } from '../../ledger/service.ts'
import { balancesAt } from '../../reports/data.ts'
import { entriesFrom, takeBack } from '../church/books.ts'
import { keysOf, ofRole, type SphereBooks, sphereBooks } from './books.ts'
import { allIncome } from './limits.ts'
import { need, rate, settingsOf } from './settings.ts'

interface Reserve { id: number; kind: ReserveKind; name: string; reason: string | null; goal: number | null; until: string | null }
interface Move { id: number; reserveId: number; date: string; amount: number; note: string | null }
const originOf = (moveId: number) => `np:move:${moveId}`
const reservesOf = (db: Db, clientId: number) => db.all<Reserve>('SELECT id, kind, name, reason, goal, until FROM npReserves WHERE clientId = ? ORDER BY id', [clientId])
const movesOf = (db: Db, clientId: number, to: string) => db.all<Move>('SELECT id, reserveId, date, amount, note FROM npMoves WHERE clientId = ? AND date <= ? ORDER BY date, id', [clientId, to])

/** Funds to be used in time that came in during a year: gross income of the ideeller Bereich and the surplus of each other sphere. */
const inflowOf = (b: SphereBooks, toAssets: number): number => Math.max(0, b.income.ideell - toAssets) + sum((['vermoegen', 'zweck', 'geschaeft'] as const).map((s) => Math.max(0, b.result[s])))

function balanceRows(db: Db, c: Client, fy: FiscalYear) {
  const chosen = new Map(db.all<{ account: string; use: UseKind }>('SELECT account, use FROM npUses WHERE clientId = ?', [c.id]).map((r) => [r.account, r.use]))
  return balancesAt(db, c, fy, fy.end).list.flatMap(({ account, amount }) => {
    const place = account.hgb ?? ''
    if (!['asset', 'liability', 'tax_in', 'tax_out', 'customer', 'supplier'].includes(account.kind) || !/^(aktiva|passiva)/.test(place || (account.kind === 'customer' || account.kind === 'supplier' ? 'aktiva' : ''))) return []
    // On the cash basis an unpaid invoice is neither income nor cost yet.
    if (c.profitMethod === 'euer' && (account.kind === 'customer' || account.kind === 'supplier')) return []
    const usual: UseKind = account.asset || place.startsWith('aktiva.A') || place.startsWith('passiva.C.2') ? 'zweck' : 'mittel'
    return [{ account: account.nr, name: account.name, amount, use: chosen.get(account.nr) ?? usual, own: chosen.has(account.nr) }]
  }).sort((a, b) => a.account.localeCompare(b.account))
}

export function fundsView(db: Db, c: Client, fy: FiscalYear) {
  const s = settingsOf(db, c)
  const keys = keysOf(db, c.id)
  const years = fiscalYears(db, c.id).filter((y) => y.end <= fy.end).toReversed()
  const moves = movesOf(db, c.id, fy.end)
  const reserves = reservesOf(db, c.id)
  const kindOf = new Map(reserves.map((r) => [r.id, r.kind]))
  const added = (y: FiscalYear, kind: ReserveKind) => sum(moves.filter((m) => m.date >= y.start && m.date <= y.end && kindOf.get(m.reserveId) === kind && m.amount > 0).map((m) => m.amount))
  const perYear = years.map((y) => {
    const books = sphereBooks(db, c, y)
    const toAssets = ofRole(books, ['toAssets'], keys, 'ideell')
    const basis = { assets: books.result.vermoegen, income: books.income.ideell - toAssets, purpose: books.result.zweck, business: books.result.geschaeft }
    const maximum = freeMaximum(basis, rate('freeShare', y.end))
    return { fy: y, year: yearOf(y.end), income: allIncome(books), inflow: inflowOf(books, toAssets), basis, maximum, free: { year: yearOf(y.end), own: maximum.total, shares: added(y, 'beteiligung'), used: added(y, 'frei') } }
  })
  const now = perYear.at(-1)!
  const known = new Set(perYear.map((y) => y.year))
  const free = freeReserve([...s.freeBefore.filter((f) => !known.has(f.year)).map((f) => ({ year: f.year, own: f.amount, shares: 0, used: 0 })), ...perYear.map((y) => y.free)])
  const accounts = balanceRows(db, c, fy)
  const list = reserves.map((r) => {
    const mine = moves.filter((m) => m.reserveId === r.id)
    return {
      ...r, amount: sum(mine.map((m) => m.amount)),
      moves: mine.map((m) => ({ ...m, booked: entriesFrom(db, c.id, originOf(m.id)).length > 0 })),
      late: r.until !== null && r.until < fy.end && sum(mine.map((m) => m.amount)) > 0,
    }
  })
  const statement = fundsStatement({ accounts, reserves: list, inflow: now.inflow, inflowBefore: perYear.at(-2)?.inflow ?? 0, income: now.income, limit: rate('fundsLimit', fy.end), released: s.released })
  return {
    year: now.year, accounts, reserves: list, statement, income: now.income, limit: rate('fundsLimit', fy.end), released: s.released,
    basis: now.basis, maximum: now.maximum, free, percent: rate('freeShare', fy.end),
    firstYear: perYear.length === 1, bookable: c.profitMethod === 'bilanz', unbooked: list.flatMap((r) => r.moves).filter((m) => !m.booked && m.date >= fy.start).length,
  }
}
const places: Record<ReserveKind, number> = { projekt: at.project, betrieb: at.working, ersatz: at.replacement, frei: at.freeReserve, beteiligung: at.shares, vermoegen: at.capital, aufbau: at.capital }

/** Moves the reserves of a year inside the equity. Only for bodies with a balance sheet. */
export function bookReserves(db: Db, c: Client, fy: FiscalYear, userId: number | null): number[] {
  if (c.profitMethod !== 'bilanz') throw new AppError('Bei einer Einnahmenüberschussrechnung gibt es nichts zu buchen. Das Verzeichnis ist der Nachweis.')
  const kinds = new Map(reservesOf(db, c.id).map((r) => [r.id, r]))
  const open = movesOf(db, c.id, fy.end).filter((m) => m.date >= fy.start && !entriesFrom(db, c.id, originOf(m.id)).length)
  if (!open.length) throw new AppError('Alle Bewegungen dieses Jahres sind gebucht.')
  const chart = getChart(db, c)
  const nr = (n: number) => chart.std(nonprofitNr(c.chart, n))
  return post(db, c.id, open.map((m) => {
    const r = kinds.get(m.reserveId)!
    const up = m.amount > 0
    return { date: m.date, amount: Math.abs(m.amount), side: up ? 'H' as const : 'S' as const, account: nr(places[r.kind]), contra: nr(up ? at.toReserve : at.fromReserve), text: `${up ? 'Zuführung' : 'Auflösung'} ${r.name}`.slice(0, 60), phase: 'close' as const, origin: originOf(m.id) }
  }), { userId, origin: 'closing' })
}

const own = (db: Db, clientId: number, id: number): Reserve => {
  const row = db.one<Reserve>('SELECT id, kind, name, reason, goal, until FROM npReserves WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Rücklage gibt es nicht.')
  return row
}
export const fundsApi = {
  npFunds: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    need(c.db, c.clientId)
    return fundsView(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId))
  }),
  npSetUse: client('rewe:write', { account: z.string().max(12), use: z.enum(Object.keys(useKinds) as [UseKind, ...UseKind[]]) }, (c, i) => {
    need(c.db, c.clientId)
    c.db.run('INSERT INTO npUses (clientId, account, use) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET use = excluded.use', [c.clientId, i.account, i.use])
    c.audit('assign', 'npUse', i.account, i)
    return true
  }),
  npSaveReserve: client('rewe:write', { id: zId.optional(), kind: z.enum(reserveKindIds), name: z.string().trim().min(2).max(100), reason: z.string().trim().max(500).nullable(), goal: zCents.positive().nullable(), until: zDate.nullable() }, (c, i) => {
    need(c.db, c.clientId)
    if (i.kind === 'projekt' && !i.reason) throw new AppError('Beschreiben Sie das Vorhaben. Ohne konkretes Vorhaben erkennt das Finanzamt die Rücklage nicht an.', 'reason')
    const row = { kind: i.kind, name: i.name, reason: i.reason, goal: i.goal, until: i.until }
    if (i.id) {
      if (own(c.db, c.clientId, i.id).kind !== i.kind && c.db.value('SELECT id FROM npMoves WHERE reserveId = ? LIMIT 1', [i.id])) throw new AppError('Die Art lässt sich nur ändern, solange es keine Bewegungen gibt.', 'kind')
      c.db.update('npReserves', i.id, row)
    }
    const id = i.id ?? c.db.insert('npReserves', { clientId: c.clientId, ...row })
    c.audit('save', 'npReserve', id, i)
    return { id }
  }),
  npRemoveReserve: client('rewe:write', { id: zId }, (c, i) => {
    own(c.db, c.clientId, i.id)
    if (c.db.value('SELECT id FROM npMoves WHERE reserveId = ? LIMIT 1', [i.id])) throw new AppError('Die Rücklage hat Bewegungen. Lösen Sie sie auf, statt sie zu löschen.')
    c.audit('delete', 'npReserve', i.id)
    return c.db.run('DELETE FROM npReserves WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0
  }),
  npAddMove: client('rewe:write', { reserveId: zId, date: zDate, amount: zCents, note: z.string().trim().max(200).nullable() }, (c, i) => {
    need(c.db, c.clientId)
    const r = own(c.db, c.clientId, i.reserveId)
    if (i.amount === 0) throw new AppError('Geben Sie einen Betrag an.', 'amount')
    const stock = c.db.value<number>('SELECT coalesce(sum(amount), 0) FROM npMoves WHERE reserveId = ?', [r.id])!
    if (stock + i.amount < 0) throw new AppError('Es lässt sich nicht mehr auflösen, als in der Rücklage steht.', 'amount')
    const id = c.db.insert('npMoves', { clientId: c.clientId, reserveId: r.id, date: i.date, amount: i.amount, note: i.note || null })
    c.audit('create', 'npMove', id, { ...i, reserve: reserveKinds[r.kind].label })
    return { id }
  }),
  npRemoveMove: client('rewe:write', { id: zId }, (c, i) => {
    if (!c.db.value('SELECT id FROM npMoves WHERE id = ? AND clientId = ?', [i.id, c.clientId])) throw new AppError('Diese Bewegung gibt es nicht.')
    c.db.tx(() => {
      takeBack(c.db, c.clientId, originOf(i.id), c.user.id)
      c.db.run('DELETE FROM npMoves WHERE id = ?', [i.id])
    })
    c.audit('delete', 'npMove', i.id)
    return true
  }),
  npBookReserves: client('rewe:write', { fiscalYearId: zId }, (c, i) => {
    need(c.db, c.clientId)
    const entryIds = bookReserves(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), c.user.id)
    c.audit('book', 'npReserves', i.fiscalYearId, { entryIds })
    return { entryIds }
  }),
}
