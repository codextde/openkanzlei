import { addDays } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { Failures } from '../../jobs.ts'
import { fiscalYear, fiscalYearAt } from '../clients/index.ts'
import { onPosted, onRemoved, type PostedEvent } from '../ledger/service.ts'
import { carryForward, closingSettings, hasCarried } from './service.ts'

/** A change in a year whose balances were already carried forward puts it on the list for the next refresh. */
function remember(db: Db, { client, entry }: PostedEvent): void {
  if (!closingSettings(client).autoCarry) return
  if (db.value('SELECT 1 FROM carryQueue WHERE fiscalYearId = ?', [entry.fiscalYearId])) return
  const next = fiscalYearAt(db, client.id, addDays(fiscalYear(db, client.id, entry.fiscalYearId).end, 1))
  if (next?.status === 'open' && hasCarried(db, next)) db.run('INSERT INTO carryQueue (fiscalYearId, clientId) VALUES (?, ?)', [entry.fiscalYearId, client.id])
}
onPosted(remember)
onRemoved(remember)

/** Oldest years first, so that a change runs through all following years. */
export function refreshCarried(db: Db): number {
  let done = 0
  const failed = new Failures('Anfangsbestände des neuen Jahres')
  const next = () => db.one<{ fiscalYearId: number; clientId: number }>('SELECT q.fiscalYearId, q.clientId FROM carryQueue q JOIN fiscalYears f ON f.id = q.fiscalYearId ORDER BY f.start LIMIT 1')
  for (let row = next(); row && done < 1000; row = next(), done++) {
    try {
      carryForward(db, row.clientId, row.fiscalYearId)
    } catch (error) {
      failed.add(row.clientId, error)
    }
    db.run('DELETE FROM carryQueue WHERE fiscalYearId = ?', [row.fiscalYearId])
  }
  failed.report(db)
  return done
}
