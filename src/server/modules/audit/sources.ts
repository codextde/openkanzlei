import boundaries from '../../../data/pruefgrenzen.json' with { type: 'json' }
import { digitTest, enoughAmounts } from '../../../core/audit/benford.ts'
import { belowLimits, type Book, type CheckKey, duplicates, type Entry, type Finding, largeCash, mixedKeys, negativeCash, numberGaps, roundAmounts, splitInvoices, sundayInvoices, unusualPairs, yearEndEntries } from '../../../core/audit/checks.ts'
import type { AccountKind } from '../../../core/ledger/types.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { amountSets, type CheckResult, digitFinding, pickAmounts, settingsOf } from './analysis.ts'
import type { Analysis, EntryLine, FindingView } from './findings.ts'

/** Books of another program, kept beside the ledger: they are looked at, never booked. */

export interface SourceAccount {
  name: string
  kind?: AccountKind
  cash?: boolean
  bank?: boolean
}
export type SourceRow = Pick<Entry, 'date' | 'amount' | 'side' | 'account' | 'contra' | 'taxKey' | 'doc1' | 'text' | 'phase' | 'reversal'>
export interface NewSource {
  name: string
  supplier: string
  rows: SourceRow[]
  accounts: Record<string, SourceAccount>
  /** Rows that could not be read. */
  skipped: number
}
interface Source {
  id: number
  clientId: number
  name: string
  supplier: string
  start: string
  end: string
  entries: number
  skipped: number
  accounts: string
  checks: string
  createdAt: string
  createdBy: number | null
}

const getSource = (db: Db, clientId: number, id: number): Source => {
  const row = db.one<Source>('SELECT * FROM auditSources WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Daten gibt es nicht.', undefined, 404)
  return row
}
export const listSources = (db: Db, clientId: number) =>
  db.all<Pick<Source, 'id' | 'name' | 'supplier' | 'start' | 'end' | 'entries' | 'skipped' | 'createdAt'> & { by: string | null }>('SELECT s.id, s.name, s.supplier, s.start, s."end", s.entries, s.skipped, s.createdAt, u.name AS "by" FROM auditSources s LEFT JOIN users u ON u.id = s.createdBy WHERE s.clientId = ? ORDER BY s.id DESC', [clientId])

export function sourceBook(db: Db, client: Client, id: number): Book {
  const s = getSource(db, client.id, id)
  const rows = db.all<Omit<SourceRow, 'reversal'> & { n: number; reversal: number }>('SELECT * FROM auditSourceRows WHERE sourceId = ? ORDER BY date, n', [id])
  return bookFrom(rows.map((r) => ({ ...r, id: r.n, reversal: Boolean(r.reversal) })), json<Record<string, SourceAccount>>(s.accounts, {}), s.end, settingsOf(client).floor)
}
function bookFrom(rows: (SourceRow & { id: number })[], accounts: Record<string, SourceAccount>, yearEnd: string, floor: number): Book {
  const of = (nr: string) => accounts[nr]
  return {
    entries: rows.map((r): Entry => ({ ...r, documentId: null, origin: 'manual', createdAt: '', createdBy: null })),
    kind: (nr) => of(nr)?.kind, name: (nr) => of(nr)?.name || nr, isCash: (nr) => of(nr)?.cash === true, isMoney: (nr) => of(nr)?.cash === true || of(nr)?.bank === true, userName: () => '', yearEnd, floor,
  }
}

/** The checks a list of bookings can answer. Times, people and documents are not in it. */
function check(book: Book, client: Client): { findings: Finding[]; checks: CheckResult[] } {
  const { limits } = settingsOf(client)
  const findings: Finding[] = []
  const checks: CheckResult[] = []
  const note = (keys: CheckKey[], found: Finding[], looked = book.entries.length, unit = 'Buchungen') => {
    findings.push(...found)
    if (looked) checks.push(...keys.map((key) => ({ key, looked, unit })))
  }
  let days = 0
  const red: Finding[] = []
  for (const account of new Set(book.entries.flatMap((e) => [e.account, e.contra]).filter(book.isCash))) {
    const byDay = new Map<string, { date: string; balance: number; entryIds: number[] }>()
    let balance = 0
    for (const e of book.entries) {
      if (e.account !== account && e.contra !== account) continue
      balance += ((e.account === account) === (e.side === 'S') ? 1 : -1) * (e.reversal ? -1 : 1) * e.amount
      const day = byDay.get(e.date) ?? { date: e.date, balance, entryIds: [] }
      day.balance = balance
      day.entryIds.push(e.id)
      byDay.set(e.date, day)
    }
    days += byDay.size
    red.push(...negativeCash(book, account, [...byDay.values()]))
  }
  note(['negativeCash'], red, days, 'Kassentage')
  note(['cashLarge'], largeCash(book, boundaries.cashIdentification.amount), days, 'Kassentage')
  note(['duplicate'], duplicates(book))
  note(['gap', 'reused'], numberGaps(book))
  note(['split'], splitInvoices(book, limits))
  note(['limit'], belowLimits(book, limits))
  note(['vatMix'], mixedKeys(book))
  note(['pair'], unusualPairs(book))
  note(['yearEnd'], yearEndEntries(book))
  note(['sunday'], sundayInvoices(book))
  note(['round'], roundAmounts(book))
  let digits = 0
  for (const set of ['purchases', 'sales'] as const) {
    const rows = pickAmounts(book, set)
    const test = digitTest(rows.map((r) => r.amount), 1)
    if (test.n < enoughAmounts) continue
    digits += test.n
    findings.push(...digitFinding(amountSets[set], set, test, rows))
  }
  if (digits) checks.push({ key: 'benford', looked: digits, unit: 'Beträge' })
  return { findings, checks }
}

