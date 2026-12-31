import { type Db, json } from '../../db.ts'
import { AppError } from '../../module.ts'
import { readRow } from '../../rows.ts'
import type { Outcome } from './figures.ts'
import type { Data, ReturnKind } from './forms/types.ts'
import type { ReturnStatus } from './states.ts'

export interface ReturnRow {
  id: number
  clientId: number
  year: number
  kind: ReturnKind
  /** Only for "Sonstige Erklärung". */
  title: string
  /** Form of its own beside the annual returns; the kind is "other" then. */
  form: string | null
  status: ReturnStatus
  userId: number | null
  due: string | null
  data: string
  note: string | null
  corrected: number
  payable: number | null
  total: number | null
  filedData: string | null
  filedResult: string | null
  filedAt: string | null
  filingId: number | null
  /** The client has said that all receipts are here. */
  collectedAt: string | null
  createdAt: string
  createdBy: number | null
  updatedAt: string
  updatedBy: number | null
}

export const isDone = (row: Pick<ReturnRow, 'status'>): boolean => row.status === 'filed' || row.status === 'assessed'

export const findReturn = (db: Db, clientId: number, year: number, kind: ReturnKind): ReturnRow | null =>
  db.one<ReturnRow>("SELECT * FROM taxReturns WHERE clientId = ? AND year = ? AND kind = ? ORDER BY id LIMIT 1", [clientId, year, kind])

export function getReturn(db: Db, clientId: number, id: number): ReturnRow {
  const row = db.one<ReturnRow>('SELECT * FROM taxReturns WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Steuererklärung gibt es nicht.', undefined, 404)
  return row
}
export const dataOf = (row: Pick<ReturnRow, 'data'>): Data => readRow('Steuererklärung', row, (r) => json<Data>(r.data, {}))
/** The entries as they were handed in; null before that. */
export const filedDataOf = (row: ReturnRow | null): Data | null => (row && isDone(row) && row.filedData ? readRow('Abgegebene Steuererklärung', row, (r) => JSON.parse(r.filedData!) as Data) : null)
export const filedOutcomeOf = (row: ReturnRow | null): Outcome | null => (row && isDone(row) ? readRow('Abgegebene Steuererklärung', row, (r) => json<Outcome | null>(r.filedResult, null)) : null)

export function logReturn(db: Db, returnId: number, action: string, userId: number | null, detail: string | null = null): void {
  db.insert('taxReturnLog', { returnId, at: new Date().toISOString(), userId, action, detail })
}

/** Loss at the end of a year: the assessed one, otherwise what our own return of that year says. */
export function lossAt(db: Db, clientId: number, kind: 'est' | 'kst' | 'gewst', year: number): { amount: number; source: string } | null {
  const row = db.one<{ amount: number; assessed: number }>('SELECT amount, assessed FROM taxLosses WHERE clientId = ? AND kind = ? AND year = ?', [clientId, kind, year])
  if (!row) return null
  return { amount: row.amount, source: `${row.assessed ? 'Verlustfeststellung' : 'Berechnung'} zum 31.12.${year}` }
}
/** Keeps the loss a return ends with; an assessed one is not touched. */
export function rememberLoss(db: Db, clientId: number, kind: 'est' | 'kst' | 'gewst', year: number, amount: number): void {
  if (amount === 0) db.run('DELETE FROM taxLosses WHERE clientId = ? AND kind = ? AND year = ? AND assessed = 0', [clientId, kind, year])
  else db.run('INSERT INTO taxLosses (clientId, kind, year, amount) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET amount = excluded.amount WHERE assessed = 0', [clientId, kind, year, amount])
}

/** Prepayments set for a year; they are credited whether paid or not (§ 36 Abs. 2 Nr. 1 EStG). */
export function prepaidFor(db: Db, clientId: number, tax: 'est' | 'kst' | 'gewst', year: number): { main: number; soli: number; church: number } | null {
  const row = db.one<{ main: number | null; soli: number; church: number; n: number }>("SELECT SUM(main) AS main, SUM(soli) AS soli, SUM(church) AS church, COUNT(*) AS n FROM taxDues WHERE clientId = ? AND tax = ? AND year = ? AND kind = 'prepayment'", [clientId, tax, year])
  if (!row?.n) return null
  return { main: row.main ?? 0, soli: row.soli, church: row.church }
}
