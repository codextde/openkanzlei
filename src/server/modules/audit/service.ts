import type { Purpose } from '../../../core/audit/programme.ts'
import { type Db, json } from '../../db.ts'
import type { FiscalYear } from '../clients/index.ts'

/** Kind of the audit kept for a year; null without one. */
export function auditPurpose(db: Db, fy: FiscalYear): Purpose | null {
  const plan = db.value<string>('SELECT plan FROM auditFiles WHERE fiscalYearId = ? AND clientId = ?', [fy.id, fy.clientId])
  return plan ? json<{ purpose: Purpose }>(plan, { purpose: 'internal' }).purpose : null
}
