import { z } from 'zod'
import { year } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { AppError, zCents, zDate, zId } from '../../module.ts'
import { accountName, body, type Books, nextNumber, requireAccount, requireMeasure, requirePartner, requireProduct, yearOf } from './base.ts'
import { budgetsOf, fundsAccount, fundsFor, unitName, figuresOf } from './funds.ts'

interface Reservation {
  id: number
  fiscalYearId: number
  kind: 'note' | 'order'
  nr: number
  date: string
  /** Year whose budget pays. Later than the year of `date`: needs an authorisation to commit. */
  payYear: number
  product: string
  account: string
  measure: string
  amount: number
  used: number
  partnerId: number | null
  text: string
  status: 'open' | 'closed'
  createdBy: number
}
const zReservation = {
  kind: z.enum(['note', 'order']), date: zDate, payYear: z.number().int().min(2000).max(2100), product: z.string(), account: z.string(), measure: z.string().default(''), amount: zCents.positive('Der Betrag fehlt'), partnerId: zId.nullable().default(null), text: z.string().trim().min(2, 'Der Zweck fehlt').max(200),
}

/** Authorisations to commit later years: planned in the budget and used by orders, per account and measure. */
export function commitments(b: Books, budgetYear: number, fiscalYearId: number) {
  const rows = new Map<string, { product: string; account: string; measure: string; year: number; planned: number; used: number }>()
  const at = (product: string, account: string, measure: string, y: number) => {
    const key = `${measure || product}|${measure ? '' : account}|${y}`
    if (!rows.has(key)) rows.set(key, { product, account, measure, year: y, planned: 0, used: 0 })
    return rows.get(key)!
  }
  for (const budget of budgetsOf(b, fiscalYearId).filter((x) => x.nr === 0 || x.status !== 'draft')) {
    for (const l of b.db.all<{ product: string; account: string; measure: string; commit1: number; commit2: number; commit3: number }>('SELECT * FROM publicBudgetLines WHERE budgetId = ? AND (commit1 <> 0 OR commit2 <> 0 OR commit3 <> 0)', [budget.id])) {
      ;[l.commit1, l.commit2, l.commit3].forEach((n, k) => n && (at(l.product, l.account, l.measure, budgetYear + k + 1).planned += n))
    }
  }
  for (const r of b.db.all<Reservation>('SELECT * FROM publicReservations WHERE clientId = ? AND fiscalYearId = ? AND payYear > ?', [b.clientId, fiscalYearId, budgetYear])) at(r.product, fundsAccount(b, r.account) ?? r.account, r.measure, r.payYear).used += r.status === 'closed' ? r.used : r.amount
  return [...rows.values()].sort((x, y) => x.year - y.year || x.measure.localeCompare(y.measure))
}

export function saveReservation(b: Books, i: z.output<z.ZodObject<typeof zReservation>>): number {
  const account = requireAccount(b, i.account, ['expense', 'asset'])
  requireProduct(b, i.product)
  requireMeasure(b, i.measure)
  if (i.partnerId) requirePartner(b, i.partnerId)
  const fy = yearOf(b, i.date)
  const now = year(i.date)
  if (i.payYear < now || i.payYear > now + 3) throw new AppError('Das Haushaltsjahr der Zahlung liegt höchstens drei Jahre nach dem laufenden.', 'payYear')
  if (!fundsAccount(b, account)) throw new AppError('Für dieses Konto werden keine Mittel vorgemerkt.', 'account')
  return b.db.tx(() => {
    const id = b.db.insert('publicReservations', { ...i, account, clientId: b.clientId, fiscalYearId: fy.id, nr: nextNumber(b, 'publicReservations'), createdBy: b.userId })
    if (i.payYear > now) {
      const unit = commitments(b, now, fy.id).find((x) => x.year === i.payYear && (i.measure ? x.measure === i.measure : x.product === i.product && x.account === account))
      const left = (unit?.planned ?? 0) - (unit?.used ?? 0)
      if (left < 0) throw new AppError(`Die Verpflichtungsermächtigung für ${i.payYear} reicht nicht, es fehlen ${formatEuro(-left)} (${b.profile.texts.commitmentLaw}).`, 'amount')
    } else {
      const f = fundsFor(b, now, i.product, account, i.measure)
      if (f.status && f.status !== 'draft' && b.config.fundsCheck === 'block' && f.available < 0) throw new AppError(`${f.name}: Es fehlen ${formatEuro(-f.available)}.`, 'amount')
    }
    return id
  })
}
/** An invoice uses the reservation up; what is left stays reserved until somebody closes it. */
export function useReservation(b: Books, id: number, amount: number): void {
  const r = b.db.one<Reservation>('SELECT * FROM publicReservations WHERE id = ? AND clientId = ?', [id, b.clientId])!
  const used = r.used + amount
  b.db.update('publicReservations', id, { used, status: used >= r.amount ? 'closed' : 'open' })
}

export const reservationsApi = {
  reservations: body('rewe:read', { year: z.number().int() }, (c, i) => {
    const rows = c.db.all<Reservation & { name: string | null }>('SELECT r.*, p.name FROM publicReservations r LEFT JOIN partners p ON p.id = r.partnerId WHERE r.clientId = ? AND (r.payYear = ? OR substr(r.date, 1, 4) = ?) ORDER BY r.nr DESC', [c.clientId, i.year, String(i.year)])
    const fy = c.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ? AND substr(start, 1, 4) = ?', [c.clientId, String(i.year)])
    return { reservations: rows.map((r) => ({ ...r, accountName: accountName(c, r.account) })), commitments: fy ? commitments(c, i.year, fy).map((x) => ({ ...x, accountName: accountName(c, x.account) })) : [] }
  }),
  saveReservation: body('rewe:write', zReservation, (c, i) => {
    const id = saveReservation(c, i)
    c.audit('create', 'publicReservation', id, i)
    return { id }
  }),
  closeReservation: body('rewe:write', { id: zId }, (c, i) => {
    if (!c.db.run("UPDATE publicReservations SET status = 'closed' WHERE id = ? AND clientId = ? AND status = 'open'", [i.id, c.clientId]).changes) throw new AppError('Diese Vormerkung ist nicht offen.')
    c.audit('close', 'publicReservation', i.id)
    return true
  }),
  /** Every budget unit with what is left of it. */
  control: body('rewe:read', { year: z.number().int() }, (c, i) => {
    const f = figuresOf(c, i.year)
    return {
      status: f.budget?.status ?? null,
      units: [...f.units.values()].map((u) => ({ key: u.key, name: unitName(c, u), kind: u.pool ? 'pool' as const : u.measure ? 'measure' as const : 'line' as const, product: u.product, account: u.account, measure: u.measure, parts: [...u.parts].map((p) => p.split('|') as [string, string]), ...u.figures })).sort((x, y) => x.product.localeCompare(y.product) || x.account.localeCompare(y.account)),
    }
  }),
}
