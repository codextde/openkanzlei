import { z } from 'zod'
import { diffDays, formatMonth, today } from '../../../core/dates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { settleOrder } from '../../../core/public/dunning.ts'
import { byPrefix } from '../../../core/public/state.ts'
import { AppError, zDate, zId } from '../../module.ts'
import { isSales, type TownVat, taxed, taxInPayment } from '../../../core/public/vat.ts'
import { post, reverseEntry } from '../ledger/service.ts'
import { body, type Books } from './base.ts'
import { bySelf } from './follow.ts'
import { vatPlaces } from './vatAccounts.ts'

export interface Item {
  id: number
  direction: 'in' | 'out'
  kind: 'main' | 'cost' | 'interest' | 'surcharge'
  reference: string
  partnerId: number
  text: string
  /** Negative: money back to the payer, or a credit of a supplier. */
  amount: number
  date: string
  due: string
  /** Before a deferral. */
  originalDue: string
  /** Income, expense or balance sheet account the claim is for. */
  account: string
  /** Receivable or payable. */
  counter: string
  product: string
  measure: string
  levy: string | null
  objectId: number | null
  year: number | null
  noticeId: number | null
  orderId: number | null
  parentId: number | null
  entryId: number | null
  hold: 'deferral' | 'suspension' | null
  holdUntil: string | null
  reminded: number
  enforcedOn: string | null
  cancelled: number
  vat: TownVat | null
  /** VAT inside the amount: owed on a claim, deducted on an invoice. */
  tax: number
  /** All input tax of an invoice, and what of it was deducted at first. */
  whole: number
  deducted: number
}
export interface OpenItem extends Item {
  name: string
  paid: number
  open: number
}
type NewItem = Pick<Item, 'direction' | 'kind' | 'reference' | 'partnerId' | 'text' | 'amount' | 'date' | 'due' | 'account' | 'product'> & Partial<Item>

/** A claim of another authority we collect for: the money passes through and never becomes ours. */
export const isOthers = (i: Pick<Item, 'account' | 'counter'>): boolean => i.account === i.counter

export const receivableFor = (b: Books, account: string): string => byPrefix(b.profile.claims, account) ?? b.profile.accounts.receivablePrivate
export const payableFor = (b: Books, account: string): string => byPrefix(b.profile.debts, account) ?? b.profile.accounts.payable

type Accrued = Pick<Item, 'direction' | 'amount' | 'counter' | 'account' | 'date' | 'text' | 'product' | 'measure' | 'reference' | 'vat' | 'tax'> & { share?: number | null }
/** S receivable H income, or S expense H payable; a negative amount the other way round. VAT goes to its own account, and waits there until it is paid when the town may tax what it has received (§ 20 UStG). */
export function accrual(b: Books, i: Accrued): EntryInput[] {
  const debit = (i.direction === 'in') === i.amount > 0
  const entry = (contra: string, amount: number): EntryInput => ({ date: i.date, amount: Math.abs(amount), side: debit ? 'S' : 'H', account: i.counter, contra, cost1: i.product, cost2: i.measure || null, doc1: i.reference, text: i.text })
  if (!i.vat) return [entry(i.account, i.amount)]
  if (i.tax && isSales(i.vat) && b.client.vatMethod === 'ist') return [entry(i.account, i.amount - i.tax), entry(vatPlaces(b)!.pending, i.tax)]
  // The account of the item comes first, so that the ledger takes the tax out of it and not out of the claim.
  return taxed(i.vat, i.amount, i.share ?? 100).parts.map((p) => ({ ...entry(i.counter, p.amount), account: i.account, side: debit ? 'H' : 'S', taxKey: p.taxKey }))
}
/** Entries of an item: its claim or debt, with the tax beside it where that has an entry of its own. */
const entriesOf = (b: Books, origin: string): number[] => b.db.all<{ id: number }>('SELECT id FROM entries WHERE clientId = ? AND origin = ? ORDER BY id', [b.clientId, origin]).map((e) => e.id)

/** A claim or a debt in the books of the cash office. Runs bring one entry for many items; everything else books its own. */
export function createItem(b: Books, { share, ...input }: NewItem & { share?: number | null }): number {
  const counter = input.counter ?? (input.direction === 'in' ? receivableFor(b, input.account) : payableFor(b, input.account))
  const { tax, whole, deducted } = input.vat ? taxed(input.vat, input.amount, share ?? 100) : { tax: 0, whole: 0, deducted: 0 }
  const row = { originalDue: input.due, measure: '', vat: null, tax, whole, deducted, ...input, counter }
  const id = b.db.insert('publicItems', { ...row, clientId: b.clientId })
  if (!input.entryId) {
    const [entryId] = bySelf(() => post(b.db, b.clientId, accrual(b, { ...row, share }).map((e) => ({ ...e, origin: `public:item:${id}` })), { userId: b.userId, origin: 'invoices', batchName: `Sollstellungen ${formatMonth(row.date)}` }))
    b.db.update('publicItems', id, { entryId })
  }
  return id
}

