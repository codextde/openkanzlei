import { z } from 'zod'
import { ibanProblem } from '../../../core/bank/iban.ts'
import { today } from '../../../core/dates.ts'
import { formatEuro, sum } from '../../../core/money.ts'
import { lateCharges, prepayments } from '../../../core/tax/deadlines.ts'
import { isPeriod } from '../../../core/vat/periods.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../module.ts'
import { berlinDay } from '../../rows.ts'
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
import { findTown, isTown, townOf } from './towns.ts'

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
  /** Trade tax: the town that asks for it. Empty for the other taxes, and where nobody has said which town it is. */
  town: string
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
export interface Payees {
  office: Payee
  /** For trade tax without a town. */
  city: Payee
  /** Towns by their name on the tax account. */
  towns: Record<string, Payee>
}

const named = (town: string | null): Payee => ({ name: town ? `Stadt oder Gemeinde ${town}` : 'Gemeinde', iban: '', bic: '' })
export function payees(c: Client, list: Pick<DueRow, 'town'>[] = []): Payees {
  const { towns = {}, cityTown = c.city, ...known } = clientSetting<Omit<Payees, 'towns'> & Partial<Payees> & { /** The town `city` was saved for. */ cityTown?: string | null }>(c, 'taxes.payees', { office: { name: officeAddress(c).name, iban: '', bic: '' }, city: named(c.city) })
  return { ...known, towns: { ...Object.fromEntries(list.filter((d) => d.town).map((d) => [d.town, cityTown && isTown(cityTown, d.town) ? known.city : named(d.town)])), ...towns } }
}
const prepaymentRef = (d: Pick<DueRow, 'clientId' | 'tax' | 'year' | 'quarter' | 'town'>) => `payment:${d.clientId}:${d.tax}:${d.year}-Q${d.quarter}${d.town && `:${d.town}`}`
const deadlineRef = (d: Pick<DueRow, 'id' | 'clientId' | 'tax' | 'kind' | 'year' | 'quarter' | 'town'>) => (d.kind === 'prepayment' ? prepaymentRef(d) : `taxdue:${d.clientId}:${d.id}`)
/** How the calendar calls what is to be paid. */
const deadlineTitle = (d: Pick<DueRow, 'tax' | 'kind' | 'year' | 'quarter' | 'period' | 'town'>) => (d.kind === 'prepayment' ? `${taxNames[d.tax]}-Vorauszahlung${d.town && ` ${d.town}`} ${d.quarter}. Quartal ${d.year}` : dueTitle({ ...d, quarter: null }))

/** Rows nobody had named turn out to be those of a town. Their deadlines and the assessment they come from go along. */
export function giveTown(db: Db, clientId: number, ids: number[], town: string): void {
  for (const id of ids) {
    const row = getDue(db, clientId, id)
    const now = { ...row, town }
    db.update('taxDues', id, { town })
    db.run("UPDATE taxAssessments SET town = ? WHERE id = ? AND town = ''", [town, row.assessmentId])
    db.run('UPDATE OR IGNORE deadlines SET ref = ?, title = ? WHERE ref = ?', [deadlineRef(now), deadlineTitle(now), deadlineRef(row)])
  }
}
/** Rows without a town, and a town that asks for another amount: only somebody who knows the papers can tell whether they are the same. */
export const whose = (town: string, what: string, amount: number): string => `Im Steuerkonto stehen ${formatEuro(amount)} ohne Gemeinde (${what}). Bitte geben Sie an, ob sie zu ${town} gehören.`
export const whichTown = (what: string, towns: string[]): string => `${what}: Im Steuerkonto steht schon ein Betrag für ${[...new Set(towns)].join(' und ')}. Bitte tragen Sie die Gemeinde ein.`

const chargeKey = (d: Pick<DueRow, 'tax' | 'year' | 'period' | 'quarter' | 'town'>) => `${d.tax}:${d.year}:${d.period ?? (d.quarter ? `${d.year}-Q${d.quarter}` : '')}:${d.town}`

