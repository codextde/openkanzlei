import { XMLParser } from 'fast-xml-parser'
import { reasonText } from '../../../core/bank/returns.ts'
import type { Db } from '../../db.ts'
import { getPayments } from './payments.ts'
import { noteReject } from './returns.ts'
import { reopenPayments } from './runs.ts'

type Node = Record<string, any>
const parser = new XMLParser({ removeNSPrefix: true, parseTagValue: false, isArray: (name) => ['OrgnlPmtInfAndSts', 'TxInfAndSts', 'StsRsnInf'].includes(name) })
const reason = (...nodes: (Node | undefined)[]) => (nodes.map((n) => n?.StsRsnInf?.[0]?.Rsn?.Cd).find(Boolean) as string | undefined) ?? null

/** pain.002: payments the bank refused go back to the list with the reason. Returns what happened in one sentence. */
export function readStatusReport(db: Db, clientId: number, xml: string): string {
  const report = parser.parse(xml).Document?.CstmrPmtStsRpt as Node
  const file = report?.OrgnlGrpInfAndSts as Node | undefined
  const refused = new Map<number, string | null>()
  const add = (where: string, params: (string | number)[], why: string | null) => {
    for (const row of db.all<{ id: number }>(`SELECT p.id FROM bankPayments p JOIN bankRuns r ON r.id = p.runId WHERE p.clientId = ? AND r.messageId = ? AND p.status = 'exported' AND p.transactionId IS NULL ${where}`, [clientId, file?.OrgnlMsgId ?? '', ...params])) if (!refused.has(row.id)) refused.set(row.id, why)
  }
  for (const group of (report?.OrgnlPmtInfAndSts ?? []) as Node[]) {
    for (const tx of (group.TxInfAndSts ?? []) as Node[]) if (tx.TxSts === 'RJCT') add('AND p.endToEndId = ?', [tx.OrgnlEndToEndId], reason(tx, group, file))
    if (group.PmtInfSts === 'RJCT') add('AND p.groupId = ?', [group.OrgnlPmtInfId], reason(group, file))
  }
  if (file?.GrpSts === 'RJCT') add('', [], reason(file))
  for (const [id, why] of refused) {
    reopenPayments(db, clientId, [id], `Von der Bank abgelehnt: ${reasonText(why)}`)
    noteReject(db, getPayments(db, clientId, [id])[0]!, why)
  }
  return refused.size === 0 ? 'Die Bank meldet keine abgelehnte Zahlung.' : refused.size === 1 ? 'Eine Zahlung hat die Bank abgelehnt. Sie steht wieder in der Zahlungsliste.' : `${refused.size} Zahlungen hat die Bank abgelehnt. Sie stehen wieder in der Zahlungsliste.`
}
