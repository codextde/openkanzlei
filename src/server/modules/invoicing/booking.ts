import { allocate, round, sum } from '../../../core/money.ts'
import { foreignRate, isBill, itemsOf, revenueOf, type SalesKind, taxOf } from '../../../core/einvoice/sales.ts'
import { taxGroup } from '../../../core/einvoice/compute.ts'
import { advanceClearing } from '../../../core/ledger/expand.ts'
import { keyForCode } from '../../../core/ledger/taxkeys.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { isOssCode } from '../../../core/vat/codes.ts'
import { ossSplit } from '../../../core/vat/oss.ts'
import { periodAt } from '../../../core/vat/periods.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { deleteEntry, post, reverseEntry } from '../ledger/service.ts'
import { type ItemRow, match, matchesOf, onSettled, unmatch } from '../opos/engine.ts'
import { openItems } from '../opos/service.ts'
import { ossTaxEntry } from '../vat/oss.ts'
import { type Advance, getDoc, getPartner, type SalesDoc, type SalesDocRow, totalsOf, toEuro } from './docs.ts'

const advanceAccounts = { skr03: { UST19: '1718', UST7: '1711', UST0PV: '1714', other: '1710' }, skr04: { UST19: '3272', UST7: '3260', UST0PV: '3264', other: '3250' } } as const

/** Who keeps balance-sheet accounts books down payments as a liability; on a cash basis they are income when paid. */
const keepsAdvances = (client: Client) => client.profitMethod === 'bilanz'
/** A down payment invoice waits beside the revenue until it is paid. Only on a cash basis with tax on receipt the open item alone does that. */
const waits = (client: Client) => keepsAdvances(client) || client.vatMethod === 'soll'

interface Target {
  account: string
  taxKey: string | null
}
/** The account of the article when its automatic tax fits the case, otherwise the standard one. */
function target(chart: Chart, client: Client, doc: Pick<SalesDoc, 'taxCase'>, rate: number, own: string | null): Target {
  const standard = revenueOf(doc.taxCase, rate, client.chart)
  if (standard.code === null) return { account: chart.std(standard.account), taxKey: null }
  const account = own ? chart.get(own) : undefined
  if (account?.kind === 'revenue' && account.auto === standard.code) return { account: account.nr, taxKey: null }
  if (account?.kind === 'revenue' && isOssCode(account.auto) && isOssCode(standard.code)) return { account: account.nr, taxKey: keyForCode(standard.code) }
  if (account?.kind === 'revenue' && !account.auto && client.vatMethod !== 'none') return { account: account.nr, taxKey: keyForCode(standard.code) }
  // The import scheme shares the account of the EU scheme.
  return { account: chart.std(standard.account), taxKey: standard.code === 'IOSS' ? keyForCode('IOSS') : null }
}

const signed = (amount: number, positive: 'S' | 'H'): Pick<EntryInput, 'amount' | 'side'> => ({ amount: Math.abs(amount), side: amount >= 0 === (positive === 'S') ? 'S' : 'H' })

/** One line per revenue account, rate and cost centre. Taxes come out as on the invoice, because the gross amount per rate is booked. */
function revenueLines(db: Db, client: Client, doc: SalesDoc): { target: Target; gross: number; rate: number; cost: string | null }[] {
  const chart = getChart(db, client)
  const totals = totalsOf(doc)
  const items = itemsOf(doc)
  const lines: ReturnType<typeof revenueLines> = []
  for (const group of totals.taxes) {
    const members = items.map((l, i) => ({ l, net: totals.lines[i]!.net })).filter(({ l }) => taxGroup(taxOf(doc.taxCase, l.rate)) === `${group.kind}${group.rate}`)
    const buckets = new Map<string, { target: Target; cost: string | null; net: number }>()
    for (const { l, net } of members) {
      const article = l.articleId ? db.one<{ account: string | null; costCenter: string | null }>('SELECT account, costCenter FROM articles WHERE id = ?', [l.articleId]) : null
      const goal = target(chart, client, doc, l.rate, article?.account ?? null)
      const cost = l.costCenter || article?.costCenter || null
      const key = `${goal.account} ${cost}`
      const bucket = buckets.get(key) ?? { target: goal, cost, net: 0 }
      bucket.net += net
      buckets.set(key, bucket)
    }
    const list = [...buckets.values()]
    const gross = allocate(toEuro(group.basis + group.amount, doc.fxRate), list.map((b) => b.net))
    list.forEach((b, i) => lines.push({ target: b.target, gross: gross[i]!, rate: group.rate, cost: b.cost }))
  }
  return lines
}

