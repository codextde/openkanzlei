import type { MoneyEntry } from '../../../core/legal/money.ts'
import type { Db } from '../../db.ts'

export interface MoneyRow extends MoneyEntry {
  matterId: number
  party: string
  purpose: string
  createdAt: string
  createdBy: number | null
}
export const moneyEntries = (db: Db, matterId: number) => db.all<MoneyRow>('SELECT * FROM legalMoney WHERE matterId = ? ORDER BY date, id', [matterId])
