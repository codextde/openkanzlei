import { type Db, json } from '../../db.ts'
import type { Client } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { getClient } from '../../access.ts'
import type { FiscalYear } from '../clients/index.ts'

/** Things kept per closing that need no table of their own. */
export type ClosingData = Record<string, unknown>

const dataOf = (db: Db, fy: FiscalYear): ClosingData => {
  const row = db.one<{ data: string }>('SELECT data FROM closings WHERE fiscalYearId = ?', [fy.id])
  return row ? readRow(`Angaben zum Abschluss ${fy.name}`, row, (r) => json<ClosingData>(r.data, {})) : {}
}
export function closingData<T>(db: Db, fy: FiscalYear, key: string, fallback: T): T {
  const all = dataOf(db, fy)
  return key in all ? ({ ...fallback, ...(all[key] as object) } as T) : fallback
}
export function saveClosingData(db: Db, fy: FiscalYear, key: string, value: unknown): void {
  const all = dataOf(db, fy)
  const data = JSON.stringify({ ...all, [key]: value })
  db.run('INSERT INTO closings (fiscalYearId, clientId, data, createdAt) VALUES (?, ?, ?, ?) ON CONFLICT (fiscalYearId) DO UPDATE SET data = excluded.data', [fy.id, fy.clientId, data, new Date().toISOString()])
}

export function logClosing(db: Db, fy: FiscalYear, userId: number | null, action: string, reason: string | null = null): void {
  db.insert('closingEvents', { clientId: fy.clientId, fiscalYearId: fy.id, at: new Date().toISOString(), userId, action, reason })
}

export const clientOf = (db: Db, fy: FiscalYear): Client => getClient(db, fy.clientId)
