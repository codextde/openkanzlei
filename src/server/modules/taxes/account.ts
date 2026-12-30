import { z } from 'zod'
import { ibanProblem } from '../../../core/bank/iban.ts'
import { today } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import { lateCharges, prepayments } from '../../../core/tax/deadlines.ts'
import { isPeriod } from '../../../core/vat/periods.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../module.ts'
import { addPayments } from '../bank/service.ts'
import { clientSetting, saveClientSetting } from '../clients/index.ts'
import { requireStaff } from '../portal/service.ts'
import { officeAddress } from '../practice/letters.ts'
import { placeOf } from '../practice/plan.ts'
import { finishDeadline, setDeadline } from '../practice/service.ts'
import { refreshTotals } from './returns.ts'
import { bookPayment } from './booking.ts'
import { elsewhere, type Payment } from './fromReturns.ts'
import { unbook } from './posting.ts'
import { accountFor } from './proposals.ts'
import { type dueKinds, dueTitle, taxNames, type TaxName } from './states.ts'
import { findReturn } from './store.ts'

export interface DueRow {
  id: number
  clientId: number
  tax: TaxName
  year: number
  kind: keyof typeof dueKinds
  quarter: number | null
  due: string
  main: number
  soli: number
  church: number
  /** For one month or quarter of the year, as in dueTitle. */
  period: string | null
  assessmentId: number | null
  /** The VAT return or the wage tax return it comes from. */
  vatReturnId: number | null
  filingId: number | null
  suspended: number
  note: string | null
  orderedAt: string | null
}
export interface DueView extends Omit<DueRow, 'suspended' | 'clientId'> {
  title: string
  amount: number
  paid: number
  /** Positive: still to pay. Negative: refund to come. */
  open: number
  suspended: boolean
  /** § 240 AO, as of today; 0 when the one the office asked for is on the account. */
  charge: number
  /** The tax office collects the money. */
  debit: boolean
  payments: Payment[]
}
export interface Payee {
  name: string
  iban: string
  bic: string
}
interface Payees {
  office: Payee
  city: Payee
}

export const payees = (c: Client): Payees => clientSetting<Payees>(c, 'taxes.payees', { office: { name: officeAddress(c).name, iban: '', bic: '' }, city: { name: c.city ? `Stadt oder Gemeinde ${c.city}` : 'Gemeinde', iban: '', bic: '' } })
const deadlineRef = (d: Pick<DueRow, 'id' | 'clientId' | 'tax' | 'kind' | 'year' | 'quarter'>) => (d.kind === 'prepayment' ? `payment:${d.clientId}:${d.tax}:${d.year}-Q${d.quarter}` : `taxdue:${d.clientId}:${d.id}`)

const chargeKey = (d: Pick<DueRow, 'tax' | 'year' | 'period' | 'quarter'>) => `${d.tax}:${d.year}:${d.period ?? (d.quarter ? `${d.year}-Q${d.quarter}` : '')}`