const openSql = `SELECT i.*, p.name, COALESCE(s.paid, 0) AS paid, i.amount - COALESCE(s.paid, 0) AS open FROM publicItems i JOIN partners p ON p.id = i.partnerId
  LEFT JOIN (SELECT itemId, SUM(amount) AS paid FROM publicSettlements WHERE clientId = $clientId AND reversed = 0 AND date <= $day GROUP BY itemId) s ON s.itemId = i.id
  WHERE i.clientId = $clientId AND i.cancelled = 0`
interface ItemQuery {
  day?: string
  reference?: string
  partnerId?: number
  direction?: 'in' | 'out'
  ids?: number[]
  /** With what is settled. */
  all?: boolean
}
export function items(b: Books, q: ItemQuery = {}): OpenItem[] {
  const day = q.day ?? '9999-12-31'
  return b.db.all<OpenItem>(
    `${openSql} AND i.date <= $day AND ($reference IS NULL OR i.reference = $reference) AND ($partnerId IS NULL OR i.partnerId = $partnerId) AND ($direction IS NULL OR i.direction = $direction)
     AND ($ids IS NULL OR i.id IN (SELECT value FROM json_each($ids))) AND ($all = 1 OR i.amount <> COALESCE(s.paid, 0)) ORDER BY i.due, i.id`,
    { clientId: b.clientId, day, reference: q.reference, partnerId: q.partnerId, direction: q.direction, ids: q.ids && JSON.stringify(q.ids), all: q.all ?? false },
  )
}
export function requireItems(b: Books, ids: number[]): OpenItem[] {
  const found = items(b, { ids, all: true })
  if (found.length !== new Set(ids).size) throw new AppError('Einen der Posten gibt es nicht.')
  return found
}

export interface Settlement {
  date: string
  /** Same sign as the open amount. */
  amount: number
  kind: 'payment' | 'clearing' | 'writeoff' | 'waiver'
  /** Bank account of a payment. */
  account?: string
  paymentId?: number
  runId?: number
}
/** Takes an amount off an item and books it. */
export function settle(b: Books, item: OpenItem, s: Settlement): number {
  if (!s.amount || Math.sign(s.amount) !== Math.sign(item.open) || Math.abs(s.amount) > Math.abs(item.open)) throw new AppError('Der Betrag passt nicht zum offenen Posten.', 'amount')
  if (s.date < item.date) throw new AppError('Die Zahlung liegt vor der Buchung des Postens.', 'date')
  const id = b.db.insert('publicSettlements', { clientId: b.clientId, itemId: item.id, date: s.date, amount: s.amount, kind: s.kind, paymentId: s.paymentId, runId: s.runId })
  const { allowance } = b.profile.accounts
  const foreign = foreignAccount(b)
  const contra = s.kind === 'payment' ? s.account! : s.kind === 'clearing' ? foreign : allowance
  if (contra === item.counter) return id
  const debit = (item.direction === 'in') === s.amount > 0
  const lost = s.kind === 'writeoff' || s.kind === 'waiver'
  const waiting = b.client.vatMethod === 'ist' && item.direction === 'in' ? taxInPayment(item, item.paid, s.amount) : 0
  const entry: EntryInput = { date: s.date, amount: Math.abs(s.amount), side: debit ? 'S' : 'H', account: contra, contra: item.counter, cost1: item.product, cost2: item.measure || null, doc1: item.reference, text: item.text, origin: `public:${s.kind === 'clearing' ? 'clear' : 'pay'}:${id}` }
  // What nobody pays lowers the tax again (§ 17 Abs. 2 Nr. 1 UStG); tax that never fell due just goes.
  const entries = !lost || !item.vat ? [entry] : waiting ? [{ ...entry, amount: Math.abs(s.amount - waiting) }, { ...entry, amount: Math.abs(waiting), account: vatPlaces(b)!.pending }] : [{ ...entry, taxKey: taxed(item.vat, s.amount).parts[0]!.taxKey }]
  const [entryId] = bySelf(() => post(b.db, b.clientId, entries, { userId: b.userId, origin: s.kind === 'payment' ? 'payments' : 'manual' }))
  b.db.update('publicSettlements', id, { entryId })
  if (!lost) taxDue(b, item, waiting, s.date, id)
  return id
}
/** The tax on what was received falls due (§ 13 Abs. 1 Nr. 1 Buchst. b UStG). */
function taxDue(b: Books, item: Item, tax: number, date: string, settlementId: number): void {
  if (!tax || !item.vat) return
  const { pending, output } = vatPlaces(b)!
  const rate = item.vat === 'UST7' ? 7 : 19
  bySelf(() => post(b.db, b.clientId, [{ date, amount: Math.abs(tax), side: tax > 0 ? 'S' : 'H', account: pending, contra: output, taxKey: taxed(item.vat!, 0).parts[0]?.taxKey, vatBase: Math.round(Math.abs(tax) * 100 / rate), cost1: item.product, doc1: item.reference, text: item.text, origin: `public:vatdue:${settlementId}` }], { userId: b.userId }))
}
export const foreignAccount = (b: Books): string => b.profile.accounts.foreign

