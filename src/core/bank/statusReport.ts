import { XMLParser } from 'fast-xml-parser'

/** pain.002: which payments of a file the bank refused. */
export interface StatusReport {
  /** Id of our own file. */
  messageId: string
  /** One payment, a batch of the file or, with neither, all of it. The first that fits a payment counts. */
  refused: { endToEndId?: string; groupId?: string; reason: string | null }[]
}

type Node = Record<string, any>
const parser = new XMLParser({ removeNSPrefix: true, parseTagValue: false, isArray: (name) => ['OrgnlPmtInfAndSts', 'TxInfAndSts', 'StsRsnInf'].includes(name) })
const reason = (...nodes: (Node | undefined)[]) => (nodes.map((n) => n?.StsRsnInf?.[0]?.Rsn?.Cd).find(Boolean) as string | undefined) ?? null

export const isStatusReport = (xml: string): boolean => /<(\w+:)?CstmrPmtStsRpt/.test(xml)

export function parseStatusReport(xml: string): StatusReport {
  const report = parser.parse(xml).Document?.CstmrPmtStsRpt as Node
  const file = report?.OrgnlGrpInfAndSts as Node | undefined
  const refused: StatusReport['refused'] = []
  for (const group of (report?.OrgnlPmtInfAndSts ?? []) as Node[]) {
    for (const tx of (group.TxInfAndSts ?? []) as Node[]) if (tx.TxSts === 'RJCT') refused.push({ endToEndId: String(tx.OrgnlEndToEndId), reason: reason(tx, group, file) })
    if (group.PmtInfSts === 'RJCT') refused.push({ groupId: String(group.OrgnlPmtInfId), reason: reason(group, file) })
  }
  if (file?.GrpSts === 'RJCT') refused.push({ reason: reason(file) })
  return { messageId: String(file?.OrgnlMsgId ?? ''), refused }
}
