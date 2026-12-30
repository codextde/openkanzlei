import { addDays } from '../../../core/dates.ts'
import type { Account, Posting } from '../../../core/ledger/types.ts'
import { sum } from '../../../core/money.ts'
import { docKey, firstIn, type ItemType, plan } from '../../../core/opos/match.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { clientSetting } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { entryPostings, type EntryRow, onPosted, onRemoved, type Partner } from '../ledger/service.ts'
import { defaults, type OposSettings } from './settings.ts'
import { moneyDay, moveVat, moveVatBack, restoreVat, undoVat } from './vat.ts'

/**
 * Every ledger entry on a customer or supplier account is an item, invoice and payment alike; a match settles a debit item
 * with a credit item. So the open items always add up to the account, and any day can be read back from the dates.
 */
export interface ItemRow {
  id: number
  clientId: number
  fiscalYearId: number
  entryId: number
  account: string
  type: ItemType
  /** live: counts. carried: opening balance of items we already have. gone: its entry is being changed. */
  state: 'live' | 'carried' | 'gone'
  date: string
  docDate: string
  dueDate: string
  deferredTo: string | null
  docKey: string | null
  /** Debit minus credit. */
  amount: number
  rest: number
  discountUntil: string | null
  discountPercent: number | null
  vatCode: string | null
  noAuto: number
  dunningLevel: number
  dunningBlocked: number
  collectionAt: string | null
  note: string | null
}
export interface MatchRow {
  id: number
  clientId: number
  debitId: number
  creditId: number
  amount: number
  date: string
  /** From this day it no longer counts: the payment went back or the invoice was cancelled. */
  until: string | null
  endedBy: number | null
  clearingId: number | null
}

/** Entries made by a manual clearing are matched there, not here. */
export const clearingOrigin = 'opos:clear:'
/** Entries of an interest statement; its number follows. */
export const interestOrigin = 'opos:interest:'

const personal = (a: Account) => a.kind === 'customer' || a.kind === 'supplier'
/** +1 where a debit is what they owe (customers), -1 for suppliers. */
export const direction = (kind: string): 1 | -1 => (kind === 'supplier' ? -1 : 1)
export const getItem = (db: Db, id: number) => db.one<ItemRow>('SELECT * FROM opItems WHERE id = ?', [id])!

export function settingsOf(client: Client): OposSettings {
  return clientSetting(client, 'opos', defaults)
}

/** Two items were matched or came apart. `undone`: the match never was, otherwise the money went back on that day. */
export interface Settlement {
  debit: ItemRow
  credit: ItemRow
  day: string
  undone: boolean
  userId: number | null
}
type Listener = (db: Db, client: Client, s: Settlement) => void
const listeners: Listener[] = []
/** For modules that book when an invoice is paid. */
export const onSettled = (listener: Listener): void => void listeners.push(listener)
function tell(db: Db, client: Client, m: MatchRow, o: { day?: string; undone?: boolean; userId: number | null }): void {
  const [debit, credit] = [getItem(db, m.debitId), getItem(db, m.creditId)]
  for (const listener of listeners) listener(db, client, { debit, credit, day: o.day ?? moneyDay(db, client, m, debit, credit), undone: o.undone ?? false, userId: o.userId })
}

/** Settles `amount` of two items of one account and moves the VAT that becomes due with it. */
export function match(db: Db, client: Client, a: number, b: number, amount: number, options: { clearingId?: number | null; userId?: number | null } = {}): void {
  const [x, y] = [getItem(db, a), getItem(db, b)]
  const [debit, credit] = x.amount > 0 ? [x, y] : [y, x]
  if (debit.account !== credit.account || debit.amount <= 0 || credit.amount >= 0) throw new AppError('Diese Posten lassen sich nicht ausgleichen.')
  if (amount <= 0 || amount > debit.rest || amount > -credit.rest) throw new AppError('Es ist weniger offen, als ausgeglichen werden soll.')
  const id = db.insert('opMatches', { clientId: client.id, debitId: debit.id, creditId: credit.id, amount, date: debit.date > credit.date ? debit.date : credit.date, clearingId: options.clearingId, createdAt: new Date().toISOString() })
  db.run('UPDATE opItems SET rest = rest - ? WHERE id = ?', [amount, debit.id])
  db.run('UPDATE opItems SET rest = rest + ? WHERE id = ?', [amount, credit.id])
  const made = db.one<MatchRow>('SELECT * FROM opMatches WHERE id = ?', [id])!
  moveVat(db, client, made, debit, credit, options.userId ?? null)
  tell(db, client, made, { userId: options.userId ?? null })
}

