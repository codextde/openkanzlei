import { z } from 'zod'
import { endOfMonth, formatDate, formatMonth, today, year as yearOf } from '../../../core/dates.ts'
import { type Cents, sum } from '../../../core/money.ts'
import { vatAccounts } from '../../../core/public/vat.ts'
import { bookLimits, type BusinessKind, businessKinds, dueAfter, judgeLoss, type LossReason, lossReasons, yieldLimits, type YieldResult, type YieldYear, yieldsOf, yieldTax } from '../../../core/public/yields.ts'
import { nextWorkday } from '../../../core/tax/deadlines.ts'
import { getClient } from '../../access.ts'
import { AppError, type Client, zCents, zDate, zId } from '../../module.ts'
import { keepDeadline } from '../reliefs/deadline.ts'
import { bookFigures, cashResult, fiscalYearsOf } from '../taxes/books.ts'
import { kstFigures, onBusinessFacts } from '../taxes/corporate.ts'
import { body, type Books, booksOf, isPublic, placeOfClient, profileOf, requireProduct } from './base.ts'
import { type Activity, activities, activityView, auditBooks, openActivity, requireActivity } from './businesses.ts'
import { orderTax } from './vat.ts'

/** What was entered for a year; everything else comes from the books. */
interface Entered extends Omit<YieldYear, 'balance' | 'turnover' | 'equity' | 'certified'> {
  turnover: Cents | null
  equity: Cents | null
  certified: number
  note: string | null
}
const nothing = (year: number): Entered => ({ year, profit: null, turnover: null, kept: 0, keptOn: null, invested: 0, paidOut: 0, paidOutOn: null, adoptedOn: null, released: 0, releasedOn: null, hidden: 0, paidIn: 0, equity: null, nominal: 0, opening: null, certified: 0, note: null })
const enteredFor = (b: Books, a: Activity): Entered[] => b.db.all<Entered>('SELECT * FROM publicYields WHERE activityId = ? AND clientId = ? ORDER BY year', [a.id, b.clientId])

/** What the books of the business say about a year. */
function booked(b: Books, a: Activity, year: number) {
  const business = a.booksId ? getClient(b.db, a.booksId) : null
  const balance = Boolean(business && business.profitMethod !== 'euer')
  const [own, before] = business ? [fiscalYearsOf(b.db, business.id, year), fiscalYearsOf(b.db, business.id, year - 1).slice(-1)] : [[], []]
  const figures = own.length ? bookFigures(b.db, business!, own) : null
  return {
    balance, turnover: activityView(b, year).rows.find((r) => r.id === a.id)?.turnover ?? 0,
    profit: balance && figures?.booked ? figures.result : null,
    /** Income less expenses says whether a limit is passed, but is no measure for the tax (Rz 27). */
    cash: business && figures && !balance ? cashResult(b.db, business, own, figures) : null,
    equity: before.length ? bookFigures(b.db, business!, before).equity : null,
  }
}
const known = (b: Books, year: number): boolean => Boolean(b.db.value('SELECT 1 FROM fiscalYears WHERE clientId = ? AND ? BETWEEN start AND "end"', [b.clientId, `${year}-07-01`]))
function chain(b: Books, a: Activity, year: number): { results: YieldResult[]; facts: (e: number) => ReturnType<typeof booked> } {
  const rows = enteredFor(b, a)
  const [first, last] = [Math.min(year, ...rows.map((r) => r.year)), Math.max(year + (a.kind === 'eigen' ? 1 : 0), ...rows.map((r) => r.year))]
  const facts = new Map<number, ReturnType<typeof booked>>()
  const years = Array.from({ length: last - first + 1 }, (_, i): YieldYear => {
    const y = first + i
    const e = rows.find((r) => r.year === y) ?? nothing(y)
    const f = known(b, y) ? booked(b, a, y) : { balance: false, turnover: 0, profit: null, cash: null, equity: null }
    facts.set(y, f)
    return { ...e, balance: f.balance || (f.cash ?? 0) > yieldLimits.profit, turnover: e.turnover ?? f.turnover, profit: e.profit ?? f.profit, equity: e.equity ?? f.equity ?? 0, certified: Boolean(e.certified) }
  })
  return { results: yieldsOf(a.kind, years), facts: (y) => facts.get(y)! }
}
const filedFor = (b: Books, a: Activity, month: string) => b.db.one<{ filedOn: string; taxed: Cents; tax: Cents }>('SELECT filedOn, taxed, tax FROM publicYieldReturns WHERE activityId = ? AND clientId = ? AND month = ? ORDER BY id DESC', [a.id, b.clientId, month])
const ordersFor = (b: Books, a: Activity, month: string) => b.db.all<{ id: number; nr: number; status: string; amount: Cents }>("SELECT id, nr, status, CASE WHEN direction = 'out' THEN amount ELSE -amount END AS amount FROM publicOrders WHERE clientId = ? AND purpose LIKE ? AND status <> 'cancelled' ORDER BY id", [b.clientId, `capital:${a.id}:${month}:%`])
/** One return for each month in which tax arises (§ 44 Abs. 1 Satz 5, Abs. 6 EStG). */
function returnsOf(b: Books, a: Activity, results: YieldResult[], year: number) {
  const events = results.flatMap((r) => r.events)
  // What was filed for a year stays in sight, even if nothing is left to tax.
  const filed = b.db.all<{ month: string }>('SELECT month FROM publicYieldReturns WHERE activityId = ? AND clientId = ? AND year = ?', [a.id, b.clientId, year]).map((r) => r.month)
  const months = [...new Set([...events.filter((e) => e.year === year).map((e) => e.arisesOn.slice(0, 7)), ...filed])].sort()
  return months.map((month) => {
    const list = events.filter((e) => e.arisesOn.startsWith(month))
    const tax = yieldTax(sum(list.map((e) => e.taxed)))
    const orders = ordersFor(b, a, month)
    const last = filedFor(b, a, month)
    return { month, due: nextWorkday(dueAfter(`${month}-01`), placeOfClient(b.client)), arisesOn: list.map((e) => e.arisesOn).sort().at(-1) ?? endOfMonth(`${month}-01`), events: list, ...tax, filed: last, changed: Boolean(last && last.tax !== tax.total), orders, toOrder: tax.total - sum(orders.map((o) => o.amount)) }
  })
}