/** Sets a credit off against what is open. No money moves; only different receivable accounts need an entry. */
export function offset(b: Books, credit: OpenItem, debt: OpenItem, date: string): number {
  if (credit.open >= 0 || debt.open <= 0 || credit.direction !== debt.direction) throw new AppError('Verrechnen lässt sich ein Guthaben mit einer offenen Forderung.')
  if (isOthers(debt)) throw new AppError('Die Forderung einer anderen Behörde lässt sich nicht mit einem Guthaben bei Ihnen verrechnen.')
  const amount = Math.min(-credit.open, debt.open)
  const debit = debt.direction === 'in'
  const wait = (i: OpenItem, now: number) => (b.client.vatMethod === 'ist' && i.direction === 'in' ? taxInPayment(i, i.paid, now) : 0)
  const entryId = credit.counter === debt.counter ? null : bySelf(() => post(b.db, b.clientId, [{ date, amount, side: debit ? 'S' : 'H', account: credit.counter, contra: debt.counter, doc1: debt.reference, text: `Verrechnung ${debt.text}`, origin: 'public:clear:0' }], { userId: b.userId }))[0]!
  const first = b.db.insert('publicSettlements', { clientId: b.clientId, itemId: credit.id, date, amount: -amount, kind: 'offset', entryId })
  const second = b.db.insert('publicSettlements', { clientId: b.clientId, itemId: debt.id, date, amount, kind: 'offset', pairId: first, entryId })
  b.db.update('publicSettlements', first, { pairId: second })
  taxDue(b, credit, wait(credit, -amount), date, first)
  taxDue(b, debt, wait(debt, amount), date, second)
  return amount
}
/** Credits of a reference go to its own open claims first, the oldest before the others. */
export function offsetCredits(b: Books, reference: string, date: string): number {
  let total = 0
  for (const credit of items(b, { reference, direction: 'in' }).filter((i) => i.open < 0)) {
    let left = credit.open
    for (const debt of items(b, { reference, direction: 'in' }).filter((i) => i.open > 0 && i.due <= date && !i.hold)) {
      if (left >= 0) break
      const done = offset(b, { ...credit, open: left }, debt, date)
      left += done
      total += done
    }
  }
  return total
}

export function unsettle(b: Books, settlementId: number, date: string): void {
  const s = b.db.one<{ id: number; pairId: number | null; entryId: number | null; kind: string; reversed: number }>('SELECT * FROM publicSettlements WHERE id = ? AND clientId = ?', [settlementId, b.clientId])
  if (!s) throw new AppError('Diese Zahlung gibt es nicht.')
  if (s.reversed) throw new AppError('Diese Zahlung ist schon zurückgenommen.')
  const kind = s.kind === 'clearing' ? 'clear' : 'pay'
  const ids = new Set([...(s.entryId ? [s.entryId] : []), ...[s.id, s.pairId].flatMap((id) => (id ? [...entriesOf(b, `public:${kind}:${id}`), ...entriesOf(b, `public:vatdue:${id}`)] : []))])
  bySelf(() => ids.forEach((id) => reverseEntry(b.db, b.clientId, id, { date, userId: b.userId })))
  b.db.run('UPDATE publicSettlements SET reversed = 1 WHERE id IN (?, ?)', [s.id, s.pairId])
}

