import { z } from 'zod'
import { formatDate, year as yearOf } from '../../../../core/dates.ts'
import { at, churchNr } from '../../../../core/industry/church/accounts.ts'
import { type CapitalKind, capitalKindIds, capitalKinds, capitalOf, capitalTarget, consumption, openWindow } from '../../../../core/industry/church/capital.ts'
import { church as pack } from '../../../../core/industry/packs/church.ts'
import { rateAt } from '../../../../core/industry/rates.ts'
import type { EntryInput } from '../../../../core/ledger/types.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../../module.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { post } from '../../ledger/service.ts'
import { checkDay } from '../../reports/data.ts'
import { requirePack } from '../store.ts'
import { booksAt, entriesFrom, takeBack } from './books.ts'
import { churchSettings, priceIndex } from './settings.ts'

export interface CapitalRow {
  id: number
  date: string
  kind: CapitalKind
  amount: number
  giver: string | null
  note: string | null
}
export const movements = (db: Db, clientId: number) => db.all<CapitalRow>('SELECT id, date, kind, amount, giver, note FROM churchCapital WHERE clientId = ? ORDER BY date, id', [clientId])
const originOf = (id: number) => `church:capital:${id}`

/** Grundstock of a day: what it has to be worth, and what the books show. */
export function capitalView(db: Db, c: Client, fy: FiscalYear, to: string) {
  const s = churchSettings(db, c)
  const moves = movements(db, c.id)
  const books = booksAt(db, c, fy, to)
  const index = priceIndex(s.index)
  const target = capitalTarget(moves, index, to)
  // The value of a running year is published in the January after it; until then last year's shows where things stand.
  const now = yearOf(to)
  const estimate = target.missing.length === 1 && target.missing[0] === now && index[now - 1] ? { year: now - 1, real: capitalTarget(moves, { ...index, [now]: index[now - 1]! }, to).real! } : null
  const stock = books.of(at.founding, at.additions, at.allotted) + books.standard
  const shifts = books.of(at.shifts)
  const preservation = books.of(at.preservation)
  const kept = stock + shifts + preservation
  const window = s.foundedOn ? openWindow(s.foundedOn, rateAt(pack.rates!, 'capitalYears', s.foundedOn)) : null
  const left = capitalOf(moves, to, 'verbrauch')
  const drawn = moves.filter((m) => m.date <= to && (m.kind === 'entnahme' || m.kind === 'aufstockung')).reduce((n, m) => n - capitalKinds[m.kind].sign * m.amount, 0)
  return {
    day: to, goal: s.goal, shiftsExcluded: s.shiftsExcluded, ...target, estimate, stock, shifts, preservation, kept, equity: books.equity, result: books.result,
    consumable: { register: left, books: books.of(at.consumable) },
    /** Part of the Grundstock that was used and has to come back, § 83c Abs. 2 BGB. */
    owed: Math.max(0, drawn),
    /** The register and the capital accounts say different things. */
    difference: stock - target.nominal,
    nominalKept: books.equity >= target.nominal,
    /** To the real value, with last year's index while the current one is missing. */
    realGap: target.real === null && !estimate ? null : (target.real ?? estimate!.real) - kept,
    window, outside: window ? moves.filter((m) => m.kind === 'zufuehrung' && (m.date < window.from || m.date > window.to)).map((m) => m.id) : [],
    consumption: s.body === 'verbrauch' && s.until && s.foundedOn ? consumption({ foundedOn: s.foundedOn, until: s.until, left, year: yearOf(to), atLeast: rateAt(pack.rates!, 'consumeYears', to) }) : null,
  }
}

/** Accounts a movement goes to: capital on the left, where it comes from on the right. */
const target: Partial<Record<CapitalKind, number>> = { stiftung: at.founding, zustiftung: at.additions, widmung: at.allotted, zufuehrung: at.allotted, aufstockung: at.allotted, verbrauchsvermoegen: at.consumable }