/** Books a finished invoice: customer against revenue, for a final invoice the down payments back. */
export function bookInvoice(db: Db, client: Client, doc: SalesDoc, number: string, documentId: number | null, userId: number | null): number[] {
  const chart = getChart(db, client)
  const customer = getPartner(db, client.id, doc.partnerId!)
  const minus = doc.kind === 'credit' ? -1 : 1
  const foreign = doc.currency !== 'EUR'
  const subject = itemsOf(doc)[0]?.name ?? ''
  const sold = doc.kind === 'credit' && foreignRate(doc.taxCase) && doc.sourceId ? getDoc(db, client.id, doc.sourceId) : null
  const base = {
    date: doc.date, account: customer.account, doc1: number, documentId, origin: `invoice:${doc.id}`, dueDate: doc.kind === 'credit' ? null : doc.dueDate,
    // The One-Stop-Shop corrects the period in which the sale was reported: that of the delivery, under the import scheme that of the payment.
    serviceDate: sold ? ((doc.taxCase === 'ioss' ? null : (sold.deliveryDate ?? sold.periodEnd)) ?? sold.date) : (doc.deliveryDate ?? doc.periodEnd),
    text: `${doc.kind === 'credit' ? 'Korrektur ' : ''}${subject}`.slice(0, 60), vatId: doc.taxCase === 'eu' || doc.taxCase === 'euService' ? doc.buyer.vatId : null,
  }
  const abroad = (rate: number) => (foreignRate(doc.taxCase) ? { country: doc.buyer.country, vatRate: rate } : {})
  const lines: BookedLine[] = []
  const add = (entry: EntryInput, rate = 0, deducted = false) => void lines.push({ entry, rate, deducted })
  if (doc.kind === 'advance' && waits(client)) add({ ...base, ...signed(toEuro(doc.gross, doc.fxRate), 'S'), contra: chart.std(advanceClearing[client.chart]) })
  else {
    for (const l of revenueLines(db, client, doc)) {
      if (l.gross === 0) continue
      // A trip is not over yet: its price waits until then, only the tax on down payments moves.
      if (doc.taxCase === 'travel' && waits(client)) l.target = { account: chart.std(advanceClearing[client.chart]), taxKey: null }
      add({
        ...base, ...signed(l.gross * minus, 'S'), contra: l.target.account, taxKey: l.target.taxKey, cost1: l.cost, ...abroad(l.rate),
        ...(foreign ? { currency: doc.currency, fxRate: doc.fxRate, fxAmount: round(l.gross * doc.fxRate!) } : {}),
      }, l.rate)
    }
  }
  for (const advance of doc.kind === 'final' ? doc.advances : []) {
    if (waits(client)) settleTransfer(db, client, advance, doc.date, userId)
    const taxKey = reportedKey(db, client, doc, advance.docId)
    for (const t of advance.taxes) {
      add({ ...base, dueDate: null, text: `Abschlag ${advance.number}`, amount: toEuro(t.basis + t.amount, doc.fxRate), side: 'H', contra: receivedAccount(chart, client, doc, t.rate), ...(foreignRate(doc.taxCase) ? { ...abroad(t.rate), serviceDate: null } : {}), ...(taxKey ? { taxKey } : {}) }, t.rate, true)
    }
  }
  const booked = lines.filter((l) => l.entry.amount > 0)
  const ids = post(db, client.id, booked.map((l) => l.entry), { userId, origin: 'invoices' })
  if (client.vatMethod === 'ist' && new Set(booked.map((l) => l.rate)).size > 1) settleByRate(db, client, booked.map((l, i) => ({ ...l, id: ids[i]! })), userId)
  return [...ids, ...bookForeignTax(db, client, doc, booked.map((l) => l.entry), userId)]
}

