import { z } from 'zod'
import { classifyLease, leaseEnd, leaseObligation, type LeasePlan, leasePayments, type LeaseTerms, rightOfUse, specialPaymentPlan } from '../../../core/assets/leasing.ts'
import type { LoanTerms, RemainingTerms } from '../../../core/assets/loan.ts'
import { addMonths } from '../../../core/dates.ts'
import { type Cents, round, sum } from '../../../core/money.ts'
import { type Db, json } from '../../db.ts'
import { AppError, client, withOlderDays, zCents, zDate, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { type FiscalYear, fiscalYear } from '../clients/index.ts'
import { requireLink } from '../documents/access.ts'
import { getChart } from '../ledger/chart.ts'
import { post } from '../ledger/service.ts'
import { standardAccount } from './accounts.ts'
import { bookedAmounts, type DueContext, type DueItem } from './due.ts'
import { checkDocument, nextNumber } from './store.ts'
import { mainBook } from './types.ts'

export const zTerms = z.object({
  object: z.enum(['movable', 'building']).default('movable'),
  coverage: z.enum(['full', 'partial']).default('partial'),
  usefulLife: z.number().int().positive().nullable().default(null),
  objectCost: zCents.positive().nullable().default(null),
  specialised: z.boolean().default(false),
  buyPrice: zCents.nonnegative().nullable().default(null),
  extensionRent: zCents.nonnegative().nullable().default(null),
  marketRent: zCents.positive().nullable().default(null),
  partial: z.enum(['put', 'share', 'cancel', 'mileage']).nullable().default(null),
  lessorShare: z.number().min(0).max(100).nullable().default(null),
  residual: zCents.nonnegative().nullable().default(null),
  ownerRisks: z.boolean().default(false),
  ifrsExempt: z.boolean().default(false),
})
const zLease = z.object({
  name: z.string().trim().min(2, 'Bezeichnung fehlt').max(120),
  lessor: z.string().trim().min(2, 'Leasinggeber fehlt').max(120),
  contractNo: z.string().trim().max(40).nullable().default(null),
  object: z.string().trim().max(200).default(''),
  documentId: zId.nullable().default(null),
  start: zDate,
  months: z.number().int().min(1).max(600),
  every: z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)]).default(1),
  payment: zCents.nonnegative(),
  special: zCents.nonnegative().default(0),
  vatRate: z.number().min(0).max(25).default(19),
  account: z.string().regex(/^\d{4,8}$/, 'Konto fehlt'),
  cost1: z.string().trim().max(36).nullable().default(null),
  terms: zTerms.prefault({}),
  treatment: z.enum(['lessor', 'lessee']).default('lessor'),
  /** Borrowing rate for the present value, percent per year. */
  rate: z.number().min(0).max(30).nullable().default(null),
  notes: z.string().trim().max(4000).nullable().default(null),
})
export type LeaseInput = z.input<typeof zLease>
export type Lease = Omit<z.output<typeof zLease>, 'terms'> & { id: number; terms: LeaseTerms; assetId: number | null; loanId: number | null }

export const loadLeases = (db: Db, clientId: number): Lease[] =>
  readRows('Leasingvertrag', db.all<Omit<Lease, 'terms'> & { terms: string }>('SELECT * FROM leases WHERE clientId = ? ORDER BY start DESC, id DESC', [clientId]), (r) => ({ ...r, terms: withOlderDays(() => zTerms.parse(json(r.terms, {}))) }))
function getLease(db: Db, clientId: number, id: number): Lease {
  const found = loadLeases(db, clientId).find((l) => l.id === id)
  if (!found) throw new AppError('Diesen Leasingvertrag gibt es nicht.', undefined, 404)
  return found
}
export function saveLease(db: Db, clientId: number, input: LeaseInput, id?: number, userId: number | null = null): number {
  const i = zLease.parse(input)
  const row = { ...i, terms: JSON.stringify(i.terms) }
  checkDocument(db, clientId, i.documentId, id ? getLease(db, clientId, id).documentId : null)
  if (!id) return db.insert('leases', { ...row, clientId, createdAt: new Date().toISOString(), createdBy: userId })
  db.update('leases', id, row)
  return id
}

/** A special payment is spread when the client draws up a balance sheet; on a cash basis only for terms above five years (§ 11 Abs. 2 Satz 3 EStG). */
export const spreads = (lease: Pick<Lease, 'special' | 'treatment' | 'months'>, book: 'hgb' | 'tax'): boolean => lease.special > 0 && lease.treatment === 'lessor' && (book === 'hgb' || lease.months > 60)

const between = (plan: Map<string, Cents>, from: string, to: string) => sum([...plan].filter(([m]) => m >= from.slice(0, 7) && m <= to.slice(0, 7)).map(([, a]) => a))