export function yieldView(b: Books, a: Activity, year: number) {
  const { results, facts } = chain(b, a, year)
  const result = results.find((r) => r.year === year)!
  const f = facts(year)
  const entered = enteredFor(b, a).find((r) => r.year === year)
  const business: Client | null = a.booksId ? getClient(b.db, a.booksId) : null
  const profit = result.profit ?? f.cash ?? activityView(b, year).rows.find((r) => r.id === a.id)!.profit
  const outcome = judgeLoss(profit, { lasting: a.lasting, reason: a.lossReason, self: a.lossSelf })
  const taxReturn = business && fiscalYearsOf(b.db, business.id, year).length ? kstFigures(b.db, business, year) : null
  const history = [year - 4, year - 3, year - 2, year - 1, year].filter((y) => known(b, y)).map((y) => ({ year: y, profit: activityView(b, y).rows.find((r) => r.id === a.id)!.profit }))
  return {
    kind: a.kind, booked: f, entered: entered ? { ...entered, certified: Boolean(entered.certified) } : null, result, returns: returnsOf(b, a, results, year),
    /** Above a limit, but nothing says what a balance sheet would show. */
    needsProfit: a.kind !== 'exempt' && result.applies && result.profit === null,
    /** What the corporation tax return of the business takes as handed over. */
    proposed: taxReturn ? taxReturn.input.hiddenDistributions ?? 0 : outcome === 'hidden' ? -profit : 0,
    loss: { outcome, lasting: a.lasting, reason: a.lossReason, self: a.lossSelf, note: a.lossNote, history, tax: taxReturn ? Math.max(0, -taxReturn.result.incomeBeforeDonations) : null },
    /** Books by balance sheet once the tax office asks for them (§ 141 AO). */
    bookkeeping: !f.balance && ((entered?.turnover ?? f.turnover) > bookLimits.turnover || (f.cash ?? result.profit ?? 0) > bookLimits.profit),
  }
}

/** The business reads in its corporation tax return what the municipality has found out here. */
export const informBusinesses = (): void =>
  onBusinessFacts((db, client, year) => {
    const townId = db.value<number>('SELECT clientId FROM publicActivities WHERE booksId = ?', [client.id])
    const town = townId ? getClient(db, townId) : null
    if (!town || !isPublic(town) || !profileOf(town)) return null
    const b = booksOf(db, town)
    const a = activities(b).find((x) => x.booksId === client.id)!
    const hiddenLoss = a.lasting === true && a.lossReason !== null && (a.lossReason === 'none' || !a.lossSelf)
    if (!enteredFor(b, a).length) return { hiddenLoss, contribution: null }
    const { results, facts } = chain(b, a, year)
    const { account } = results.find((r) => r.year === year)!
    const row = enteredFor(b, a).find((r) => r.year === year)
    // Without a certificate the account stays, so the return may not count more than the distributable profit.
    return { hiddenLoss, contribution: { opening: account.opening, paidIn: account.paidIn + account.added, paidOut: account.used === account.possible ? account.services : Math.min(account.services, account.distributable), equity: row?.equity ?? facts(year).equity ?? 0, nominal: row?.nominal ?? 0 } }
  })

