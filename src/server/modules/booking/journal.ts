import { type Db, json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'
import { type Batch, type EntryRow, getEntry } from '../ledger/service.ts'

export interface JournalQuery {
  fiscalYearId: number
  from?: string
  to?: string
  search?: string
  batchId?: number
  account?: string
  state?: 'all' | 'open' | 'locked'
}
export interface JournalRow extends EntryRow {
  reversedBy: number | null
  batch: string
}

/** Amount, text, document number, account number or name of an account. */
function filter(db: Db, client: Client, q: JournalQuery) {
  const text = q.search?.trim() ?? ''
  const cents = text ? Number(text.replace(/\./g, '').replace(',', '.')) : Number.NaN
  const words = text.toLowerCase()
  const named = text.length >= 3 && !/^[\d.,]+$/.test(text) ? getChart(db, client).all().filter((a) => a.name.toLowerCase().includes(words)).slice(0, 80).map((a) => a.nr) : []
  const where = `e.clientId = $clientId AND e.fiscalYearId = $fy AND ($from IS NULL OR e.date >= $from) AND ($to IS NULL OR e.date <= $to)
    AND ($batchId IS NULL OR e.batchId = $batchId) AND ($account IS NULL OR e.account = $account OR e.contra = $account)
    AND ($state = 'all' OR (e.journalNo IS NOT NULL) = ($state = 'locked'))
    AND ($search IS NULL OR e.text LIKE $search OR e.doc1 LIKE $search OR e.doc2 LIKE $search OR e.account LIKE $starts OR e.contra LIKE $starts OR e.amount = $cents
      OR e.account IN (SELECT value FROM json_each($named)) OR e.contra IN (SELECT value FROM json_each($named)))`
  const like = text.replace(/[%_]/g, '')
  const params = {
    clientId: client.id, fy: q.fiscalYearId, from: q.from, to: q.to, batchId: q.batchId, account: q.account && (getChart(db, client).get(q.account)?.nr ?? q.account), state: q.state ?? 'all',
    search: like ? `%${like}%` : null, starts: like ? `${like}%` : null, cents: Number.isFinite(cents) ? Math.round(cents * 100) : null, named: JSON.stringify(named),
  }
  return { where, params }
}

const from = 'FROM entries e JOIN batches b ON b.id = e.batchId LEFT JOIN entries r ON r.reversalOf = e.id'

export function journal(db: Db, client: Client, q: JournalQuery, page: { limit: number; offset?: number; oldestFirst?: boolean }) {
  const { where, params } = filter(db, client, q)
  const totals = db.one<{ count: number; amount: number; locked: number }>(
    `SELECT COUNT(*) AS count, COALESCE(SUM(CASE WHEN e.reversal THEN -e.amount ELSE e.amount END), 0) AS amount, COUNT(e.journalNo) AS locked FROM entries e WHERE ${where}`,
    params,
  )!
  const order = page.oldestFirst ? 'e.date, e.journalNo IS NULL, e.journalNo, e.id' : 'e.date DESC, e.id DESC'
  const rows = db.all<JournalRow>(`SELECT e.*, r.id AS reversedBy, b.name AS batch ${from} WHERE ${where} ORDER BY ${order} LIMIT $limit OFFSET $offset`, { ...params, limit: page.limit, offset: page.offset ?? 0 })
  return { rows, ...totals }
}

/** The entries of one batch, the last one typed first, with both sums and the control total. */
export function batchEntries(db: Db, clientId: number, batchId: number) {
  const batch = db.one<Batch & { controlTotal: number | null }>('SELECT b.*, t.total AS controlTotal FROM batches b LEFT JOIN batchTotals t ON t.batchId = b.id WHERE b.id = ? AND b.clientId = ?', [batchId, clientId])
  if (!batch) throw new AppError('Diesen Stapel gibt es nicht.', undefined, 404)
  const rows = db.all<JournalRow>(`SELECT e.*, r.id AS reversedBy, b.name AS batch ${from} WHERE e.batchId = ? AND e.clientId = ? ORDER BY e.id DESC LIMIT 5000`, [batchId, clientId])
  const sums = db.one<{ count: number; debit: number; credit: number }>(
    `SELECT COUNT(*) AS count, COALESCE(SUM(CASE WHEN side = 'S' THEN CASE WHEN reversal THEN -amount ELSE amount END END), 0) AS debit,
       COALESCE(SUM(CASE WHEN side = 'H' THEN CASE WHEN reversal THEN -amount ELSE amount END END), 0) AS credit FROM entries WHERE batchId = ? AND clientId = ?`,
    [batchId, clientId],
  )!
  return { batch, rows, ...sums }
}

const fields = {
  date: 'Datum', amount: 'Umsatz', side: 'Soll/Haben', account: 'Konto', contra: 'Gegenkonto', taxKey: 'Steuerschlüssel', doc1: 'Belegfeld 1', doc2: 'Belegfeld 2', dueDate: 'Fälligkeit', text: 'Buchungstext',
  discount: 'Skonto', cost1: 'Kost1', cost2: 'Kost2', quantity: 'Menge', serviceDate: 'Leistungsdatum', vatId: 'USt-IdNr.', country: 'Land', vatRate: 'Steuersatz', currency: 'Währung', fxAmount: 'Betrag in Fremdwährung', fxRate: 'Kurs',
  documentId: 'Beleg', book: 'Bereich', phase: 'Buchungsart',
} as const

export interface HistoryStep {
  at: string
  user: string | null
  action: 'create' | 'update' | 'reverse' | 'commit' | 'delete'
  changes: { field: keyof typeof fields; label: string; before: string | number | null; after: string | number | null }[]
}

/** Who entered, changed, reversed and locked an entry (GoBD, § 146 Abs. 4 AO). */
export function entryHistory(db: Db, clientId: number, id: number): HistoryStep[] {
  const entry = getEntry(db, clientId, id)
  const nameOf = (userId: number | null) => (userId === null ? null : db.value<string>('SELECT name FROM users WHERE id = ?', [userId]))
  const steps: HistoryStep[] = [{ at: entry.createdAt, user: nameOf(entry.createdBy), action: 'create', changes: [] }]
  for (const row of db.all<{ at: string; userId: number | null; action: HistoryStep['action']; data: string | null }>("SELECT at, userId, action, data FROM auditLog WHERE entity = 'entry' AND entityId = ? AND clientId = ? ORDER BY id", [String(id), clientId])) {
    const { before, after } = json<{ before?: EntryRow; after?: EntryRow }>(row.data, {})
    const changes = before && after ? (Object.keys(fields) as (keyof typeof fields)[]).filter((k) => (before[k] ?? null) !== (after[k] ?? null)).map((k) => ({ field: k, label: fields[k], before: before[k] ?? null, after: after[k] ?? null })) : []
    steps.push({ at: row.at, user: nameOf(row.userId), action: row.action, changes })
  }
  if (entry.journalNo !== null) {
    const batch = db.one<Batch>('SELECT * FROM batches WHERE id = ? AND clientId = ?', [entry.batchId, clientId])!
    steps.push({ at: batch.committedAt!, user: nameOf(batch.committedBy), action: 'commit', changes: [] })
  }
  // Steps of the same millisecond keep the only order that is possible.
  const order = ['create', 'update', 'commit', 'reverse']
  return steps.sort((a, b) => a.at.localeCompare(b.at) || order.indexOf(a.action) - order.indexOf(b.action))
}