/** Cost of the year outside IFRS: instalments, and the share of the special payment. */
export const leaseExpense = (l: Lease, book: 'hgb' | 'tax', fy: Pick<FiscalYear, 'start' | 'end'>): Cents =>
  sum(leasePayments(l).filter((p) => p.date >= fy.start && p.date <= fy.end).map((p) => p.amount)) + between(spreads(l, book) ? specialPaymentPlan(l) : new Map(l.special ? [[l.start.slice(0, 7), l.special]] : []), fy.start, fy.end)
/** Part of the special payment that belongs to later years. */
export const prepaidRest = (l: Lease, book: 'hgb' | 'tax', date: string): Cents => (spreads(l, book) ? sum([...specialPaymentPlan(l)].filter(([m]) => m > date.slice(0, 7)).map(([, a]) => a)) : 0)

export function leasesDue(c: DueContext): DueItem[] {
  return loadLeases(c.db, c.client.id).filter((l) => spreads(l, mainBook(c.client))).flatMap((l): DueItem[] => {
    const amount = between(specialPaymentPlan(l), c.fy.start, c.to) - (c.booked.get(`lease:${l.id}:lease:all`) ?? 0)
    return amount ? [{ source: 'lease', refId: l.id, number: '', name: l.name, kind: 'lease', book: 'all', debit: l.account, credit: standardAccount(c.chart, 'accrual'), cost1: l.cost1, cost2: null, amount }] : []
  })
}

export interface LeaseObligation extends RemainingTerms {
  leaseId: number
  name: string
  lessor: string
  end: string
}
/** Off-balance obligations from leases on a day, for the notes (§ 285 Nr. 3a HGB). */
export const leaseObligations = (db: Db, clientId: number, date: string): LeaseObligation[] =>
  loadLeases(db, clientId).filter((l) => l.treatment === 'lessor' && l.start <= date && leaseEnd(l) > date).map((l) => ({ leaseId: l.id, name: l.name, lessor: l.lessor, end: leaseEnd(l), ...leaseObligation(l, date) }))

/** Interest rate at which the instalments pay back the cost, percent per year. */
export function impliedRate(cost: Cents, plan: LeasePlan): number {
  const count = leasePayments(plan).length - 1
  const debt = cost - plan.special - plan.payment
  const value = (rate: number) => {
    const q = (rate * plan.every) / 1200
    return sum(Array.from({ length: count }, (_, k) => plan.payment / (1 + q) ** (k + 1)))
  }
  if (debt <= 0 || value(0) <= debt) return 0
  let [low, high] = [0, 100]
  for (let n = 0; n < 60; n++) {
    const middle = (low + high) / 2
    if (value(middle) > debt) low = middle
    else high = middle
  }
  return round(low, 4)
}

