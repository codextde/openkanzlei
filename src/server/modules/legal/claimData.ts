import type { ClaimEntry } from '../../../core/legal/claim.ts'
import type { TitleKind } from '../../../core/legal/labels.ts'
import type { LimitationKind, Suspension } from '../../../core/legal/periods.ts'
import type { Db } from '../../db.ts'
import { readRow } from '../../rows.ts'

export interface ClaimRow {
  id: number
  matterId: number
  debtorId: number | null
  title: string
  /** Number in the catalogue of the Mahngerichte. */
  catalogue: number | null
  /** What the claim rests on: "Rechnung 2026-114 vom 12.05.2026". */
  reason: string | null
  creditOrder: 'law' | 'loan'
  limitation: LimitationKind
  limitationFrom: string
  suspensions: string
  /** Mahnbescheid: number at the court, day of service. */
  orderRef: string | null
  orderServed: string | null
  titleKind: TitleKind | null
  titleDate: string | null
  titleRef: string | null
  titleCourt: string | null
  plan: string | null
  status: 'open' | 'paid' | 'stopped'
  createdAt: string
  createdBy: number | null
}
export interface Plan {
  first: string
  monthly: number
}
export const suspensionsOf = (row: Pick<ClaimRow, 'suspensions'>): Suspension[] => readRow('Forderung', row, (r) => JSON.parse(r.suspensions) as Suspension[])
export const claimEntries = (db: Db, claimId: number) => db.all<ClaimEntry>('SELECT id, date, kind, text, amount, interest, rate, interestFrom, credit, costKind FROM legalClaimEntries WHERE claimId = ? ORDER BY date, id', [claimId])