const zYield = {
  profit: zCents.nullable(), turnover: zCents.min(0).nullable(), kept: zCents.min(0), keptOn: zDate.nullable(), invested: zCents.min(0), paidOut: zCents.min(0), paidOutOn: zDate.nullable(), adoptedOn: zDate.nullable(), released: zCents.min(0), releasedOn: zDate.nullable(),
  hidden: zCents.min(0), paidIn: zCents.min(0), equity: zCents.nullable(), nominal: zCents.min(0), opening: zCents.min(0).nullable(), certified: z.boolean(), note: z.string().trim().max(500).nullable(),
}
type Input = z.output<z.ZodObject<typeof zYield>>
export function saveYield(b: Books, a: Activity, year: number, i: Input): void {
  const profit = i.profit ?? booked(b, a, year).profit ?? 0
  const end = `${year}-12-31`
  if (a.kind === 'eigen' && i.paidOut > Math.max(0, profit)) throw new AppError('Abführen lässt sich höchstens der Gewinn des Jahres. Was darüber liegt, tragen Sie im Jahr des Beschlusses als aufgelöste Rücklage ein.', 'paidOut')
  if (i.paidOut && (!i.paidOutOn || i.paidOutOn <= end)) throw new AppError(`Bitte tragen Sie den Tag des Beschlusses ein. Er liegt nach dem ${formatDate(end)}.`, 'paidOutOn')
  if (i.released && (!i.releasedOn || yearOf(i.releasedOn) !== year)) throw new AppError(`Bitte tragen Sie den Tag des Beschlusses im Jahr ${year} ein.`, 'releasedOn')
  if (i.adoptedOn && i.adoptedOn <= end) throw new AppError('Festgestellt wird der Abschluss erst nach dem Ende des Jahres.', 'adoptedOn')
  if (i.kept + i.invested > Math.max(0, profit) && profit) throw new AppError('Im Betrieb bleiben kann höchstens der Gewinn des Jahres.', 'kept')
  const row = { ...i, certified: i.certified ? 1 : 0 }
  const id = b.db.value<number>('SELECT id FROM publicYields WHERE activityId = ? AND year = ?', [a.id, year])
  if (id) b.db.update('publicYields', id, row)
  else b.db.insert('publicYields', { ...row, clientId: b.clientId, activityId: a.id, year })
  remember(b, a)
}
const refOf = (b: Books, a: Activity, month: string) => `public:capital:${b.clientId}:${a.id}:${month}`
/** Puts the days of the returns into the deadline book of the firm. What changes in one year can move the tax of any other. */
function remember(b: Books, a: Activity): void {
  const last = enteredFor(b, a).at(-1)
  if (!last) return
  const { results } = chain(b, a, last.year)
  const years = [...new Set(results.flatMap((r) => r.events.map((e) => e.year)))]
  const wanted = new Map(years.flatMap((y) => returnsOf(b, a, results, y)).filter((r) => r.total && !r.filed).map((r) => [refOf(b, a, r.month), r]))
  for (const [ref, r] of wanted) keepDeadline(b.db, { clientId: b.clientId, kind: 'return', title: `Kapitalertragsteuer anmelden, ${a.name}, ${formatMonth(r.month)}`, due: r.due, ref }, ref, { userId: b.userId })
  for (const { ref } of b.db.all<{ ref: string }>("SELECT ref FROM deadlines WHERE clientId = ? AND ref LIKE ? AND status = 'open'", [b.clientId, refOf(b, a, '%')])) {
    // A deadline that came back carries a number behind the month.
    const base = ref.split(':').slice(0, 5).join(':')
    if (!wanted.has(base)) keepDeadline(b.db, null, base)
  }
}
const monthly = (c: Books, id: number, year: number, month: string) => {
  const a = requireActivity(c, id)
  const row = returnsOf(c, a, chain(c, a, year).results, year).find((r) => r.month === month)
  if (!row) throw new AppError('In diesem Monat entsteht keine Kapitalertragsteuer.')
  return { a, row }
}

