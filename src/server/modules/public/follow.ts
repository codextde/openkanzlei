import { formatDate, year } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import type { Posting } from '../../../core/ledger/types.ts'
import { isA, under } from '../../../core/public/accounts.ts'
import { financeAccount } from '../../../core/public/flows.ts'
import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'
import { deleteEntry, type EntryRow, onCompleting, onPosted, onRemoved, post, type PostedEvent } from '../ledger/service.ts'
import { type Books, booksOf, hasAccount, profileOf } from './base.ts'
import { taxInPayment } from '../../../core/public/vat.ts'
import { available, figuresOf, fundsAccount, unitName } from './funds.ts'
import { vatFlow, vatPlaces } from './vatAccounts.ts'

let inside = 0
/** Entries behind orders, notices and payments change only through this module. */
export function bySelf<T>(run: () => T): T {
  inside++
  try {
    return run()
  } finally {
    inside--
  }
}

export interface Flow {
  /** Account of class 6 or 7. */
  account: string
  /** Positive as the account expects it: received on class 6, paid on class 7. */
  amount: number
  product: string | null
  measure: string | null
}
/** Statistic entry of the finance statement, in the batch of the entry that moved the money. */
function postFlow(b: Books, entry: Pick<EntryRow, 'id' | 'date' | 'batchId' | 'text' | 'doc1'>, flow: Flow): void {
  if (!flow.amount) return
  const debit = isA(b.profile, 'receipt', flow.account) === flow.amount > 0
  post(b.db, b.clientId, [{ date: entry.date, amount: Math.abs(flow.amount), side: debit ? 'S' : 'H', account: flow.account, contra: b.profile.accounts.flowContra, cost1: flow.product, cost2: flow.measure, doc1: entry.doc1, text: entry.text, origin: `finance:${entry.id}` }], { batchId: entry.batchId, userId: b.userId })
}

const companions = (db: Db, clientId: number, entryId: number) => db.all<EntryRow>('SELECT * FROM entries WHERE clientId = ? AND origin = ? ORDER BY id', [clientId, `finance:${entryId}`])
/** What a statistic entry says, read back. */
export const flowOf = (b: Books) => (e: EntryRow): Flow => ({ account: e.account, amount: (e.side === 'S') === isA(b.profile, 'receipt', e.account) ? e.amount : -e.amount, product: e.cost1, measure: e.cost2 })

const financeOf = (b: Books, account: string, incoming: boolean) => vatFlow(b, account, incoming) ?? financeAccount(b.profile, hasAccount(b), account, incoming)
/** Where money goes in the finance statement. */
function flows(b: Books, entry: EntryRow, postings: Posting[]): Flow[] {
  const isLiquid = (nr: string) => under(b.profile.liquid, nr)
  const link = /^(reversal|public:pay|public:clear):(\d+)$/.exec(entry.origin ?? '')
  if (link?.[1] === 'reversal') return companions(b.db, b.clientId, Number(link[2])).map(flowOf(b)).map((f) => ({ ...f, amount: -f.amount }))
  const received = postings.reduce((n, p) => n + (isLiquid(p.account) ? p.debit - p.credit : 0), 0)
  const item = link ? b.db.one<{ id: number; direction: 'in' | 'out'; account: string; product: string; measure: string; amount: number; tax: number }>('SELECT i.id, i.direction, i.account, i.product, i.measure, i.amount, i.tax FROM publicSettlements s JOIN publicItems i ON i.id = s.itemId WHERE s.id = ?', [Number(link[2])]) : null
  const { unclearIn, unclearOut, foreignIn, foreignOut } = b.profile.accounts
  if (item) {
    const incoming = item.direction === 'in'
    const account = financeOf(b, item.account, incoming) ?? (incoming ? unclearIn : unclearOut)
    const amount = link![1] === 'public:clear' ? (entry.side === 'S') === incoming ? entry.amount : -entry.amount : incoming ? received : -received
    // The tax in a price has accounts of its own.
    const paid = item.tax ? (b.db.value<number>('SELECT SUM(amount) FROM publicSettlements WHERE itemId = ? AND id < ? AND reversed = 0', [item.id, Number(link![2])]) ?? 0) : 0
    const tax = item.tax && vatPlaces(b) ? taxInPayment(item, paid, amount) : 0
    const settled: Flow[] = [{ account, amount: amount - tax, product: item.product, measure: item.measure || null }, ...(tax ? [{ account: vatFlow(b, incoming ? vatPlaces(b)!.output : vatPlaces(b)!.input, incoming)!, amount: tax, product: item.product, measure: null }] : [])]
    if (link![1] === 'public:pay') return settled
    // The money lay among funds of others; now it is known what it was for.
    return [...settled, { account: incoming ? foreignIn : foreignOut, amount: -amount, product: null, measure: null }]
  }
  if (!received) return []
  return postings.filter((p) => !isLiquid(p.account)).map((p) => {
    const incoming = isA(b.profile, 'income', p.account) ? true : isA(b.profile, 'expense', p.account) ? false : p.credit > p.debit !== Boolean(entry.reversal)
    const account = financeOf(b, p.account, incoming) ?? (incoming ? unclearIn : unclearOut)
    return { account, amount: isA(b.profile, 'receipt', account) ? p.credit - p.debit : p.debit - p.credit, product: entry.cost1, measure: entry.cost2 }
  })
}

