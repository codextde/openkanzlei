import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import type { State } from '../../../core/tax/est.ts'
import { type Holder, withholding } from '../../../core/tax/distribution.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../module.ts'
import { fiscalYears } from '../clients/index.ts'
import { type DueRow, getDue } from './account.ts'
import { ledgerComparison } from './comparison.ts'
import { book, bookedSources, type BookingProposal } from './posting.ts'
import { distributionProposals, paymentProposal } from './proposals.ts'
import { dueTitle } from './states.ts'

interface PaymentRow {
  id: number
  dueId: number
  date: string
  amount: Cents
}
interface DistributionRow {
  id: number
  profitYear: number
  resolvedOn: string
  paidOn: string
  amount: Cents
  fromContribution: Cents
  holders: string
}
const paidBefore = (db: Db, dueId: number, payment: { id: number; date: string } | null): Cents =>
  db.value<number>('SELECT COALESCE(SUM(amount), 0) FROM taxPayments WHERE dueId = $dueId AND ($id IS NULL OR date < $date OR (date = $date AND id < $id))', { dueId, id: payment?.id ?? null, date: payment?.date ?? null }) ?? 0

const proposalOf = (db: Db, owner: Client, p: PaymentRow): BookingProposal | null => paymentProposal(db, owner, getDue(db, owner.id, p.dueId), { date: p.date, amount: p.amount, before: paidBefore(db, p.dueId, p) })

export function bookPayment(db: Db, owner: Client, id: number, userId: number | null): 'posted' | 'linked' | null {
  const row = db.one<PaymentRow>('SELECT id, dueId, date, amount FROM taxPayments WHERE id = ? AND clientId = ?', [id, owner.id])
  if (!row) throw new AppError('Diese Zahlung gibt es nicht.', undefined, 404)
  const proposal = proposalOf(db, owner, row)
  return proposal && book(db, owner, { paymentId: id }, proposal, userId)
}

const distributionSql = 'SELECT id, profitYear, resolvedOn, paidOn, amount, fromContribution, holders FROM taxDistributions WHERE clientId = ?'
const planned = (db: Db, owner: Client, r: DistributionRow): BookingProposal[] =>
  distributionProposals(db, owner, { ...r, shares: withholding(r.amount, r.fromContribution, json<Holder[]>(r.holders, []), owner.state as State) })
export function bookDistribution(db: Db, owner: Client, id: number, userId: number | null): void {
  const row = db.one<DistributionRow>(`${distributionSql} AND id = ?`, [owner.id, id])
  if (!row) throw new AppError('Diese Ausschüttung gibt es nicht.', undefined, 404)
  for (const p of planned(db, owner, row)) book(db, owner, { distributionId: id }, p, userId)
}

const zItem = z.object({ kind: z.enum(['payment', 'distribution']), id: zId })
export const bookingApi = {
  paymentProposal: client('steuern:read', { id: zId, date: zDate, amount: zCents }, (c, i) => paymentProposal(c.db, c.client, getDue(c.db, c.clientId, i.id), { date: i.date, amount: i.amount, before: paidBefore(c.db, i.id, null) })),
  /** Tax account beside the books: where they differ, and what is still to be booked. null for people without books. */
  ledger: client('steuern:read', {}, (c) => {
    if (c.client.legalForm === 'privat') return null
    const years = fiscalYears(c.db, c.clientId).filter((y) => y.start <= today()).slice(0, 3)
    const earliest = years.filter((y) => y.status !== 'closed').at(-1)?.start
    const done = { payment: bookedSources(c.db, c.clientId, 'paymentId'), distribution: bookedSources(c.db, c.clientId, 'distributionId') }
    const payments = earliest ? c.db.all<PaymentRow & Omit<DueRow, 'id'>>("SELECT p.id, p.dueId, p.date, p.amount, d.tax, d.kind, d.quarter, d.year, d.period, d.town FROM taxPayments p JOIN taxDues d ON d.id = p.dueId WHERE p.clientId = ? AND d.tax <> 'est' AND p.date >= ? ORDER BY p.date, p.id", [c.clientId, earliest]) : []
    const distributions = earliest ? c.db.all<DistributionRow>(`${distributionSql} AND resolvedOn >= ? ORDER BY resolvedOn, id`, [c.clientId, earliest]) : []
    return {
      rows: years.flatMap((fy) => ledgerComparison(c.db, c.clientId, fy).map((r) => ({ ...r, fiscalYear: fy.name, closed: fy.status === 'closed' }))),
      open: [
        ...payments.filter((p) => !done.payment.has(p.id)).map((p) => ({ kind: 'payment' as const, id: p.id, date: p.date, amount: p.amount, title: dueTitle(p), proposals: [proposalOf(c.db, c.client, p)!] })),
        ...distributions.filter((d) => !done.distribution.has(d.id)).map((d) => ({ kind: 'distribution' as const, id: d.id, date: d.resolvedOn, amount: d.amount, title: `Gewinnausschüttung für ${d.profitYear}, Beschluss vom ${formatDate(d.resolvedOn)}`, proposals: planned(c.db, c.client, d) })),
      ],
    }
  }),
  bookOpen: client('steuern:write', { items: z.array(zItem).min(1, 'Bitte etwas auswählen').max(200) }, (c, i) => {
    if (!c.can('rewe:write')) throw new AppError('Zum Buchen fehlt Ihnen das Recht.', undefined, 403)
    c.db.tx(() => {
      for (const { kind, id } of i.items) {
        if (bookedSources(c.db, c.clientId, kind === 'payment' ? 'paymentId' : 'distributionId').has(id)) throw new AppError('Davon ist etwas schon gebucht. Bitte die Seite neu laden.')
        if (kind === 'payment') bookPayment(c.db, c.client, id, c.user.id)
        else bookDistribution(c.db, c.client, id, c.user.id)
      }
    })
    c.audit('book', 'taxAccount', c.clientId, i)
    return { count: i.items.length }
  }),
}