export function bookMovement(db: Db, c: Client, m: CapitalRow, money: string | null, userId: number | null): number[] {
  const chart = getChart(db, c)
  const nr = (n: number) => chart.std(churchNr(c.chart, n))
  const base = { date: m.date, amount: m.amount, origin: originOf(m.id), text: [capitalKinds[m.kind].label, m.giver].filter(Boolean).join(' ').slice(0, 60) }
  const gift = m.kind === 'stiftung' || m.kind === 'zustiftung' || m.kind === 'verbrauchsvermoegen'
  if (gift && !money) throw new AppError('Bitte das Konto wählen, auf dem die Zuwendung angekommen ist.', 'money')
  const entry: EntryInput =
    m.kind === 'verbrauch' ? { ...base, side: 'S', account: nr(at.consumable), contra: nr(at.consumed) }
    : m.kind === 'entnahme' ? { ...base, side: 'S', account: nr(at.founding), contra: nr(at.consumed) }
    : { ...base, side: 'S', account: gift ? chart.std(money!) : nr(at.toCapital), contra: nr(target[m.kind]!) }
  return post(db, c.id, [entry], { userId, origin: 'manual' })
}

const zMovement = { date: zDate, kind: z.enum(capitalKindIds), amount: zCents.positive('Bitte einen Betrag über null eintragen.'), giver: z.string().trim().max(80).nullable(), note: z.string().trim().max(200).nullable() }
const find = (db: Db, clientId: number, id: number): CapitalRow => {
  const row = db.one<CapitalRow>('SELECT id, date, kind, amount, giver, note FROM churchCapital WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Bewegung gibt es nicht.', undefined, 404)
  return row
}

export const capitalApi = {
  churchCapital: client('rewe:read', { fiscalYearId: zId, to: zDate }, (c, i) => {
    requirePack(c.db, c.clientId, 'church')
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    const view = capitalView(c.db, c.client, fy, checkDay(fy, i.to))
    return { ...view, movements: movements(c.db, c.clientId).map((m) => ({ ...m, label: capitalKinds[m.kind].label, sign: capitalKinds[m.kind].sign, booked: entriesFrom(c.db, c.clientId, originOf(m.id)).length > 0, late: view.outside.includes(m.id) })) }
  }),
  churchSaveCapital: client('rewe:write', { id: zId.optional(), ...zMovement, book: z.boolean().default(false), money: z.string().trim().regex(/^\d{4,8}$/).nullable().default(null) }, (c, i) => {
    requirePack(c.db, c.clientId, 'church')
    const row = { date: i.date, kind: i.kind, amount: i.amount, giver: i.giver || null, note: i.note || null }
    if (i.id) {
      const before = find(c.db, c.clientId, i.id)
      const changed = before.date !== i.date || before.kind !== i.kind || before.amount !== i.amount
      if (changed && entriesFrom(c.db, c.clientId, originOf(i.id)).length) throw new AppError('Diese Bewegung ist gebucht. Bitte löschen und neu erfassen.')
      c.db.update('churchCapital', i.id, row)
    }
    const id = i.id ?? c.db.insert('churchCapital', { clientId: c.clientId, ...row })
    c.audit(i.id ? 'update' : 'create', 'churchCapital', id, row)
    const entryIds = i.book && !entriesFrom(c.db, c.clientId, originOf(id)).length ? bookMovement(c.db, c.client, { id, ...row }, i.money, c.user.id) : []
    return { id, entryIds }
  }),
  churchRemoveCapital: client('rewe:write', { id: zId }, (c, i) => {
    const row = find(c.db, c.clientId, i.id)
    takeBack(c.db, c.clientId, originOf(i.id), c.user.id)
    c.db.remove('churchCapital', i.id)
    c.audit('delete', 'churchCapital', i.id, { ...row, text: `${capitalKinds[row.kind].label} ${formatDate(row.date)}` })
    return true
  }),
}