const reopen = (db: Db, m: MatchRow, sign: 1 | -1) => {
  db.run('UPDATE opItems SET rest = rest + ? WHERE id = ?', [sign * m.amount, m.debitId])
  db.run('UPDATE opItems SET rest = rest - ? WHERE id = ?', [sign * m.amount, m.creditId])
}

export function unmatch(db: Db, client: Client, m: MatchRow, userId: number | null): void {
  undoVat(db, client, m.id, userId)
  if (m.until === null) reopen(db, m, 1)
  db.remove('opMatches', m.id)
  tell(db, client, m, { undone: true, userId })
}

export const matchesOf = (db: Db, itemId: number) => db.all<MatchRow>('SELECT * FROM opMatches WHERE debitId = ? OR creditId = ? ORDER BY id', [itemId, itemId])

/** Takes an item out of all its matches and lets those live again that it had ended. */
function detach(db: Db, client: Client, item: ItemRow, userId: number | null): void {
  for (const m of matchesOf(db, item.id)) unmatch(db, client, m, userId)
  for (const m of db.all<MatchRow>('SELECT * FROM opMatches WHERE endedBy = ?', [item.id])) {
    db.run('UPDATE opMatches SET until = NULL, endedBy = NULL WHERE id = ?', [m.id])
    reopen(db, m, -1)
    restoreVat(db, client, m.id, userId)
    tell(db, client, m, { undone: true, userId })
  }
}

/** The original is cancelled on that day: what it settled is open again from then on, and both lines close each other. */
function cancel(db: Db, client: Client, original: ItemRow, by: ItemRow, userId: number | null): void {
  for (const m of matchesOf(db, original.id)) {
    if (m.until !== null) continue
    db.run('UPDATE opMatches SET until = ?, endedBy = ? WHERE id = ?', [by.date, by.id, m.id])
    reopen(db, m, 1)
    moveVatBack(db, client, m.id, by.date, userId)
    tell(db, client, m, { day: by.date, userId })
  }
  const rest = Math.abs(getItem(db, original.id).rest)
  if (rest > 0) match(db, client, original.id, by.id, Math.min(rest, Math.abs(by.amount)), { userId })
}

const candidatesSql = `SELECT i.id, i.type, ABS(i.rest) AS rest, i.docKey AS key, e.text FROM opItems i JOIN entries e ON e.id = i.entryId
  WHERE i.clientId = $clientId AND i.account = $account AND i.state = 'live' AND i.rest * $side < 0 AND i.noAuto = 0 AND i.id <> $id ORDER BY i.date, i.id`

/** A cancellation names its original; a payment that comes back has the number and amount of the one it undoes. */
function originalOf(db: Db, item: ItemRow, entry: EntryRow): ItemRow | null {
  const id = entry.origin?.match(/^reversal:(\d+)$/)?.[1]
  if (id) return db.one<ItemRow>("SELECT * FROM opItems WHERE entryId = ? AND account = ? AND state = 'live'", [Number(id), item.account])
  if (item.docKey === null || !(entry.reversal || item.type === 'payment')) return null
  return db.one<ItemRow>(
    `SELECT * FROM opItems WHERE clientId = $clientId AND account = $account AND state = 'live' AND docKey = $key AND amount = $amount AND date <= $date AND ($any = 1 OR type = 'payment')
       AND NOT EXISTS (SELECT 1 FROM opMatches m WHERE m.endedBy IS NOT NULL AND (m.debitId = opItems.id OR m.creditId = opItems.id)) ORDER BY date DESC, id DESC LIMIT 1`,
    { clientId: item.clientId, account: item.account, key: item.docKey, amount: -item.amount, date: item.date, any: entry.reversal },
  )
}