export function createSource(db: Db, client: Client, s: NewSource, userId: number): number {
  if (!s.rows.length) throw new AppError('In dieser Datei ist keine lesbare Buchung.')
  const dates = s.rows.map((r) => r.date).sort()
  const { findings, checks } = check(bookFrom(s.rows.map((r, n) => ({ ...r, id: n + 1 })).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id), s.accounts, dates.at(-1)!, settingsOf(client).floor), client)
  const now = new Date().toISOString()
  return db.tx(() => {
    const id = db.insert('auditSources', { clientId: client.id, name: s.name, supplier: s.supplier, start: dates[0]!, end: dates.at(-1)!, entries: s.rows.length, skipped: s.skipped, accounts: JSON.stringify(s.accounts), checks: JSON.stringify(checks), createdAt: now, createdBy: userId })
    s.rows.forEach((r, n) => db.run('INSERT INTO auditSourceRows (sourceId, n, date, amount, side, account, contra, taxKey, doc1, text, phase, reversal) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, n + 1, r.date, r.amount, r.side, r.account, r.contra, r.taxKey, r.doc1, r.text, r.phase, Number(r.reversal)]))
    for (const f of findings) db.insert('auditSourceFindings', { sourceId: id, clientId: client.id, kind: f.check, key: f.key, severity: f.severity, title: f.title, reason: f.reason, entryIds: JSON.stringify(f.entryIds.slice(0, 2000)), amount: f.amount })
    return id
  })
}

const rank = { high: 0, medium: 1, low: 2 }
export function getSourceAnalysis(db: Db, clientId: number, id: number): Analysis {
  const s = getSource(db, clientId, id)
  const findings = readRows('Auffälligkeit', db.all<Omit<FindingView, 'entries' | 'gone'> & { entryIds: string }>('SELECT f.id, f.kind, f.key, f.severity, f.title, f.reason, f.amount, f.status, f.note, f.decidedAt, f.entryIds, u.name AS "by" FROM auditSourceFindings f LEFT JOIN users u ON u.id = f.decidedBy WHERE f.sourceId = ? ORDER BY f.id', [id]),
    ({ entryIds, ...f }): FindingView => ({ ...f, gone: false, entries: json<number[]>(entryIds, []).length })).sort((a, b) => rank[a.severity] - rank[b.severity] || b.amount - a.amount)
  const checks = readRow('Datenanalyse', s, (r) => json<CheckResult[]>(r.checks, [])).map((c) => ({ ...c, found: findings.filter((f) => f.kind === c.key).length }))
  return { run: { at: s.createdAt, by: db.value<string>('SELECT name FROM users WHERE id = ?', [s.createdBy]), entries: s.entries, stale: false, checks }, findings }
}

export function sourceLines(db: Db, client: Client, sourceId: number, ids: number[]): EntryLine[] {
  const accounts = json<Record<string, SourceAccount>>(getSource(db, client.id, sourceId).accounts, {})
  return db.all<Omit<EntryLine, 'debitName' | 'creditName'>>("SELECT n AS id, date, CASE side WHEN 'S' THEN account ELSE contra END AS debit, CASE side WHEN 'S' THEN contra ELSE account END AS credit, doc1, text, CASE WHEN reversal THEN -amount ELSE amount END AS amount, NULL AS documentId FROM auditSourceRows WHERE sourceId = ? AND n IN (SELECT value FROM json_each(?)) ORDER BY date, n", [sourceId, JSON.stringify(ids)])
    .map((e) => ({ ...e, debitName: accounts[e.debit]?.name ?? '', creditName: accounts[e.credit]?.name ?? '' }))
}
export function sourceFindingLines(db: Db, client: Client, id: number): EntryLine[] {
  const row = db.one<{ sourceId: number; entryIds: string }>('SELECT sourceId, entryIds FROM auditSourceFindings WHERE id = ? AND clientId = ?', [id, client.id])
  if (!row) throw new AppError('Diese Auffälligkeit gibt es nicht.', undefined, 404)
  return sourceLines(db, client, row.sourceId, json<number[]>(row.entryIds, []))
}
export function removeSource(db: Db, clientId: number, id: number): Source {
  const s = getSource(db, clientId, id)
  db.remove('auditSources', id)
  return s
}