export function dues(db: Db, clientId: number): DueView[] {
  const place = placeOf(db, clientId)
  const now = today()
  const typed = Map.groupBy(db.all<Payment & { dueId: number }>('SELECT id, dueId, date, amount, note FROM taxPayments WHERE clientId = ? ORDER BY date, id', [clientId]), (p) => p.dueId)
  const rows = db.all<DueRow & { vatKind: string | null; reportedOn: string | null }>(
    `SELECT d.*, v.kind AS vatKind, COALESCE(v.filedAt, substr(f.sentAt, 1, 10)) AS reportedOn FROM taxDues d LEFT JOIN vatReturns v ON v.id = d.vatReturnId LEFT JOIN filings f ON f.id = d.filingId
     WHERE d.clientId = ? ORDER BY d.due DESC, d.id DESC`, [clientId])
  const known = elsewhere(db, getClient(db, clientId), rows, typed)
  const charged = new Set(rows.filter((r) => r.kind === 'fee').map(chargeKey))
  return rows.map(({ clientId: _, suspended, vatKind: _k, reportedOn, ...d }) => {
    const other = known.get(d.id)
    const own = other?.payments ?? (typed.get(d.id) ?? []).map(({ dueId: _d, ...p }) => p)
    const amount = d.main + d.soli + d.church
    const paid = sum(own.map((p) => p.amount))
    const debit = Boolean(other?.debit)
    const orderedAt = d.orderedAt ?? other?.orderedAt ?? null
    // A mandate counts as paid on the due date (§ 224 Abs. 2 Nr. 3 AO); a transfer under way is judged when it is in the books.
    const free = suspended || debit || (orderedAt && !own.length) || d.kind === 'fee' || d.kind === 'interest' || charged.has(chargeKey(d))
    // § 240 Abs. 1 Satz 3 AO: not before the return is there.
    const charge = free ? 0 : lateCharges(amount, own, reportedOn && reportedOn > d.due ? reportedOn : d.due, now, place)
    return { ...d, orderedAt, title: dueTitle(d), amount, paid, open: amount - paid, suspended: Boolean(suspended), charge, debit, payments: own }
  })
}
export function getDue(db: Db, clientId: number, id: number): DueRow {
  const row = db.one<DueRow>('SELECT * FROM taxDues WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Zahlung gibt es nicht.', undefined, 404)
  return row
}

function editable(row: DueRow): void {
  if (row.assessmentId) throw new AppError('Dieser Betrag kommt aus einem Bescheid. Bitte dort ändern.')
  if (row.vatReturnId || row.filingId) throw new AppError('Dieser Betrag kommt aus einer Anmeldung. Bitte berichtigen Sie die Anmeldung.')
}
/** An amount typed in; what is to be paid comes into the calendar. */
export function saveAmount(db: Db, clientId: number, values: Pick<DueRow, 'tax' | 'year' | 'period' | 'kind' | 'due' | 'main' | 'note'>, known?: number): number {
  const id = known ?? db.insert('taxDues', { ...values, clientId, createdAt: new Date().toISOString() })
  if (known) db.update('taxDues', known, values)
  if (values.main > 0) setDeadline(db, { clientId, kind: 'payment', title: dueTitle({ ...values, quarter: null }), due: values.due, ref: `taxdue:${clientId}:${id}` })
  return id
}

export interface Quarter {
  quarter: number
  due: string
  main: number
  soli: number
  church: number
}
/** Sets the prepayments of a year; quarters with payments keep them. */
export function setPrepayments(db: Db, owner: Client, tax: 'est' | 'kst' | 'gewst', year: number, quarters: Quarter[]): void {
  const now = new Date().toISOString()
  for (const q of quarters) {
    const row = db.one<DueRow>("SELECT * FROM taxDues WHERE clientId = ? AND tax = ? AND year = ? AND quarter = ? AND kind = 'prepayment'", [owner.id, tax, year, q.quarter])
    const empty = !q.main && !q.soli && !q.church
    if (row && empty && !db.value('SELECT id FROM taxPayments WHERE dueId = ? LIMIT 1', [row.id])) db.remove('taxDues', row.id)
    else if (row) db.update('taxDues', row.id, { due: q.due, main: q.main, soli: q.soli, church: q.church })
    else if (!empty) db.insert('taxDues', { clientId: owner.id, tax, year, kind: 'prepayment', quarter: q.quarter, due: q.due, main: q.main, soli: q.soli, church: q.church, createdAt: now })
    if (!empty && q.due >= today()) setDeadline(db, { clientId: owner.id, kind: 'payment', title: `${taxNames[tax]}-Vorauszahlung ${q.quarter}. Quartal ${year}`, due: q.due, ref: `payment:${owner.id}:${tax}:${year}-Q${q.quarter}` })
  }
  const open = findReturn(db, owner.id, year, tax)
  if (open) refreshTotals(db, owner, open.id)
}

export function addPayment(db: Db, owner: Client, id: number, payment: { date: string; amount: number; note?: string | null }, userId: number | null): number {
  const row = getDue(db, owner.id, id)
  const paymentId = db.insert('taxPayments', { clientId: owner.id, dueId: id, ...payment, createdAt: new Date().toISOString(), createdBy: userId })
  const paid = db.value<number>('SELECT SUM(amount) FROM taxPayments WHERE dueId = ?', [id]) ?? 0
  if (paid === row.main + row.soli + row.church) finishDeadline(db, deadlineRef(row), userId)
  return paymentId
}

