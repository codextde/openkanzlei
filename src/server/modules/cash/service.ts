import type { ReceiptTax, TillLine } from '../../../core/cash/export.ts'
import type { SalesCase } from '../../../core/cash/report.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import { AppError } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { type CheckOptions, type CheckResult, runTillChecks } from './checks.ts'
import { type DeviceReport, deviceReport } from './devices.ts'
import type { TillFile } from './archive.ts'

/** The till archive for other modules: closings and single receipts of the exports a client has loaded. Read only; money in cents, times in German time. */
export type { CheckOptions, CheckResult, FindingRow, TillCheck } from './checks.ts'

export interface ArchivedRegister {
  id: number
  name: string
  serial: string
  brand: string
  model: string
  software: string
  /** Days of the first and the last closing. */
  from: string
  to: string
  closings: number
  receipts: number
}
export interface ArchivedClosing {
  id: number
  registerId: number
  register: string
  number: string
  /** Business day. */
  date: string
  createdAt: string
  /** All payments, with the opening stock if the till repeats it. */
  total: number
  /** Change of the drawer. */
  cash: number
  cases: SalesCase[]
  payments: { type: string; name: string; amount: number }[]
  problems: string[]
  receipts: number
}
export interface ArchivedReceipt {
  id: number
  registerId: number
  register: string
  /** Number and business day of the closing. */
  closing: string
  date: string
  /** Internal number, unique within a till. */
  uid: string
  /** Printed number, unique within a closing. */
  number: string
  /** Beleg, AVTraining, AVBestellung … (DSFinV-K annex B); only "Beleg" moves money. */
  type: string
  name: string
  void: boolean
  /** `uid` of the receipt this one takes back. */
  voids: string | null
  start: string
  end: string
  operator: string
  gross: number
  cash: number
  /** Price reductions as a positive amount. */
  discount: number
  taxes: ReceiptTax[]
  payments: { type: string; name: string; amount: number }[]
  /** Table, order or the like. */
  place: string
  note: string
  tseNumber: number | null
  tseCounter: number | null
  tseError: string
}
export interface ReceiptFilter {
  /** Business day of the closing. */
  from?: string
  to?: string
  registerId?: number
  closingId?: number
  /** Beleg, AVTraining … */
  types?: string[]
  /** Receipts that take back another one, or were broken off. */
  voids?: boolean
  /** Part of the number, the operator, the note, the table or the text of a line. */
  search?: string
}

/** Tills with their span and the number of closings and receipts. */
export const tillRegisters = (db: Db, clientId: number): ArchivedRegister[] =>
  db.all<ArchivedRegister>('SELECT g.id, g.name, g.serial, g.brand, g.model, g.software, MIN(c.date) AS "from", MAX(c.date) AS "to", COUNT(*) AS closings, SUM(c.receipts) AS receipts FROM tillRegisters g JOIN tillClosings c ON c.registerId = g.id WHERE g.clientId = ? GROUP BY g.id ORDER BY g.name', [clientId])

/** Closings (Z) by day, oldest first, with their sums per case and payment. */
export function tillClosings(db: Db, clientId: number, span: Pick<ReceiptFilter, 'from' | 'to' | 'registerId'> = {}): ArchivedClosing[] {
  type Row = Omit<ArchivedClosing, 'cases' | 'payments' | 'problems'> & { cases: string; payments: string; problems: string }
  return readRows('Kassenabschluss', db.all<Row>('SELECT c.id, c.registerId, g.name AS register, c.number, c.date, c.createdAt, c.total, c.cash, c.cases, c.payments, c.problems, c.receipts FROM tillClosings c JOIN tillRegisters g ON g.id = c.registerId WHERE c.clientId = $clientId AND ($from IS NULL OR c.date >= $from) AND ($to IS NULL OR c.date <= $to) AND ($registerId IS NULL OR c.registerId = $registerId) ORDER BY c.date, c.createdAt',
    { clientId, from: span.from ?? null, to: span.to ?? null, registerId: span.registerId ?? null }), (c) => ({ ...c, cases: json(c.cases, []), payments: json(c.payments, []), problems: json(c.problems, []) }))
}