/** One-Stop-Shop: the tax of the customer's country leaves the revenue at once, as its report would do it later. */
function bookForeignTax(db: Db, client: Client, doc: SalesDoc, entries: EntryInput[], userId: number | null): number[] {
  if (!foreignRate(doc.taxCase)) return []
  const chart = getChart(db, client)
  const scheme = doc.taxCase === 'ioss' ? 'import' : 'eu'
  const taxes = entries.filter((e) => chart.get(e.contra)?.kind === 'revenue').flatMap((e) => {
    const tax = ossSplit(e.amount, e.vatRate ?? 0).tax * (e.side === 'S' ? 1 : -1)
    const sold = e.serviceDate && (e.side === 'S' ? scheme === 'eu' : e.serviceDate < e.date) ? e.serviceDate : e.date
    return tax ? [ossTaxEntry(chart, scheme, { period: periodAt(sold, scheme === 'import' ? 'month' : 'quarter'), early: client.vatMethod === 'ist', date: e.date, account: e.contra, tax, doc1: e.doc1 ?? undefined, documentId: e.documentId })] : []
  })
  return taxes.length ? post(db, client.id, taxes, { userId, origin: 'invoices' }) : []
}

interface BookedLine {
  entry: EntryInput
  rate: number
  /** Takes a down payment off. */
  deducted: boolean
}
/** Ist-Versteuerung: a deducted down payment settles sales of its own rate first. In the order of the lines, tax of another rate would become due without any money. */
function settleByRate(db: Db, client: Client, lines: (BookedLine & { id: number })[], userId: number | null): void {
  const itemOf = (l: { id: number; entry: EntryInput }) => db.one<ItemRow>('SELECT * FROM opItems WHERE entryId = ? AND account = ?', [l.id, l.entry.account])!
  const deductions = lines.filter((l) => l.deducted)
  for (const d of deductions) for (const m of matchesOf(db, itemOf(d).id)) unmatch(db, client, m, userId)
  for (const d of deductions) {
    for (const sale of lines.filter((l) => !l.deducted).sort((a, b) => Number(b.rate === d.rate) - Number(a.rate === d.rate))) {
      const [credit, debit] = [itemOf(d), itemOf(sale)]
      const amount = Math.min(-credit.rest, debit.rest)
      if (amount > 0) match(db, client, credit.id, debit.id, amount, { userId })
    }
  }
}

/** Where received down payments stand: a liability, on a cash basis income. */
function receivedAccount(chart: Chart, client: Client, doc: Pick<SalesDoc, 'taxCase'>, rate: number): string {
  const { code, account } = revenueOf(doc.taxCase, rate, client.chart)
  if (!keepsAdvances(client)) return chart.std(account)
  const table = advanceAccounts[client.chart]
  return chart.std(code === 'UST19' || code === 'UST7' || code === 'UST0PV' ? table[code] : table.other)
}

/**
 * Where the customer owes the tax (§ 13b UStG), it arises with the down payment too (Abs. 4 Satz 2): the seller reports it in that month (Kz 60).
 * The final invoice takes off only what was reported; before, everything stood in its own month.
 */
function reportedKey(db: Db, client: Client, doc: Pick<SalesDoc, 'taxCase'>, advanceId: number): string | null {
  if (doc.taxCase !== 'reverse' || !keepsAdvances(client)) return null
  return db.value("SELECT p.id FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND e.origin LIKE ? AND p.vatCode = 'RC13BAUS' LIMIT 1", [client.id, `advance:${advanceId}:%`]) ? reverseKey : null
}
const reverseKey = keyForCode('RC13BAUS')