/** Finds what a new item settles. */
function settle(db: Db, client: Client, item: ItemRow, entry: EntryRow, account: Account, userId: number | null): void {
  if (entry.origin?.startsWith(clearingOrigin) || item.noAuto || item.rest === 0) return
  if (entry.origin?.startsWith('reversal:') || entry.reversal) {
    const original = originalOf(db, item, entry)
    if (original) return cancel(db, client, original, item, userId)
  }
  const candidates = db.all<{ id: number; type: ItemType; rest: number; key: string | null; text: string | null }>(candidatesSql, { clientId: client.id, account: item.account, side: Math.sign(item.rest), id: item.id })
  const own = { id: item.id, type: item.type, rest: Math.abs(item.rest), key: item.docKey, text: entry.text }
  const pairs = personal(account) ? plan(own, candidates) : firstIn(own.rest, candidates)
  if (pairs.length === 0 && item.type === 'payment' && item.amount * direction(account.kind) > 0) {
    const returned = originalOf(db, item, entry)
    if (returned) return cancel(db, client, returned, item, userId)
  }
  for (const pair of pairs) match(db, client, item.id, pair.id, pair.amount, { userId })
}

/** Opening balances only count in the first year an account has here; later they repeat items we already have. */
function syncOpenings(db: Db, client: Client, account: Account, userId: number | null): void {
  const openings = db.all<ItemRow>("SELECT * FROM opItems WHERE clientId = ? AND account = ? AND type = 'opening' AND state <> 'gone' ORDER BY id", [client.id, account.nr])
  if (openings.length === 0) return
  const first = db.value<number>("SELECT fiscalYearId FROM opItems WHERE clientId = ? AND account = ? AND state <> 'gone' ORDER BY date LIMIT 1", [client.id, account.nr])
  for (const item of openings) {
    const counts = item.fiscalYearId === first
    if (counts && item.state === 'carried') {
      db.update('opItems', item.id, { state: 'live', rest: item.amount })
      settle(db, client, getItem(db, item.id), db.one<EntryRow>('SELECT * FROM entries WHERE id = ?', [item.entryId])!, account, userId)
    } else if (!counts && item.state === 'live') {
      detach(db, client, item, userId)
      db.update('opItems', item.id, { state: 'carried', rest: 0 })
    }
  }
}

function typeOf(entry: EntryRow, account: Account, contra: Account | undefined, amount: number): ItemType {
  if (entry.phase === 'open') return 'opening'
  const claims = amount * direction(account.kind) > 0 !== Boolean(entry.reversal)
  if (contra && (contra.bank || contra.cash || personal(contra) || (contra.openItem && !claims))) return 'payment'
  return claims ? 'invoice' : 'credit'
}

/** Makes the item of one entry on one account and settles it. */
function addItem(db: Db, client: Client, chart: Chart, entry: EntryRow, account: Account, amount: number): void {
  const contra = chart.get(entry.account === account.nr ? entry.contra : entry.account)
  const partner = db.one<Partner>('SELECT * FROM partners WHERE clientId = ? AND account = ?', [client.id, account.nr])
  const type = typeOf(entry, account, contra, amount)
  const claim = (type === 'invoice' || type === 'opening') && amount * direction(account.kind) > 0
  const docDate = type === 'opening' ? (entry.serviceDate ?? entry.date) : entry.date
  const discounted = type === 'invoice' && claim && partner?.discountPercent && partner.discountDays !== null && !entry.origin?.startsWith(interestOrigin)
  const row = {
    clientId: client.id, fiscalYearId: entry.fiscalYearId, entryId: entry.id, account: account.nr, type, state: 'live', date: entry.date, docDate, docKey: docKey(entry.doc1),
    dueDate: claim ? (entry.dueDate ?? addDays(docDate, partner?.termDays ?? settingsOf(client).termDays)) : docDate,
    amount, rest: amount, discountUntil: discounted ? addDays(docDate, partner.discountDays!) : null, discountPercent: discounted ? partner.discountPercent : null,
  } as const
  const before = db.value<number>('SELECT id FROM opItems WHERE entryId = ? AND account = ?', [entry.id, account.nr])
  const id = before ?? db.insert('opItems', row)
  if (before) db.update('opItems', before, row)
  syncOpenings(db, client, account, entry.createdBy)
  const item = getItem(db, id)
  if (item.state === 'live') settle(db, client, item, entry, account, entry.createdBy)
}