/** The return for a month is handed in; its deadline is done. */
export function fileYield(b: Books, id: number, i: { year: number; month: string; date: string; note: string | null }): number {
  const { a, row } = monthly(b, id, i.year, i.month)
  if (i.date.slice(0, 7) < i.month) throw new AppError('Die Steuer entsteht erst später.', 'date')
  if (i.date > today()) throw new AppError('Der Tag liegt in der Zukunft.', 'date')
  if (row.filed && !row.changed) throw new AppError('Diese Anmeldung ist schon abgegeben.')
  const filed = b.db.insert('publicYieldReturns', { clientId: b.clientId, activityId: a.id, year: i.year, month: i.month, filedOn: i.date, taxed: row.taxed, tax: row.total, note: i.note })
  keepDeadline(b.db, null, refOf(b, a, i.month), { userId: b.userId })
  return filed
}
export function orderYield(b: Books, id: number, i: { year: number; month: string; product: string }, day = today()): number {
  const { a, row } = monthly(b, id, i.year, i.month)
  requireProduct(b, i.product)
  if (activities(b).some((x) => x.booksId && x.products.includes(i.product))) throw new AppError('Die Steuer schuldet die Gemeinde, nicht der Betrieb. Bitte wählen Sie ein Produkt, das zu keinem Betrieb gehört.', 'product')
  return b.db.tx(() => orderTax(b, { purpose: `capital:${a.id}:${i.month}:${row.orders.length + 1}`, amount: row.toOrder, account: vatAccounts[b.profile.state]!.capital, product: i.product, text: `Kapitalertragsteuer ${formatMonth(i.month)}, ${a.name}`.slice(0, 200), date: day, due: row.due }))
}

export const yieldsApi = {
  businessYield: body('rewe:read', { id: zId, year: z.number().int() }, (c, i) => {
    const a = openActivity(c, i.id)
    const own = new Set(activities(c).filter((x) => x.booksId).flatMap((x) => x.products))
    return { ...yieldView(c, a, i.year), product: c.config.vat?.product ?? '', products: c.db.all<{ nr: string; name: string }>('SELECT nr, name FROM publicProducts WHERE clientId = ? ORDER BY nr', [c.clientId]).filter((p) => !own.has(p.nr)) }
  }),
  saveBusinessKind: body('rewe:write', { id: zId, kind: z.enum(Object.keys(businessKinds) as [BusinessKind]), lasting: z.boolean().nullable(), lossReason: z.enum(Object.keys(lossReasons) as [LossReason]).nullable(), lossSelf: z.boolean(), lossNote: z.string().trim().max(1000).nullable() }, (c, { id, kind, lasting, lossReason, lossSelf, lossNote }) => {
    const { booksId } = openActivity(c, id, 'rewe:write')
    if (lasting !== null && (lossNote ?? '').length < 10) throw new AppError('Bitte halten Sie die Prognose fest. Das Finanzamt fragt danach.', 'lossNote')
    if (lasting && !lossReason) throw new AppError('Bitte wählen Sie den Grund, aus dem der Betrieb keine kostendeckenden Preise verlangt.', 'lossReason')
    c.db.update('publicActivities', id, { kind, lasting, lossReason: lasting ? lossReason : null, lossSelf, lossNote })
    remember(c, requireActivity(c, id))
    c.audit('update', 'publicActivity', id, { kind, lasting, lossReason, lossSelf, lossNote })
    auditBooks(c, [booksId], 'update', 'publicActivity', { kind, lasting, lossReason, lossSelf, lossNote })
    return true
  }),
  saveBusinessYield: body('rewe:write', { id: zId, year: z.number().int().min(2001).max(2100), ...zYield }, (c, i) => {
    const values = z.object(zYield).parse(i)
    const a = openActivity(c, i.id, 'rewe:write')
    c.db.tx(() => saveYield(c, a, i.year, values))
    c.audit('update', 'publicYield', i.id, i)
    auditBooks(c, [a.booksId], 'update', 'publicYield', { year: i.year, ...values })
    return true
  }),
  fileBusinessYield: body('steuern:write', { id: zId, year: z.number().int(), month: z.string(), date: zDate, note: z.string().trim().max(200).nullable().default(null) }, (c, i) => {
    const { booksId } = openActivity(c, i.id, 'steuern:write')
    const id = fileYield(c, i.id, i)
    c.audit('file', 'publicYieldReturn', id, i)
    auditBooks(c, [booksId], 'file', 'publicYieldReturn', { month: i.month, date: i.date })
    return true
  }),
  orderBusinessYield: body('rewe:write', { id: zId, year: z.number().int(), month: z.string(), product: z.string() }, (c, i) => {
    openActivity(c, i.id, 'rewe:write')
    const id = orderYield(c, i.id, i)
    c.audit('create', 'publicOrder', id, i)
    return { id }
  }),
}