/** Takes a claim back as long as nothing was paid on it. */
export function cancelItem(b: Books, id: number, date: string): void {
  const [item] = requireItems(b, [id])
  if (item!.paid) throw new AppError('Auf diesen Posten ist schon gezahlt. Bitte nehmen Sie zuerst die Zahlung zurück.')
  if (item!.noticeId) throw new AppError('Dieser Posten steht in einem Bescheid und ändert sich nur mit einem Änderungsbescheid.')
  bySelf(() => new Set([...(item!.entryId ? [item!.entryId] : []), ...entriesOf(b, `public:item:${id}`)]).forEach((entryId) => reverseEntry(b.db, b.clientId, entryId, { date, userId: b.userId })))
  b.db.update('publicItems', id, { cancelled: true })
}

/** Splits money over the open claims of one reference by law, § 225 AO. */
export const spread = (list: OpenItem[], amount: number) => settleOrder(list.filter((i) => i.open > 0), amount)

export function openTotals(b: Books, day: string) {
  const list = items(b, { day }).filter((i) => !isOthers(i))
  const sum = (test: (i: OpenItem) => boolean) => list.filter(test).reduce((n, i) => n + i.open, 0)
  return { claims: sum((i) => i.direction === 'in' && i.open > 0), overdue: sum((i) => i.direction === 'in' && i.open > 0 && i.due < day && !i.hold), credits: sum((i) => i.direction === 'in' && i.open < 0), debts: sum((i) => i.direction === 'out') }
}

export const itemsApi = {
  items: body('bank:read', { direction: z.enum(['in', 'out']), scope: z.enum(['open', 'overdue', 'credit', 'all']).default('open'), day: zDate.optional(), reference: z.string().optional(), partnerId: zId.optional() }, (c, i) => {
    const day = i.day ?? today()
    return items(c, { direction: i.direction, reference: i.reference, partnerId: i.partnerId, all: i.scope === 'all' })
      .filter((x) => i.scope !== 'overdue' || (x.open > 0 && x.due < day))
      .filter((x) => i.scope !== 'credit' || x.open < 0)
      .slice(0, 2000)
      .map((x) => ({ ...x, late: x.open > 0 && x.due < day ? diffDays(x.due, day) : 0 }))
  }),
  /** Account of one Kassenzeichen: every claim with its payments. */
  account: body('bank:read', { reference: z.string() }, (c, i) => {
    const list = items(c, { reference: i.reference, all: true })
    if (!list.length) throw new AppError('Zu diesem Kassenzeichen gibt es keine Posten.')
    const settlements = c.db.all<{ id: number; itemId: number; date: string; amount: number; kind: string; reversed: number }>('SELECT s.id, s.itemId, s.date, s.amount, s.kind, s.reversed FROM publicSettlements s JOIN publicItems i ON i.id = s.itemId WHERE s.clientId = ? AND i.reference = ? ORDER BY s.date, s.id', [c.clientId, i.reference])
    const reminders = c.db.all<{ id: number; date: string; amount: number; fee: number; deadline: string; documentId: number | null }>('SELECT id, date, amount, fee, deadline, documentId FROM publicReminders WHERE clientId = ? AND reference = ? ORDER BY date', [c.clientId, i.reference])
    return { reference: i.reference, partnerId: list[0]!.partnerId, name: list[0]!.name, items: list, settlements, reminders, open: list.reduce((n, x) => n + x.open, 0) }
  }),
  offset: body('bank:write', { creditId: zId, debtId: zId, date: zDate }, (c, i) => {
    const [credit, debt] = [i.creditId, i.debtId].map((id) => requireItems(c, [id])[0]!)
    if (credit!.partnerId !== debt!.partnerId) throw new AppError('Verrechnet wird nur zwischen Posten derselben Person.')
    const amount = offset(c, credit!, debt!, i.date)
    c.audit('offset', 'publicItem', i.debtId, { ...i, amount })
    return { amount }
  }),
  setMandate: body('bank:write', { partnerId: zId, iban: z.string().trim().max(40).nullable(), mandateRef: z.string().trim().max(35).nullable(), mandateDate: zDate.nullable() }, (c, i) => {
    if (i.mandateRef && (!i.iban || !i.mandateDate)) throw new AppError('Ein Lastschriftmandat braucht IBAN und Datum der Unterschrift.', 'iban')
    if (!c.db.run('UPDATE partners SET iban = ?, mandateRef = ?, mandateDate = ? WHERE id = ? AND clientId = ?', [i.iban?.replace(/\s/g, '') || null, i.mandateRef || null, i.mandateDate, i.partnerId, c.clientId]).changes) throw new AppError('Diese Person gibt es hier nicht.')
    c.audit('update', 'mandate', i.partnerId, i)
    return true
  }),
}