/** Follows one entry. Ledger accounts take part only while VAT "nicht fällig" hangs on them (card payments in transit, invoices without a customer account). */
export function track(db: Db, client: Client, entry: EntryRow, postings: Posting[]): void {
  if (entry.book === 'tax' || entry.book === 'calc') return
  const chart = getChart(db, client)
  const isPersonal = (nr: string) => chart.get(nr) !== undefined && personal(chart.get(nr)!)
  const pending = postings.some((p) => p.vatRole === 'pending') && !postings.some((p) => isPersonal(p.account))
  for (const nr of new Set(postings.map((p) => p.account))) {
    const account = chart.get(nr)
    if (!account || !(personal(account) || (account.openItem && (pending || db.value('SELECT 1 FROM opItems WHERE clientId = ? AND account = ? LIMIT 1', [client.id, nr]))))) continue
    const amount = sum(postings.filter((p) => p.account === nr).map((p) => p.debit - p.credit))
    if (amount !== 0) addItem(db, client, chart, entry, account, amount)
  }
  db.run("DELETE FROM opItems WHERE entryId = ? AND state = 'gone'", [entry.id])
}

/** The entry goes or changes: undo what it settled. The row itself falls with the entry, or lives on when the entry is only changed. */
function untrack(db: Db, client: Client, entry: EntryRow): void {
  for (const item of db.all<ItemRow>('SELECT * FROM opItems WHERE entryId = ?', [entry.id])) {
    detach(db, client, item, entry.createdBy)
    db.update('opItems', item.id, { state: 'gone', rest: 0 })
    const account = getChart(db, client).get(item.account)
    if (account) syncOpenings(db, client, account, entry.createdBy)
  }
}

const vatNote = 'Diese Buchung hat der Ausgleich offener Posten erzeugt (Umsatzsteuer bei Zahlung). Bitte den Ausgleich unter Offene Posten lösen.'
const madeByMatch = (db: Db, entryId: number) => db.value('SELECT 1 FROM opVat WHERE entryId = ? LIMIT 1', [entryId]) !== null

onPosted((db, { client, entry, postings }) => {
  const reversed = entry.origin?.match(/^reversal:(\d+)$/)?.[1]
  if (reversed && madeByMatch(db, Number(reversed))) throw new AppError(vatNote)
  track(db, client, entry, postings)
})
onRemoved((db, { client, entry }) => {
  if (madeByMatch(db, entry.id)) throw new AppError(vatNote)
  untrack(db, client, entry)
})

/** Brings items in line with the ledger: adds what is missing (books from before this module, imports) and tries to match the rest. */
export function rebuild(db: Db, client: Client): { added: number; matched: number } {
  return db.tx(() => {
    const missing = db.all<EntryRow>(
      `SELECT * FROM entries e WHERE clientId = $clientId AND book IN ('all','hgb') AND EXISTS (SELECT 1 FROM postings p JOIN partners a ON a.clientId = p.clientId AND a.account = p.account
         WHERE p.entryId = e.id AND NOT EXISTS (SELECT 1 FROM opItems i WHERE i.entryId = e.id AND i.account = p.account)) ORDER BY date, id`,
      { clientId: client.id },
    )
    for (const entry of missing) track(db, client, entry, entryPostings(db, entry.id))
    const matches = () => db.value<number>('SELECT COUNT(*) FROM opMatches WHERE clientId = ?', [client.id])!
    const before = matches()
    const chart = getChart(db, client)
    for (const { id } of db.all<{ id: number }>("SELECT id FROM opItems WHERE clientId = ? AND state = 'live' AND rest <> 0 AND noAuto = 0 ORDER BY date, id", [client.id])) {
      const item = getItem(db, id)
      const account = chart.get(item.account)
      if (item.rest !== 0 && account) settle(db, client, item, db.one<EntryRow>('SELECT * FROM entries WHERE id = ?', [item.entryId])!, account, null)
    }
    return { added: missing.length, matched: matches() - before }
  })
}