export const leasesApi = {
  leases: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    return loadLeases(c.db, c.clientId).map((l) => ({
      ...l,
      end: leaseEnd(l),
      perYear: leaseExpense(l, mainBook(c.client), fy),
      obligation: l.treatment === 'lessor' && l.start <= fy.end ? leaseObligation(l, fy.end) : null,
      owner: classifyLease(l, l.terms).owner,
    }))
  }),
  lease: client('rewe:read', { id: zId, fiscalYearId: zId }, (c, i) => {
    const lease = getLease(c.db, c.clientId, i.id)
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    const booked = c.db.all<{ month: string; amount: number }>(
      `SELECT substr(date, 1, 7) AS month, debit - credit AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND account = ? AND phase <> 'open' AND book IN ('all','hgb')`, [c.clientId, fy.id, lease.account])
    const payments = leasePayments(lease).filter((p) => p.date >= fy.start && p.date <= fy.end).map((p) => {
      const at = booked.findIndex((b) => b.month === p.date.slice(0, 7) && Math.abs(b.amount - p.amount) <= 1)
      const hit = at >= 0 ? booked.splice(at, 1)[0] : undefined
      return { ...p, booked: hit !== undefined }
    })
    const spread = spreads(lease, mainBook(c.client))
    const plan = specialPaymentPlan(lease)
    const done = bookedAmounts(c.db, c.clientId, fy.id).get(`lease:${lease.id}:lease:all`) ?? 0
    return {
      lease, end: leaseEnd(lease), classification: classifyLease(lease, lease.terms), payments, obligation: leaseObligation(lease, fy.end), spread,
      special: spread ? { year: between(plan, fy.start, fy.end), booked: done, open: prepaidRest(lease, mainBook(c.client), fy.end) } : null,
      ifrs: lease.rate === null ? null : rightOfUse(lease, lease.rate),
      implied: lease.terms.objectCost ? impliedRate(lease.terms.objectCost, lease) : null,
    }
  }),
  /** Result of the decrees while the form is filled in. */
  classifyLease: client('rewe:read', { lease: zLease.pick({ start: true, months: true, every: true, payment: true, special: true, terms: true }) }, (_, i) => ({ ...classifyLease(i.lease, i.lease.terms), end: leaseEnd(i.lease), total: i.lease.special + sum(leasePayments(i.lease).map((p) => p.amount)) })),
  saveLease: client('rewe:write', { id: zId.optional(), lease: zLease }, (c, i) => {
    if (!getChart(c.db, c.client).get(i.lease.account)) throw new AppError(`Konto ${i.lease.account} gibt es nicht.`, 'account')
    requireLink(c, c.clientId, i.lease.documentId, i.id ? getLease(c.db, c.clientId, i.id).documentId : null)
    const id = saveLease(c.db, c.clientId, i.lease, i.id, c.user.id)
    c.audit(i.id ? 'update' : 'create', 'lease', id, i.lease)
    return { id }
  }),
  removeLease: client('rewe:write', { id: zId }, (c, i) => {
    const lease = getLease(c.db, c.clientId, i.id)
    if (lease.assetId) throw new AppError('Zu diesem Vertrag gehört eine Anlage im Verzeichnis.')
    if (c.db.value("SELECT 1 FROM assetBookings WHERE clientId = ? AND source = 'lease' AND refId = ? LIMIT 1", [c.clientId, lease.id])) throw new AppError('Die Sonderzahlung dieses Vertrags ist schon teilweise verteilt.')
    c.db.remove('leases', lease.id)
    c.audit('delete', 'lease', lease.id, lease)
    return true
  }),
  /** Finance lease: the object goes to the register, the debt becomes a loan with interest and repayment. */
  capitaliseLease: client('rewe:write', { id: zId, assetAccount: z.string().regex(/^\d{4,8}$/), cost: zCents.positive(), usefulLife: z.number().int().positive() }, (c, i) => {
    const lease = getLease(c.db, c.clientId, i.id)
    if (lease.assetId) throw new AppError('Der Vertrag ist schon aktiviert.')
    const chart = getChart(c.db, c.client)
    if (!chart.get(i.assetAccount)?.asset) throw new AppError('Bitte ein Konto des Anlagevermögens wählen.', 'assetAccount')
    if (i.cost <= lease.special + lease.payment) throw new AppError('Die Anschaffungskosten müssen über Sonderzahlung und erster Rate liegen.', 'cost')
    const rate = impliedRate(i.cost, lease)
    const count = leasePayments(lease).length
    if (count < 3) throw new AppError('Für einen Zins- und Tilgungsplan braucht der Vertrag mindestens drei Raten.')
    const debt = standardAccount(chart, 'leaseDebt')
    const method = { kind: 'linear', months: i.usefulLife } as const
    const assetId = c.db.insert('assets', {
      clientId: c.clientId, number: nextNumber(c.db, c.client), name: lease.name, account: chart.pad(i.assetAccount), type: lease.terms.object === 'building' ? 'building' : 'movable', acquired: lease.start, cost: i.cost,
      plans: JSON.stringify({ [mainBook(c.client)]: { method } }), cost1: lease.cost1, supplier: lease.lessor, documentNo: lease.contractNo, documentId: lease.documentId, createdAt: new Date().toISOString(), createdBy: c.user.id,
    })
    const [entryId] = post(c.db, c.clientId, [{ date: lease.start, amount: i.cost, side: 'S', account: chart.pad(i.assetAccount), contra: debt, taxKey: null, text: `Leasing ${lease.name}`.slice(0, 60), cost1: lease.cost1, origin: `asset:lease:${lease.id}` }], { origin: 'assets', userId: c.user.id })
    c.db.insert('assetSources', { clientId: c.clientId, assetId, entryId: entryId!, account: chart.pad(i.assetAccount), amount: i.cost })
    const terms: LoanTerms = {
      amount: i.cost - lease.special - lease.payment, payout: lease.start, disagio: 0, kind: 'annuity', rate, rates: [], every: lease.every, first: addMonths(lease.start, lease.every), end: addMonths(lease.start, (count - 1) * lease.every),
      repayFrom: null, instalment: lease.payment, dayCount: '30/360', fee: 0, extras: [], fixedUntil: null, opening: null,
    }
    const loanId = c.db.insert('loans', { clientId: c.clientId, name: `Leasing ${lease.name}`, lender: lease.lessor, contractNo: lease.contractNo, purpose: lease.object, account: debt, interestAccount: standardAccount(chart, 'interest'), feeAccount: null, moneyAccount: null, terms: JSON.stringify(terms), collateral: 'Eigentum des Leasinggebers', secured: 1, createdAt: new Date().toISOString(), createdBy: c.user.id })
    c.db.update('leases', lease.id, { treatment: 'lessee', assetId, loanId })
    c.audit('capitalise', 'lease', lease.id, { assetId, loanId, rate })
    return { assetId, loanId, rate }
  }),
}