const zTax = z.enum(['est', 'kst', 'gewst'])
/** "2026-03", "2026-Q1", "2026-S" (special prepayment of the VAT) or "2026". */
export const zPeriod = z.string().refine((p) => isPeriod(p) || /^\d{4}-S$/.test(p), 'Diesen Zeitraum gibt es nicht.')
const zPayee = z.object({ name: z.string().trim().min(2).max(70), iban: z.string().trim().max(42), bic: z.string().trim().max(11) })

export const accountApi = {
  account: client('steuern:read', {}, (c) => {
    const list = dues(c.db, c.clientId)
    const now = today()
    const open = list.filter((d) => d.open !== 0)
    return {
      dues: list, payees: payees(c.client),
      charges: sum(list.map((d) => d.charge)),
      toPay: sum(open.filter((d) => d.open > 0 && !d.suspended).map((d) => d.open)), overdue: sum(open.filter((d) => d.open > 0 && !d.suspended && !d.debit && !d.orderedAt && d.due < now).map((d) => d.open)),
      refund: -sum(open.filter((d) => d.open < 0).map((d) => d.open)), suspended: sum(open.filter((d) => d.suspended).map((d) => d.open)),
      next: open.filter((d) => d.open > 0 && !d.suspended && d.due >= now).sort((a, b) => a.due.localeCompare(b.due))[0] ?? null,
    }
  }),
  prepayments: client('steuern:read', { tax: zTax, year: z.number().int().min(2020).max(2100) }, (c, i) => {
    const set = c.db.all<DueRow>("SELECT * FROM taxDues WHERE clientId = ? AND tax = ? AND year = ? AND kind = 'prepayment'", [c.clientId, i.tax, i.year])
    return prepayments(i.tax, i.year, placeOf(c.db, c.clientId)).map((d, n): Quarter => {
      const row = set.find((s) => s.quarter === n + 1)
      return { quarter: n + 1, due: row?.due ?? d.due, main: row?.main ?? 0, soli: row?.soli ?? 0, church: row?.church ?? 0 }
    })
  }),
  savePrepayments: client('steuern:write', { tax: zTax, year: z.number().int().min(2020).max(2100), quarters: z.array(z.object({ quarter: z.number().int().min(1).max(4), due: zDate, main: zCents.nonnegative(), soli: zCents.nonnegative(), church: zCents.nonnegative() })).max(4) }, (c, i) => {
    requireStaff(c.user)
    setPrepayments(c.db, c.client, i.tax, i.year, i.quarters)
    c.audit('prepayments', 'taxAccount', c.clientId, i)
    return true
  }),
  saveDue: client('steuern:write', { id: zId.optional(), tax: z.enum(Object.keys(taxNames) as [TaxName, ...TaxName[]]), year: z.number().int().min(2015).max(2100), period: zPeriod.nullable().default(null), kind: z.enum(['assessment', 'interest', 'fee']), due: zDate, main: zCents, note: z.string().trim().max(300).nullable() }, (c, { id, ...i }) => {
    requireStaff(c.user)
    if (!i.main) throw new AppError('Der Betrag fehlt.', 'main')
    const values = { ...i, period: i.period?.length === 4 ? null : i.period, year: i.period ? Number(i.period.slice(0, 4)) : i.year }
    if (id) editable(getDue(c.db, c.clientId, id))
    id = saveAmount(c.db, c.clientId, values, id)
    c.audit('save', 'taxDue', id, values)
    return { id }
  }),
  removeDue: client('steuern:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    const row = getDue(c.db, c.clientId, i.id)
    editable(row)
    if (c.db.value('SELECT id FROM taxPayments WHERE dueId = ? LIMIT 1', [row.id])) throw new AppError('Dazu sind Zahlungen erfasst. Bitte diese zuerst entfernen.')
    c.audit('delete', 'taxDue', row.id, row)
    c.db.remove('taxDues', row.id)
    return true
  }),
  /** `book`: write the entry as well, or link the one that is there. */
  pay: client('steuern:write', { id: zId, date: zDate, amount: zCents, note: z.string().trim().max(200).nullable(), book: z.boolean().default(false) }, (c, i) => {
    if (!i.amount) throw new AppError('Der Betrag fehlt.', 'amount')
    if (i.date > today()) throw new AppError('Das Datum liegt in der Zukunft.', 'date')
    if (i.book && !c.can('rewe:write')) throw new AppError('Zum Buchen fehlt Ihnen das Recht.', undefined, 403)
    return c.db.tx(() => {
      const paymentId = addPayment(c.db, c.client, i.id, { date: i.date, amount: i.amount, note: i.note }, c.user.id)
      c.audit('pay', 'taxDue', i.id, i)
      return { booked: i.book ? bookPayment(c.db, c.client, paymentId, c.user.id) : null }
    })
  }),
  removePayment: client('steuern:write', { id: zId }, (c, i) => {
    const row = c.db.one('SELECT * FROM taxPayments WHERE id = ? AND clientId = ?', [i.id, c.clientId])
    if (!row) throw new AppError('Diese Zahlung gibt es nicht.', undefined, 404)
    c.audit('delete', 'taxPayment', i.id, row)
    unbook(c.db, c.clientId, { paymentId: i.id }, c.user.id)
    c.db.remove('taxPayments', i.id)
    return true
  }),
  savePayees: client('steuern:write', { office: zPayee, city: zPayee }, (c, i) => {
    for (const p of [i.office, i.city]) {
      const problem = p.iban ? ibanProblem(p.iban) : null
      if (problem) throw new AppError(`${p.name}: ${problem}`)
    }
    saveClientSetting(c.db, c.clientId, 'taxes.payees', { office: { ...i.office, iban: i.office.iban.replace(/\s/g, '') }, city: { ...i.city, iban: i.city.iban.replace(/\s/g, '') } })
    c.audit('payees', 'taxAccount', c.clientId, i)
    return true
  }),
  /** Puts tax payments on the client's payment list, one transfer for each. */
  orderPayments: client('bank:write', { ids: z.array(zId).min(1, 'Bitte Zahlungen auswählen').max(50), date: zDate.optional() }, (c, i) => {
    if (!c.can('steuern:read')) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
    const to = payees(c.client)
    const list = dues(c.db, c.clientId).filter((d) => i.ids.includes(d.id))
    const rows = list.map((d) => {
      if (d.open <= 0) throw new AppError(`${d.title}: Hier ist nichts zu zahlen.`)
      if (d.suspended) throw new AppError(`${d.title}: Die Vollziehung ist ausgesetzt.`)
      if (d.debit) throw new AppError(`${d.title}: Das Finanzamt bucht den Betrag ab.`)
      if (d.orderedAt && (d.vatReturnId || d.filingId)) throw new AppError(`${d.title}: Die Überweisung steht schon in der Zahlungsliste.`)
      const payee = d.tax === 'gewst' ? to.city : to.office
      if (!payee.iban) throw new AppError(`Die IBAN von ${payee.name} fehlt. Bitte unter „Empfänger“ eintragen.`)
      const date = i.date ?? (d.due < today() ? today() : d.due)
      return { kind: 'transfer' as const, purpose: 'tax' as const, name: payee.name, iban: payee.iban, bic: payee.bic || null, amount: d.open, text: `${c.client.taxNumber ? `StNr ${c.client.taxNumber} ` : ''}${d.title}`.slice(0, 140), date, ref: `tax:${d.id}:${d.open}`, account: accountFor(c.db, c.client, d, date) }
    })
    const ids = addPayments(c.db, c.clientId, rows, c.user.id)
    for (const d of list) c.db.update('taxDues', d.id, { orderedAt: today() })
    c.audit('order', 'taxAccount', c.clientId, { dues: i.ids, payments: ids })
    return { count: ids.length }
  }),
}