type ReceiptRow = Omit<ArchivedReceipt, 'taxes' | 'payments' | 'void'> & { taxes: string; payments: string; void: number }
const table = 'FROM tillReceipts r JOIN tillClosings c ON c.id = r.closingId JOIN tillRegisters g ON g.id = c.registerId'
const fields = 'r.id, c.registerId, g.name AS register, c.number AS closing, c.date, r.uid, r.number, r.type, r.name, r.void, r.voids, r.start, r."end", r.operator, r.gross, r.cash, r.discount, r.taxes, r.payments, r.place, r.note, r.tseNumber, r.tseCounter, r.tseError'
const parse = (r: ReceiptRow): ArchivedReceipt => readRow('Kassenbeleg', r, () => ({ ...r, void: Boolean(r.void), taxes: json(r.taxes, []), payments: json(r.payments, []) }))
function filtered(clientId: number, f: ReceiptFilter): { where: string; params: Record<string, string | number> } {
  const conditions = ['c.clientId = $clientId']
  const params: Record<string, string | number> = { clientId }
  const add = (name: string, value: string | number | undefined, sql: string) => value !== undefined && value !== '' && (conditions.push(sql), (params[name] = value))
  add('from', f.from, 'c.date >= $from')
  add('to', f.to, 'c.date <= $to')
  add('registerId', f.registerId, 'c.registerId = $registerId')
  add('closingId', f.closingId, 'r.closingId = $closingId')
  add('types', f.types && JSON.stringify(f.types), 'r.type IN (SELECT value FROM json_each($types))')
  add('search', f.search && `%${f.search.replace(/[\\%_]/g, '\\$&')}%`, "(r.number LIKE $search ESCAPE '\\' OR r.operator LIKE $search ESCAPE '\\' OR r.note LIKE $search ESCAPE '\\' OR r.place LIKE $search ESCAPE '\\' OR EXISTS (SELECT 1 FROM tillLines l WHERE l.receiptId = r.id AND l.text LIKE $search ESCAPE '\\'))")
  if (f.voids) conditions.push("(r.void = 1 OR r.voids IS NOT NULL OR r.type IN ('AVBelegstorno', 'AVBelegabbruch'))")
  return { where: conditions.join(' AND '), params }
}

/** One page of receipts by time, newest first, with the number and the sum of all that match. */
export function tillReceipts(db: Db, clientId: number, filter: ReceiptFilter = {}, page: { limit?: number; offset?: number } = {}): { rows: ArchivedReceipt[]; count: number; gross: number } {
  const { where, params } = filtered(clientId, filter)
  const { count, gross } = db.one<{ count: number; gross: number | null }>(`SELECT COUNT(*) AS count, SUM(r.gross) AS gross ${table} WHERE ${where}`, params)!
  return { count, gross: gross ?? 0, rows: readRows('Kassenbeleg', db.all<ReceiptRow>(`SELECT ${fields} ${table} WHERE ${where} ORDER BY r.start DESC, r.id DESC LIMIT $limit OFFSET $offset`, { ...params, limit: page.limit ?? 200, offset: page.offset ?? 0 }), parse) }
}

/** Every receipt that matches, one after the other in the order of loading, without holding a whole year in memory. */
export function* eachTillReceipt(db: Db, clientId: number, filter: ReceiptFilter = {}): Generator<ArchivedReceipt> {
  const { where, params } = filtered(clientId, filter)
  for (let after = 0; ; ) {
    const rows = db.all<ReceiptRow>(`SELECT ${fields} ${table} WHERE ${where} AND r.id > $after ORDER BY r.id LIMIT 1000`, { ...params, after })
    yield* readRows('Kassenbeleg', rows, parse)
    if (rows.length < 1000) return
    after = rows.at(-1)!.id
  }
}