/** Tax on a down payment arises when it is paid (§ 13 Abs. 1 Nr. 1a Satz 4 UStG): then it moves to "received, taxed". */
function transfer(db: Db, client: Client, doc: SalesDoc, amount: number, date: string, reference: string, userId: number | null): void {
  const chart = getChart(db, client)
  const totals = totalsOf(doc)
  const shares = allocate(Math.abs(amount), totals.taxes.map((t) => t.basis + t.amount))
  const taxKey = amount < 0 ? reportedKey(db, client, doc, doc.id) : doc.taxCase === 'reverse' && keepsAdvances(client) ? reverseKey : null
  const clearing = chart.std(advanceClearing[client.chart])
  const entries = totals.taxes.map((t, i): EntryInput => ({
    date, amount: shares[i]!, doc1: doc.number,
    // A key works on the first account, so the one that carries the base goes there.
    ...(taxKey ? { side: amount > 0 ? 'H' : 'S', account: receivedAccount(chart, client, doc, t.rate), contra: clearing, taxKey } : { side: amount > 0 ? 'S' : 'H', account: clearing, contra: receivedAccount(chart, client, doc, t.rate) }),
    text: `Erhaltene Anzahlung ${doc.buyer.name}`.slice(0, 60), origin: `advance:${doc.id}:${reference}`,
  }))
  post(db, client.id, entries.filter((e) => e.amount > 0), { userId, origin: 'invoices' })
}
/** Debit on the clearing account, on whichever side of the entry it stands. */
const clearingDebit = "(side = 'S') = (account LIKE '1593%' OR account LIKE '1495%')"
const transferred = (db: Db, clientId: number, origin: string) => db.value<number>(`SELECT COALESCE(SUM(CASE WHEN ${clearingDebit} THEN amount ELSE -amount END), 0) FROM entries WHERE clientId = ? AND origin LIKE ? AND reversalOf IS NULL AND id NOT IN (SELECT reversalOf FROM entries WHERE reversalOf IS NOT NULL)`, [clientId, origin]) ?? 0

/** Payments that were matched without the invoice number are moved at the latest with the final invoice. */
function settleTransfer(db: Db, client: Client, advance: Advance, date: string, userId: number | null): void {
  const doc = getDoc(db, client.id, advance.docId)
  const missing = toEuro(advance.gross, doc.fxRate) - transferred(db, client.id, `advance:${doc.id}:%`)
  if (missing > 0) transfer(db, client, doc, missing, date, 'final', userId)
}

/** What is settled with a payment counts as received, whether the payment names the invoice or somebody matched them; a surplus, a credit note or a write-off does not. */
onSettled((db, client, { debit, credit, day, undone, userId }) => {
  if (credit.type !== 'payment' || !waits(client)) return
  const docId = db.value<number>("SELECT d.id FROM entries e JOIN salesDocs d ON e.origin = 'invoice:' || d.id AND d.clientId = e.clientId WHERE e.id = ? AND e.contra = ? AND d.kind = 'advance'", [debit.entryId, getChart(db, client).std(advanceClearing[client.chart])])
  if (!docId) return
  const doc = getDoc(db, client.id, docId)
  const origin = `advance:${docId}:${credit.entryId}`
  const received = db.value<number>('SELECT COALESCE(SUM(amount), 0) FROM opMatches WHERE debitId = ? AND creditId = ? AND until IS NULL', [debit.id, credit.id])!
  const change = Math.min(received - transferred(db, client.id, origin), toEuro(doc.gross, doc.fxRate) - transferred(db, client.id, `advance:${docId}:%`))
  if (change === 0) return
  const loose = undone ? db.all<{ id: number; amount: number }>(`SELECT id, amount FROM entries WHERE clientId = ? AND origin = ? AND journalNo IS NULL AND (${clearingDebit}) = ?`, [client.id, origin, change < 0 ? 1 : 0]) : []
  if (loose.length && sum(loose.map((e) => e.amount)) === Math.abs(change)) for (const e of loose) deleteEntry(db, client.id, e.id, userId)
  else transfer(db, client, doc, change, day, String(credit.entryId), userId)
})