function checkDay(b: Books, date: string): void {
  const closed = b.db.value<string>('SELECT MAX(date) FROM publicDays WHERE clientId = ?', [b.clientId])
  if (closed && date <= closed) throw new AppError(`Die Kasse ist bis zum ${formatDate(closed)} abgeschlossen. Zahlungen gehören auf einen späteren Tag.`, 'date')
}

function checkProduct(b: Books, entry: EntryRow, postings: Posting[]): void {
  const line = postings.find((p) => isA(b.profile, 'income', p.account) || isA(b.profile, 'expense', p.account))
  if (!line || entry.phase !== 'run') return
  if (!entry.cost1) throw new AppError(`Konto ${line.account} braucht ein Produkt. Bitte geben Sie es als Kostenstelle an.`, 'cost1')
  if (!b.db.value('SELECT 1 FROM publicProducts WHERE clientId = ? AND nr = ?', [b.clientId, entry.cost1])) throw new AppError(`Das Produkt ${entry.cost1} gibt es nicht.`, 'cost1')
}

/** Refuses what the budget does not cover. Without an adopted budget the rules of the provisional budget apply, which no program can judge. */
function checkFunds(b: Books, entry: EntryRow, postings: Posting[]): void {
  if (b.config.fundsCheck !== 'block' || entry.phase !== 'run' || entry.reversal) return
  const fixed = (nr: string) => under(b.profile.register, nr)
  const spent = postings.filter((p) => p.debit > p.credit && fundsAccount(b, p.account) && !(fixed(p.account) && postings.some((q) => q !== p && fixed(q.account))))
  if (!spent.length) return
  const figures = figuresOf(b, year(entry.date))
  if (!figures.budget || figures.budget.status === 'draft') return
  for (const p of spent) {
    const unit = figures.unit(entry.cost1 ?? '', p.account, entry.cost2 ?? '')
    if (!unit) continue
    const left = available(unit.figures)
    if (left < 0) throw new AppError(`${unitName(b, unit)}: Es fehlen ${formatEuro(-left)}. Bitte beantragen Sie unter Haushalt, Änderungen eine Umschichtung oder eine über- oder außerplanmäßige Bewilligung (${b.profile.texts.overLaw}).`, 'amount')
  }
}

export function followLedger(): void {
  // Corrections of input tax come from the VAT pages, which know no products.
  onCompleting((db, client, e) => {
    const setup = !e.cost1 && e.origin?.startsWith('vat:') && profileOf(db, client) ? booksOf(db, client).config.vat : null
    return setup ? { ...e, cost1: setup.product } : e
  })

  const books = (db: Db, e: PostedEvent) => (e.entry.origin?.startsWith('finance:') || !profileOf(db, e.client) ? null : booksOf(db, e.client, e.entry.createdBy))
  const own = (db: Db, entry: EntryRow) => Boolean(entry.origin && /^public:(item|run|pay|payment|clear|asset|fee|carry|result|vat)/.test(entry.origin)) || db.value('SELECT 1 FROM publicSettlements WHERE entryId = ?', [entry.id]) !== null

  onPosted((db, e) => {
    const b = books(db, e)
    if (!b || e.entry.phase === 'open') return
    const { entry, postings } = e
    const original = /^reversal:(\d+)$/.exec(entry.origin ?? '')?.[1]
    if (original && !inside) {
      const row = db.one<EntryRow>('SELECT * FROM entries WHERE id = ?', [Number(original)])
      if (row && own(db, row)) throw new AppError('Diese Buchung gehört zu einer Anordnung, einem Bescheid oder einer Zahlung. Bitte dort ändern, damit Kasse und Bücher zusammenpassen.')
    }
    if (postings.some((p) => under(b.profile.liquid, p.account))) checkDay(b, entry.date)
    checkProduct(b, entry, postings)
    checkFunds(b, entry, postings)
    for (const flow of flows(b, entry, postings)) postFlow(b, entry, flow)
  })

  onRemoved((db, e) => {
    if (!inside && e.entry.origin?.startsWith('finance:')) throw new AppError('Diese Zeile der Finanzrechnung folgt ihrer Zahlung. Zuordnen können Sie sie unter Jahresabschluss, Finanzrechnung.')
    const b = books(db, e)
    if (!b || e.entry.phase === 'open') return
    if (!inside && own(db, e.entry)) throw new AppError('Diese Buchung gehört zu einer Anordnung, einem Bescheid oder einer Zahlung. Bitte dort ändern, damit Kasse und Bücher zusammenpassen.')
    if (e.postings.some((p) => under(b.profile.liquid, p.account))) checkDay(b, e.entry.date)
    bySelf(() => companions(db, b.clientId, e.entry.id).forEach((c) => deleteEntry(db, b.clientId, c.id, e.entry.createdBy)))
  })
}