/** One receipt; throws when the client has none with this id. */
export function tillReceipt(db: Db, clientId: number, id: number): ArchivedReceipt {
  const row = db.one<ReceiptRow>(`SELECT ${fields} ${table} WHERE r.id = ? AND r.clientId = ?`, [id, clientId])
  if (!row) throw new AppError('Diesen Kassenbeleg gibt es nicht.', undefined, 404)
  return parse(row)
}

/** Lines of some receipts by receipt id: text, quantity, price, rate, business case, discount, struck or not. */
export function tillLines(db: Db, clientId: number, receiptIds: number[]): Map<number, TillLine[]> {
  const rows = db.all<Omit<TillLine, 'void'> & { receiptId: number; void: number }>('SELECT l.* FROM tillLines l JOIN tillReceipts r ON r.id = l.receiptId WHERE r.clientId = ? AND l.receiptId IN (SELECT value FROM json_each(?)) ORDER BY l.receiptId, l.position', [clientId, JSON.stringify(receiptIds)])
  return new Map([...Map.groupBy(rows, (l) => l.receiptId)].map(([id, list]) => [id, list.map(({ text, type, quantity, price, rate, gross, discount, void: struck }) => ({ text, type, quantity, price, rate, gross, discount, void: Boolean(struck) }))]))
}

/** The receipt that another one takes back, and the one that takes it back; null when there is none or it is not loaded. */
export function tillLinks(db: Db, clientId: number, receipt: ArchivedReceipt): { original: ArchivedReceipt | null; takenBackBy: ArchivedReceipt | null } {
  const find = (column: 'uid' | 'voids', uid: string | null) => {
    const row = uid && db.one<ReceiptRow>(`SELECT ${fields} ${table} WHERE r.clientId = ? AND c.registerId = ? AND r.${column} = ? LIMIT 1`, [clientId, receipt.registerId, uid])
    return row ? parse(row) : null
  }
  return { original: find('uid', receipt.voids), takenBackBy: find('voids', receipt.uid) }
}

/** Receipts that take back another one or were broken off, each with the original if it is loaded. */
export const tillVoids = (db: Db, clientId: number, filter: Omit<ReceiptFilter, 'voids'> = {}): { receipt: ArchivedReceipt; original: ArchivedReceipt | null }[] =>
  [...eachTillReceipt(db, clientId, { ...filter, voids: true })].map((receipt) => ({ receipt, original: receipt.voids ? tillLinks(db, clientId, receipt).original : null }))

/** Ready-made checks: gaps, voids, training, unusual hours, zero receipts, discounts, long open receipts, TSE. Empty when nothing is loaded for the span. */
export const tillFindings = (db: Db, clientId: number, options: CheckOptions = {}): CheckResult[] => runTillChecks(db, clientId, options)

export interface ArchivedFile extends Pick<TillFile, 'id' | 'documentId' | 'format' | 'name' | 'start' | 'end' | 'closings' | 'receipts' | 'createdAt'> {
  /** Tills whose closings came with this file. */
  registers: string[]
  problems: string[]
  /** Signatures are still being checked. */
  pending: boolean
  /** Result of the check of a TSE in sentences, null for other files. */
  device: DeviceReport | null
}
/** Loaded files, newest first, with the state of the check of each TSE. */
export const tillFiles = (db: Db, clientId: number): ArchivedFile[] =>
  readRows('Kassendatei', db.all<TillFile>('SELECT * FROM tillFiles WHERE clientId = ? ORDER BY id DESC', [clientId]), (f) => ({ id: f.id, documentId: f.documentId, format: f.format, name: f.name, start: f.start, end: f.end, closings: f.closings, receipts: f.receipts, createdAt: f.createdAt, problems: json(f.problems, []), pending: Boolean(f.pending),
    registers: db.all<{ name: string }>('SELECT DISTINCT g.name FROM tillClosings c JOIN tillRegisters g ON g.id = c.registerId WHERE c.fileId = ? ORDER BY g.name', [f.id]).map((r) => r.name), device: deviceReport(db, f) }))