/** Takes back everything an invoice booked, with the date of the cancellation. */
export function reverseBookings(db: Db, client: Client, doc: SalesDoc, options: { date: string; text: string; userId: number | null }): number[] {
  const last = db.value<number>('SELECT MAX(id) FROM entries') ?? 0
  const ids = doc.entryIds.filter((id) => db.value('SELECT id FROM entries WHERE id = ? AND clientId = ?', [id, client.id]) && !db.value('SELECT id FROM entries WHERE reversalOf = ?', [id])).map((id) => reverseEntry(db, client.id, id, options))
  // What was received goes back with its match; only what the final invoice moved has none.
  const rest = transferred(db, client.id, `advance:${doc.id}:%`)
  if (rest !== 0) transfer(db, client, doc, -rest, options.date, 'storno', options.userId)
  return [...ids, ...db.all<{ id: number }>('SELECT id FROM entries WHERE clientId = ? AND id > ? AND origin LIKE ?', [client.id, last, `advance:${doc.id}:%`]).map((e) => e.id)]
}

export interface PaymentState {
  open: number
  state: 'open' | 'partial' | 'paid' | 'overdue'
}
type StateInput = Pick<SalesDocRow, 'kind' | 'status' | 'number' | 'gross' | 'prepaid' | 'fxRate' | 'dueDate'> & { account: string | null }
/** What is still open per invoice number, from the open items. */
export function paymentStates(db: Db, clientId: number, today: string): (doc: StateInput) => PaymentState | null {
  const open = new Map<string, number>()
  for (const item of openItems(db, clientId, { kind: 'customer' })) {
    const key = `${item.account} ${item.doc1}`
    open.set(key, (open.get(key) ?? 0) + item.open)
  }
  return (doc) => {
    if (!isBill(doc.kind) || doc.status !== 'final') return null
    const rest = open.get(`${doc.account} ${doc.number}`) ?? 0
    const total = toEuro(doc.gross - doc.prepaid, doc.fxRate)
    if (rest === 0) return { open: 0, state: 'paid' }
    if (doc.kind !== 'credit' && doc.dueDate && doc.dueDate < today) return { open: rest, state: 'overdue' }
    return { open: rest, state: Math.abs(rest) < Math.abs(total) ? 'partial' : 'open' }
  }
}

/** Down payments of an order with what has come in for each. */
export function advancesOf(db: Db, client: Client, orderId: number, today: string): (Advance & { open: number })[] {
  const states = paymentStates(db, client.id, today)
  return db.all<{ id: number; account: string }>("SELECT d.id, p.account FROM salesDocs d JOIN partners p ON p.id = d.partnerId WHERE d.clientId = ? AND d.orderId = ? AND d.kind = 'advance' AND d.status = 'final' ORDER BY d.date, d.id", [client.id, orderId]).map(({ id, account }) => {
    const doc = getDoc(db, client.id, id)
    const rest = Math.max(0, states({ ...doc, account })?.open ?? 0)
    const open = doc.fxRate ? round(rest * doc.fxRate) : rest
    const totals = totalsOf(doc)
    const received = Math.max(0, totals.gross - open)
    const parts = allocate(received, totals.taxes.map((t) => t.basis + t.amount))
    return {
      docId: id, number: doc.number!, date: doc.date, gross: received, open,
      taxes: totals.taxes.map((t, i) => {
        const amount = round((parts[i]! * t.rate) / (100 + t.rate))
        return { rate: t.rate, basis: parts[i]! - amount, amount }
      }),
    }
  })
}

export const signOf = (kind: SalesKind): 1 | -1 => (kind === 'credit' ? -1 : 1)