export function dues(db: Db, clientId: number): DueView[] {
  const place = placeOf(db, clientId)
  const now = today()
  const typed = Map.groupBy(db.all<Payment & { dueId: number }>('SELECT id, dueId, date, amount, note FROM taxPayments WHERE clientId = ? ORDER BY date, id', [clientId]), (p) => p.dueId)
  const rows = db.all<DueRow & { vatKind: string | null; reportedOn: string | null }>(
    `SELECT d.*, v.kind AS vatKind, COALESCE(v.filedAt, ${berlinDay('f.sentAt')}) AS reportedOn FROM taxDues d LEFT JOIN vatReturns v ON v.id = d.vatReturnId LEFT JOIN filings f ON f.id = d.filingId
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
export function saveAmount(db: Db, clientId: number, values: Pick<DueRow, 'tax' | 'year' | 'period' | 'kind' | 'due' | 'main' | 'note' | 'town'>, known?: number): number {
  const id = known ?? db.insert('taxDues', { ...values, clientId, createdAt: new Date().toISOString() })
  if (known) db.update('taxDues', known, values)
  if (values.main > 0) setDeadline(db, { clientId, kind: 'payment', title: deadlineTitle({ ...values, quarter: null }), due: values.due, ref: `taxdue:${clientId}:${id}` })
  return id
}

export interface Quarter {
  quarter: number
  due: string
  main: number
  soli: number
  church: number
}
/** Sets the prepayments of a year; quarters with payments keep them. `town`: see DueRow. */
export function setPrepayments(db: Db, owner: Client, tax: 'est' | 'kst' | 'gewst', year: number, quarters: Quarter[], town = ''): void {
  const now = new Date().toISOString()
  for (const q of quarters) {
    const row = db.one<DueRow>("SELECT * FROM taxDues WHERE clientId = ? AND tax = ? AND year = ? AND quarter = ? AND town = ? AND kind = 'prepayment'", [owner.id, tax, year, q.quarter, town])
    const empty = !q.main && !q.soli && !q.church
    if (row && empty && !db.value('SELECT id FROM taxPayments WHERE dueId = ? LIMIT 1', [row.id])) db.remove('taxDues', row.id)
    else if (row) db.update('taxDues', row.id, { due: q.due, main: q.main, soli: q.soli, church: q.church })
    else if (!empty) db.insert('taxDues', { clientId: owner.id, tax, year, kind: 'prepayment', quarter: q.quarter, town, due: q.due, main: q.main, soli: q.soli, church: q.church, createdAt: now })
    if (!empty && q.due >= today()) setDeadline(db, { clientId: owner.id, kind: 'payment', title: deadlineTitle({ tax, kind: 'prepayment', year, quarter: q.quarter, period: null, town }), due: q.due, ref: prepaymentRef({ clientId: owner.id, tax, year, quarter: q.quarter, town }) })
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
/** Trade tax: the town that asks for it. `townSure`: it was chosen from those the name can mean. */
export const zTown = { town: z.string().trim().max(80).default(''), townSure: z.boolean().optional() }
/** Whether rows without a town are those of this one. */
export const zUnnamed = z.enum(['same', 'other']).optional()
const placed = (c: { db: Db; client: Client }, i: { tax: TaxName; town: string; townSure?: boolean }): string => (i.tax === 'gewst' ? townOf(c.db, c.client.id, i.town, i.townSure) : '')
const prepaymentRows = (db: Db, clientId: number, tax: TaxName, year: number) => db.all<DueRow>("SELECT * FROM taxDues WHERE clientId = ? AND tax = ? AND year = ? AND kind = 'prepayment' ORDER BY quarter", [clientId, tax, year])
/** Rows without a town in quarters the town has no row for. */
const unnamedBeside = (rows: DueRow[], own: DueRow[]) => rows.filter((r) => !r.town && !own.some((o) => o.quarter === r.quarter))
const totalOf = (rows: Pick<DueRow, 'main' | 'soli' | 'church'>[]) => sum(rows.map((r) => r.main + r.soli + r.church))
const zPayee = z.object({ name: z.string().trim().min(2).max(70), iban: z.string().trim().max(42), bic: z.string().trim().max(11) })

export const accountApi = {
  account: client('steuern:read', {}, (c) => {
    const list = dues(c.db, c.clientId)
    const now = today()
    const open = list.filter((d) => d.open !== 0)
    return {
      dues: list, payees: payees(c.client, list),
      charges: sum(list.map((d) => d.charge)),
      toPay: sum(open.filter((d) => d.open > 0 && !d.suspended).map((d) => d.open)), overdue: sum(open.filter((d) => d.open > 0 && !d.suspended && !d.debit && !d.orderedAt && d.due < now).map((d) => d.open)),
      refund: -sum(open.filter((d) => d.open < 0).map((d) => d.open)), suspended: sum(open.filter((d) => d.suspended).map((d) => d.open)),
      next: open.filter((d) => d.open > 0 && !d.suspended && d.due >= now).sort((a, b) => a.due.localeCompare(b.due))[0] ?? null,
    }
  }),
  /** Which town a name means, see findTown(). */
  town: client('steuern:read', { name: zTown.town }, (c, i) => findTown(c.db, c.clientId, i.name)),
  /** Without `town` for the one the year has, or the client's own. `unnamed`: what stands there without a town and may be meant. */
  prepayments: client('steuern:read', { tax: zTax, year: z.number().int().min(2020).max(2100), town: z.string().trim().max(80).optional(), unnamed: zUnnamed }, (c, i) => {
    const rows = prepaymentRows(c.db, c.clientId, i.tax, i.year)
    const { city } = c.client
    const towns = rows.flatMap((r) => r.town || [])
    const town = i.tax !== 'gewst' ? '' : i.town !== undefined ? findTown(c.db, c.clientId, i.town).town : (towns.find((t) => city && isTown(t, city)) ?? towns[0] ?? (rows.length ? '' : (city ?? '')))
    const own = rows.filter((r) => r.town === town)
    const unnamed = town ? unnamedBeside(rows, own) : []
    const set = i.unnamed === 'same' ? [...own, ...unnamed] : own
    const quarters = prepayments(i.tax, i.year, placeOf(c.db, c.clientId)).map((d, n): Quarter => {
      const row = set.find((s) => s.quarter === n + 1)
      return { quarter: n + 1, due: row?.due ?? d.due, main: row?.main ?? 0, soli: row?.soli ?? 0, church: row?.church ?? 0 }
    })
    return { town, quarters, unnamed: unnamed.length ? totalOf(unnamed) : null }
  }),
  savePrepayments: client('steuern:write', { tax: zTax, year: z.number().int().min(2020).max(2100), ...zTown, unnamed: zUnnamed, quarters: z.array(z.object({ quarter: z.number().int().min(1).max(4), due: zDate, main: zCents.nonnegative(), soli: zCents.nonnegative(), church: zCents.nonnegative() })).max(4) }, (c, i) => {
    requireStaff(c.user)
    const town = placed(c, i)
    const rows = prepaymentRows(c.db, c.clientId, i.tax, i.year)
    const own = rows.filter((r) => r.town === town)
    /** Quarters that would get a second row. */
    const asked = i.quarters.filter((q) => totalOf([q]) && !own.some((r) => r.quarter === q.quarter))
    const what = `Vorauszahlungen ${i.year}`
    const others = rows.filter((r) => asked.some((q) => q.quarter === r.quarter))
    if (!town && others.length) throw new AppError(whichTown(what, others.map((r) => r.town)), 'town')
    const unnamed = town ? unnamedBeside(i.unnamed ? rows : others, own) : []
    if (!i.unnamed && unnamed.some((r) => totalOf([r]) !== totalOf(asked.filter((q) => q.quarter === r.quarter)))) throw new AppError(whose(town, what, totalOf(unnamed)), 'unnamed')
    if (i.unnamed !== 'other') giveTown(c.db, c.clientId, unnamed.map((r) => r.id), town)
    setPrepayments(c.db, c.client, i.tax, i.year, i.quarters, town)
    c.audit('prepayments', 'taxAccount', c.clientId, i)
    return true
  }),
  saveDue: client('steuern:write', { id: zId.optional(), tax: z.enum(Object.keys(taxNames) as [TaxName, ...TaxName[]]), year: z.number().int().min(2015).max(2100), period: zPeriod.nullable().default(null), kind: z.enum(['assessment', 'interest', 'fee']), ...zTown, due: zDate, main: zCents, note: z.string().trim().max(300).nullable() }, (c, { id, townSure, ...i }) => {
    requireStaff(c.user)
    if (!i.main) throw new AppError('Der Betrag fehlt.', 'main')
    const values = { ...i, town: placed(c, { ...i, townSure }), period: i.period?.length === 4 ? null : i.period, year: i.period ? Number(i.period.slice(0, 4)) : i.year }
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
  savePayees: client('steuern:write', { office: zPayee, city: zPayee, towns: z.record(z.string().max(80), zPayee).default({}) }, (c, i) => {
    for (const p of [i.office, i.city, ...Object.values(i.towns)]) {
      const problem = p.iban ? ibanProblem(p.iban) : null
      if (problem) throw new AppError(`${p.name}: ${problem}`)
    }
    const plain = (p: Payee): Payee => ({ ...p, iban: p.iban.replace(/\s/g, '') })
    const city = plain(i.city)
    const before = clientSetting<{ city?: Payee; cityTown?: string | null }>(c.client, 'taxes.payees', {})
    // The same account stays the one of the same town, wherever the client is now.
    const cityTown = before.cityTown !== undefined && before.city?.iban === city.iban ? before.cityTown : c.client.city
    saveClientSetting(c.db, c.clientId, 'taxes.payees', { office: plain(i.office), city, cityTown, towns: Object.fromEntries(Object.entries(i.towns).map(([town, p]) => [town, plain(p)])) })
    c.audit('payees', 'taxAccount', c.clientId, i)
    return true
  }),
  /** Puts tax payments on the client's payment list, one transfer for each. */
  orderPayments: client('bank:write', { ids: z.array(zId).min(1, 'Bitte Zahlungen auswählen').max(50), date: zDate.optional() }, (c, i) => {
    if (!c.can('steuern:read')) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
    const list = dues(c.db, c.clientId).filter((d) => i.ids.includes(d.id))
    const to = payees(c.client, list)
    const rows = list.map((d) => {
      if (d.open <= 0) throw new AppError(`${d.title}: Hier ist nichts zu zahlen.`)
      if (d.suspended) throw new AppError(`${d.title}: Die Vollziehung ist ausgesetzt.`)
      if (d.debit) throw new AppError(`${d.title}: Das Finanzamt bucht den Betrag ab.`)
      if (d.orderedAt && (d.vatReturnId || d.filingId)) throw new AppError(`${d.title}: Die Überweisung steht schon in der Zahlungsliste.`)
      const payee = d.tax !== 'gewst' ? to.office : d.town ? to.towns[d.town]! : to.city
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
