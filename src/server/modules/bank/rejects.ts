import { reasonText } from '../../../core/bank/returns.ts'
import type { StatusReport } from '../../../core/bank/statusReport.ts'
import type { Db } from '../../db.ts'
import { getPayments } from './payments.ts'
import { noteReject } from './returns.ts'
import { reopenPayments } from './runs.ts'

/** Payments the bank refused go back to the list with the reason. Returns what happened in one sentence. */
export function takeBack(db: Db, clientId: number, report: StatusReport): string {
  const sent = db.all<{ id: number; endToEndId: string | null; groupId: string | null }>("SELECT p.id, p.endToEndId, p.groupId FROM bankPayments p JOIN bankRuns r ON r.id = p.runId WHERE p.clientId = ? AND r.messageId = ? AND p.status = 'exported' AND p.transactionId IS NULL", [clientId, report.messageId])
  const [single, groups] = [Map.groupBy(sent, (p) => p.endToEndId), Map.groupBy(sent, (p) => p.groupId)]
  const refused = new Map<number, string | null>()
  for (const { endToEndId, groupId, reason } of report.refused) {
    const meant = endToEndId !== undefined ? single.get(endToEndId) : groupId !== undefined ? groups.get(groupId) : sent
    for (const { id } of meant ?? []) if (!refused.has(id)) refused.set(id, reason)
  }
  for (const [id, why] of refused) {
    reopenPayments(db, clientId, [id], `Von der Bank abgelehnt: ${reasonText(why)}`, null, true)
    noteReject(db, getPayments(db, clientId, [id])[0]!, why)
  }
  return refused.size === 0 ? 'Die Bank meldet keine abgelehnte Zahlung.' : refused.size === 1 ? 'Eine Zahlung hat die Bank abgelehnt. Sie steht wieder in der Zahlungsliste.' : `${refused.size} Zahlungen hat die Bank abgelehnt. Sie stehen wieder in der Zahlungsliste.`
}
