import { createHash } from 'node:crypto'
import { addDays, formatMonth, isDate, today } from '../../../core/dates.ts'
import { expand, type LedgerContext } from '../../../core/ledger/expand.ts'
import { type Book, type EntryInput, LedgerError, type Phase, type Posting } from '../../../core/ledger/types.ts'
import { getClient, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { type FiscalYear, fiscalYearAt } from '../clients/index.ts'
import { lockedEntries } from '../system/importOrigin.ts'
import { type Chart, forgetChart, getChart } from './chart.ts'

export interface EntryRow {
  id: number
  clientId: number
  fiscalYearId: number
  batchId: number
  date: string
  amount: number
  side: 'S' | 'H'
  account: string
  contra: string
  taxKey: string | null
  doc1: string | null
  doc2: string | null
  text: string | null
  discount: number | null
  cost1: string | null
  cost2: string | null
  quantity: number | null
  dueDate: string | null
  serviceDate: string | null
  vatId: string | null
  country: string | null
  vatRate: number | null
  currency: string | null
  fxAmount: number | null
  fxRate: number | null
  documentId: number | null
  book: Book
  phase: Phase
  reversal: number
  reversalOf: number | null
  origin: string | null
  /** Set once the entry is locked. */
  journalNo: number | null
  hash: string | null
  createdAt: string
  createdBy: number | null
}

export interface Batch {
  id: number
  clientId: number
  fiscalYearId: number
  name: string
  origin: BatchOrigin
  start: string
  end: string
  status: 'open' | 'committed'
  committedAt: string | null
  committedBy: number | null
  createdAt: string
  createdBy: number | null
}
export type BatchOrigin = 'manual' | 'bank' | 'documents' | 'cash' | 'invoices' | 'payroll' | 'assets' | 'recurring' | 'closing' | 'opening' | 'vat' | 'import' | 'payments'

export interface Partner {
  id: number
  clientId: number
  kind: 'customer' | 'supplier'
  account: string
  name: string
  contact: string | null
  street: string | null
  zip: string | null
  city: string | null
  country: string
  email: string | null
  phone: string | null
  vatId: string | null
  taxNumber: string | null
  iban: string | null
  bic: string | null
  customerNumber: string | null
  termDays: number | null
  discountDays: number | null
  discountPercent: number | null
  dunningBlocked: number
  paymentBlocked: number
  mandateRef: string | null
  mandateDate: string | null
  defaultAccount: string | null
  defaultTaxKey: string | null
  notes: string | null
  createdAt: string
}

export interface PostOptions {
  userId?: number | null
  /** Book into this open batch. */
  batchId?: number
  /** Or into the open batch of this origin and month, created when missing. */
  origin?: BatchOrigin
  batchName?: string
}

export interface PostedEvent {
  client: Client
  entry: EntryRow
  postings: Posting[]
}
type Listener = (db: Db, event: PostedEvent) => void
const posted: Listener[] = []
const removed: Listener[] = []
/** Other modules follow the ledger here, inside the same transaction (open items, VAT on payment, documents). */
export const onPosted = (fn: Listener) => void posted.push(fn)
export const onRemoved = (fn: Listener) => void removed.push(fn)
const deleted: ((db: Db, entry: EntryRow) => void)[] = []
/** onRemoved also comes when an entry is changed; this only when it is gone for good. */
export const onDeleted = (fn: (db: Db, entry: EntryRow) => void) => void deleted.push(fn)

type Completer = (db: Db, client: Client, entry: EntryInput, entryId: number | null) => EntryInput
const completers: Completer[] = []
/** Fills in what follows from other books before an entry is written, e.g. the tax key of a cash discount. */
export const onCompleting = (fn: Completer) => void completers.push(fn)
/** `entryId` is the entry being changed. */
export const complete = (db: Db, client: Client, entry: EntryInput, entryId: number | null = null): EntryInput => completers.reduce((e, fn) => fn(db, client, e, entryId), entry)

export function ledgerContext(chart: Chart, client: Client): LedgerContext {
  const account = (nr: string) => {
    const gap = chart.gap(nr)
    if (gap) throw new LedgerError(gap)
    return chart.get(nr)
  }
  return { chart: client.chart, vatMethod: client.vatMethod, std: chart.std, account }
}

function yearFor(db: Db, clientId: number, date: string): FiscalYear {
  if (!isDate(date)) throw new LedgerError('Das Datum stimmt nicht.', 'date')
  const fy = fiscalYearAt(db, clientId, date)
  if (!fy) throw new LedgerError(`Für den ${date.split('-').reverse().join('.')} ist kein Wirtschaftsjahr angelegt.`, 'date')
  if (fy.status === 'closed') throw new LedgerError(`Das Wirtschaftsjahr ${fy.name} ist abgeschlossen.`, 'date')
  return fy
}

const originNames: Record<BatchOrigin, string> = {
  manual: 'Buchungen', bank: 'Bank', documents: 'Belege', cash: 'Kasse', invoices: 'Rechnungsausgang', payroll: 'Lohn', assets: 'Abschreibungen',
  recurring: 'Wiederkehrende Buchungen', closing: 'Abschlussbuchungen', opening: 'Eröffnungsbilanz', vat: 'Umsatzsteuer', import: 'Import', payments: 'Zahlungen',
}

export function openBatch(db: Db, clientId: number, date: string, origin: BatchOrigin, userId: number | null = null, name?: string): number {
  const fy = yearFor(db, clientId, date)
  const start = `${date.slice(0, 7)}-01`
  const title = name ?? `${originNames[origin]} ${formatMonth(date)}`
  const existing = db.value<number>("SELECT id FROM batches WHERE clientId = ? AND fiscalYearId = ? AND origin = ? AND start = ? AND name = ? AND status = 'open'", [clientId, fy.id, origin, start, title])
  if (existing) return existing
  const end = addDays(start, 31).slice(0, 8) + '01'
  return db.insert('batches', { clientId, fiscalYearId: fy.id, name: title, origin, start, end: addDays(end, -1), status: 'open', createdAt: new Date().toISOString(), createdBy: userId })
}

/** A posting to 10004711 creates the customer on the fly, as people expect from a fast entry screen. */
function ensurePersonalAccount(db: Db, client: Client, chart: Chart, nr: string): void {
  if (chart.get(nr) || !chart.isPersonal(nr) || !/^[1-9]\d+$/.test(nr)) return
  const kind = chart.personalKind(nr)
  db.insert('partners', { clientId: client.id, kind, account: nr, name: `${kind === 'customer' ? 'Debitor' : 'Kreditor'} ${nr}`, createdAt: new Date().toISOString() })
  forgetChart(db, client.id)
}

const columns = ['date', 'amount', 'side', 'taxKey', 'doc1', 'doc2', 'text', 'discount', 'cost1', 'cost2', 'quantity', 'dueDate', 'serviceDate', 'vatId', 'country', 'vatRate', 'currency', 'fxAmount', 'fxRate', 'documentId', 'origin'] as const

function writePostings(db: Db, client: Client, entry: EntryRow, input: EntryInput): Posting[] {
  const lines = expand(input, ledgerContext(getChart(db, client), client))
  for (const line of lines) {
    db.insert('postings', { entryId: entry.id, clientId: client.id, fiscalYearId: entry.fiscalYearId, date: entry.date, phase: entry.phase, book: entry.book, ...line })
  }
  return lines
}

/** Books entries: checks them, writes journal lines and postings. All or nothing. Returns the entry ids. */
export function post(db: Db, clientId: number, inputs: EntryInput[], options: PostOptions = {}): number[] {
  return db.tx(() => {
    const client = getClient(db, clientId)
    return inputs.map((typed) => {
      const fy = yearFor(db, clientId, typed.date)
      for (const nr of [typed.account, typed.contra]) ensurePersonalAccount(db, client, getChart(db, client), nr)
      const input = complete(db, client, typed)
      const chart = getChart(db, client)
      const batchId = options.batchId ?? openBatch(db, clientId, input.date, options.origin ?? 'manual', options.userId ?? null, options.batchName)
      const batch = db.one<Batch>('SELECT * FROM batches WHERE id = ? AND clientId = ?', [batchId, clientId])
      if (!batch) throw new AppError('Diesen Stapel gibt es nicht.')
      if (batch.status !== 'open') throw new AppError('Dieser Stapel ist festgeschrieben.')
      if (batch.fiscalYearId !== fy.id) throw new LedgerError('Das Datum liegt nicht im Wirtschaftsjahr des Stapels.', 'date')
      if (input.quantity && !input.cost1 && !input.cost2) throw new LedgerError('Eine Menge braucht eine Kostenstelle.', 'quantity')
      const id = db.insert('entries', {
        ...Object.fromEntries(columns.map((k) => [k, input[k] === '' ? null : input[k]])),
        account: chart.get(input.account)?.nr ?? input.account,
        contra: chart.get(input.contra)?.nr ?? input.contra,
        clientId,
        fiscalYearId: fy.id,
        batchId,
        book: input.book ?? 'all',
        phase: input.phase ?? 'run',
        reversal: input.reversal ?? false,
        createdAt: new Date().toISOString(),
        createdBy: options.userId ?? null,
      })
      const entry = getEntry(db, clientId, id)
      const postings = writePostings(db, client, entry, input)
      for (const fn of posted) fn(db, { client, entry, postings })
      return id
    })
  })
}

export function getEntry(db: Db, clientId: number, id: number): EntryRow {
  const row = db.one<EntryRow>('SELECT * FROM entries WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Buchung gibt es nicht.')
  return row
}

export const entryPostings = (db: Db, entryId: number): Posting[] =>
  db.all<Posting>('SELECT account, debit, credit, vatCode, vatBase, vatRole, cost1, cost2, quantity FROM postings WHERE entryId = ? ORDER BY id', [entryId])

/** Changes an entry that is not locked yet. */
export function updateEntry(db: Db, clientId: number, id: number, typed: EntryInput, userId: number | null = null): void {
  db.tx(() => {
    const client = getClient(db, clientId)
    const before = getEntry(db, clientId, id)
    if (before.journalNo !== null) throw new AppError('Diese Buchung ist festgeschrieben. Korrigieren geht nur mit einer Stornobuchung.')
    const fy = yearFor(db, clientId, typed.date)
    if (fy.id !== before.fiscalYearId) throw new LedgerError('Das Datum liegt in einem anderen Wirtschaftsjahr.', 'date')
    for (const nr of [typed.account, typed.contra]) ensurePersonalAccount(db, client, getChart(db, client), nr)
    const old = entryPostings(db, id)
    for (const fn of removed) fn(db, { client, entry: before, postings: old })
    db.run('DELETE FROM postings WHERE entryId = ?', [id])
    const input = complete(db, client, { ...typed, origin: typed.origin ?? before.origin, reversal: typed.reversal ?? Boolean(before.reversal) }, id)
    const chart = getChart(db, client)
    db.update('entries', id, {
      ...Object.fromEntries(columns.map((k) => [k, input[k] === undefined || input[k] === '' ? null : input[k]])),
      origin: input.origin ?? before.origin,
      account: chart.get(input.account)?.nr ?? input.account,
      contra: chart.get(input.contra)?.nr ?? input.contra,
      book: input.book ?? before.book,
      phase: input.phase ?? before.phase,
      reversal: input.reversal ?? Boolean(before.reversal),
    })
    const entry = getEntry(db, clientId, id)
    const postings = writePostings(db, client, entry, { ...input, reversal: Boolean(entry.reversal) })
    for (const fn of posted) fn(db, { client, entry, postings })
    writeAudit(db, userId, clientId, 'update', 'entry', id, { before, after: entry })
  })
}

export function deleteEntry(db: Db, clientId: number, id: number, userId: number | null = null): void {
  db.tx(() => {
    const entry = getEntry(db, clientId, id)
    if (entry.journalNo !== null) throw new AppError('Diese Buchung ist festgeschrieben. Korrigieren geht nur mit einer Stornobuchung.')
    const client = getClient(db, clientId)
    const old = entryPostings(db, id)
    for (const fn of removed) fn(db, { client, entry, postings: old })
    db.run('DELETE FROM postings WHERE entryId = ?', [id])
    db.remove('entries', id)
    for (const fn of deleted) fn(db, entry)
    writeAudit(db, userId, clientId, 'delete', 'entry', id, entry)
  })
}

/** Generalumkehr: the same entry with negative amounts, so that the turnover of the accounts stays right. */
export function reverseEntry(db: Db, clientId: number, id: number, options: { date?: string; text?: string; userId?: number | null } = {}): number {
  return db.tx(() => {
    const e = getEntry(db, clientId, id)
    if (db.value('SELECT id FROM entries WHERE reversalOf = ?', [id])) throw new AppError('Diese Buchung ist schon storniert.')
    if (e.reversalOf) throw new AppError('Eine Stornobuchung lässt sich nicht noch einmal stornieren.')
    const [newId] = post(
      db,
      clientId,
      [{ ...e, date: options.date ?? e.date, text: options.text ?? `Storno ${e.text ?? ''}`.trim(), reversal: !e.reversal, origin: `reversal:${id}` }],
      { userId: options.userId, origin: 'manual' },
    )
    db.update('entries', newId!, { reversalOf: id })
    writeAudit(db, options.userId ?? null, clientId, 'reverse', 'entry', id, { by: newId })
    return newId!
  })
}

const chained = ['clientId', 'fiscalYearId', 'batchId', 'date', 'amount', 'side', 'account', 'contra', 'taxKey', 'doc1', 'doc2', 'text', 'discount', 'cost1', 'cost2', 'book', 'phase', 'reversal', 'reversalOf', 'documentId', 'createdAt', 'createdBy'] as const
const linkHash = (previous: string, journalNo: number, e: EntryRow, lines: Posting[]) =>
  createHash('sha256').update(JSON.stringify([previous, journalNo, chained.map((k) => e[k]), lines.map((l) => [l.account, l.debit, l.credit, l.vatCode, l.vatBase])])).digest('hex')

/** Festschreibung: numbers the entries and chains their hashes. After this nothing can be changed. */
export function commitBatch(db: Db, clientId: number, batchId: number, userId: number | null = null): number {
  return db.tx(() => {
    const batch = db.one<Batch>('SELECT * FROM batches WHERE id = ? AND clientId = ?', [batchId, clientId])
    if (!batch) throw new AppError('Diesen Stapel gibt es nicht.')
    if (batch.status !== 'open') throw new AppError('Dieser Stapel ist schon festgeschrieben.')
    const last = db.one<{ journalNo: number; hash: string }>('SELECT journalNo, hash FROM entries WHERE fiscalYearId = ? AND journalNo IS NOT NULL ORDER BY journalNo DESC LIMIT 1', [batch.fiscalYearId])
    let number = last?.journalNo ?? 0
    let hash = last?.hash ?? ''
    const rows = db.all<EntryRow>('SELECT * FROM entries WHERE batchId = ? ORDER BY date, id', [batchId])
    for (const row of rows) {
      number++
      hash = linkHash(hash, number, row, entryPostings(db, row.id))
      db.update('entries', row.id, { journalNo: number, hash })
    }
    db.update('batches', batchId, { status: 'committed', committedAt: new Date().toISOString(), committedBy: userId })
    writeAudit(db, userId, clientId, 'commit', 'batch', batchId, { entries: rows.length, hash })
    return rows.length
  })
}

/** Recomputes the hash chain of a year; returns the first journal number that does not match. */
export function verifyChain(db: Db, clientId: number, fiscalYearId: number): { checked: number; brokenAt: number | null } {
  let hash = ''
  let number = 0
  // A client read from another installation has new numbers; its entries were locked with the old ones.
  const asLocked = lockedEntries(db, clientId)
  for (const row of db.all<EntryRow>('SELECT * FROM entries WHERE clientId = ? AND fiscalYearId = ? AND journalNo IS NOT NULL ORDER BY journalNo', [clientId, fiscalYearId])) {
    number++
    hash = linkHash(hash, number, asLocked(row), entryPostings(db, row.id))
    if (row.journalNo !== number || row.hash !== hash) return { checked: number, brokenAt: number }
  }
  return { checked: number, brokenAt: null }
}

export interface Balance {
  account: string
  /** Opening balance of the year, debit minus credit. */
  opening: number
  /** Turnover before `from`, inside the year. */
  before: number
  debit: number
  credit: number
  /** Year-end entries inside the range, already part of debit and credit. */
  closing: number
  /** Everything up to `to`, debit minus credit. */
  balance: number
}
export interface BalanceQuery {
  from?: string
  to?: string
  /** hgb by default: common entries plus those only for the commercial balance sheet. */
  book?: Exclude<Book, 'all'>
  /** Leave year-end entries out. */
  withoutClosing?: boolean
  cost1?: string
  cost2?: string
}

/** Balances of all accounts that moved; every report reads this. */
export function balances(db: Db, clientId: number, fy: FiscalYear, q: BalanceQuery = {}): Map<string, Balance> {
  const from = q.from ?? fy.start
  const to = q.to ?? fy.end
  const rows = db.memo(`balances ${JSON.stringify([clientId, fy.id, from, to, q.book, q.withoutClosing, q.cost1, q.cost2])}`, () =>
    db.all<Balance>(
      `SELECT account,
         SUM(CASE WHEN phase = 'open' THEN debit - credit ELSE 0 END) AS opening,
         SUM(CASE WHEN phase <> 'open' AND date < $from THEN debit - credit ELSE 0 END) AS before,
         SUM(CASE WHEN phase <> 'open' AND date >= $from THEN debit ELSE 0 END) AS debit,
         SUM(CASE WHEN phase <> 'open' AND date >= $from THEN credit ELSE 0 END) AS credit,
         SUM(CASE WHEN phase = 'close' AND date >= $from THEN debit - credit ELSE 0 END) AS closing,
         SUM(debit - credit) AS balance
       FROM postings
       WHERE clientId = $clientId AND fiscalYearId = $fy AND date <= $to AND book IN ('all', $book)
         ${q.withoutClosing ? "AND phase <> 'close'" : ''} ${q.cost1 ? 'AND cost1 = $cost1' : ''} ${q.cost2 ? 'AND cost2 = $cost2' : ''}
       GROUP BY account`,
      { clientId, fy: fy.id, from, to, book: q.book ?? 'hgb', ...(q.cost1 && { cost1: q.cost1 }), ...(q.cost2 && { cost2: q.cost2 }) },
    ),
  )
  return new Map(rows.map((r) => [r.account, { ...r }]))
}

/** Debit minus credit per account and month ("2026-03"), without opening balances. For charts and month columns. */
export function monthly(db: Db, clientId: number, fy: FiscalYear, q: Pick<BalanceQuery, 'book' | 'withoutClosing' | 'cost1' | 'cost2'> = {}): { account: string; month: string; amount: number }[] {
  return db.all(
    `SELECT account, substr(date, 1, 7) AS month, SUM(debit - credit) AS amount FROM postings
     WHERE clientId = $clientId AND fiscalYearId = $fy AND phase <> 'open' AND book IN ('all', $book)
       ${q.withoutClosing ? "AND phase <> 'close'" : ''} ${q.cost1 ? 'AND cost1 = $cost1' : ''} ${q.cost2 ? 'AND cost2 = $cost2' : ''}
     GROUP BY account, month`,
    { clientId, fy: fy.id, book: q.book ?? 'hgb', ...(q.cost1 && { cost1: q.cost1 }), ...(q.cost2 && { cost2: q.cost2 }) },
  )
}

/** Next free customer (10000…) or supplier (70000…) number. */
export function nextPartnerAccount(db: Db, client: Client, kind: 'customer' | 'supplier'): string {
  const length = client.accountLength + 1
  const first = (kind === 'customer' ? '1' : '7').padEnd(length, '0')
  const last = db.value<string>('SELECT MAX(account) FROM partners WHERE clientId = ? AND kind = ? AND length(account) = ?', [client.id, kind, length])
  return last && last >= first ? String(Number(last) + 1) : first
}

export function savePartner(db: Db, client: Client, input: Partial<Partner> & { kind: Partner['kind']; name: string }, id?: number): number {
  const row = Object.fromEntries(Object.entries(input).filter(([k]) => !['id', 'clientId', 'createdAt'].includes(k)))
  if (input.account) {
    const chart = getChart(db, client)
    if (!chart.isPersonal(input.account) || chart.personalKind(input.account) !== input.kind) throw new AppError(`Die Nummer ${input.account} passt nicht zu einem ${input.kind === 'customer' ? 'Debitor' : 'Kreditor'}.`, 'account')
    if (db.value('SELECT id FROM partners WHERE clientId = ? AND account = ? AND id IS NOT ?', [client.id, input.account, id ?? null])) throw new AppError(`Die Nummer ${input.account} ist schon vergeben.`, 'account')
  }
  if (id) db.run(`UPDATE partners SET ${Object.keys(row).map((k) => `"${k}" = $${k}`).join(', ')} WHERE id = $rowId AND clientId = $owner`, { ...(row as Record<string, string>), rowId: id, owner: client.id })
  else id = db.insert('partners', { ...(row as Record<string, string>), account: input.account ?? nextPartnerAccount(db, client, input.kind), clientId: client.id, createdAt: new Date().toISOString() })
  forgetChart(db, client.id)
  return id
}

export const defaultDate = (fy: FiscalYear): string => (today() < fy.start ? fy.start : today() > fy.end ? fy.end : today())
