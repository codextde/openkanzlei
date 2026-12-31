import { periodsAfter, type ReceivedRecord } from '../../../core/legal/xjustizRead.ts'
import type { Db } from '../../db.ts'
import { readRow, readRows } from '../../rows.ts'

export type ReceivedHearing = ReceivedRecord['hearings'][number]
export interface ReceivedRow {
  id: number
  matterId: number
  sender: string
  reference: string | null
  title: string
  area: string
  at: string | null
  urgent: number
  receipt: number
  papers: string
  hearings: string
  documentId: number | null
  servedOn: string | null
}
export interface ReceivedPaper {
  documentId: number
  title: string
  kind: string
}
export interface ReceivedView extends Omit<ReceivedRow, 'matterId' | 'papers' | 'hearings' | 'urgent' | 'receipt'> {
  urgent: boolean
  /** The court waits for an Empfangsbekenntnis. */
  receipt: boolean
  papers: number
  hearings: ReceivedHearing[]
  /** Periods the papers may have started, the likeliest first. */
  periods: string[]
}
const viewOf = ({ matterId: _, ...row }: ReceivedRow): ReceivedView => {
  const papers = readRow('Eingegangene Nachricht', row, (r) => JSON.parse(r.papers) as ReceivedPaper[])
  return { ...row, urgent: Boolean(row.urgent), receipt: Boolean(row.receipt), papers: papers.length, hearings: readRow('Eingegangene Nachricht', row, (r) => JSON.parse(r.hearings) as ReceivedHearing[]), periods: [...new Set(papers.flatMap((p) => periodsAfter(p, row.area, row.sender)))] }
}
export const receivedOf = (db: Db, matterId: number): ReceivedView[] => readRows('Eingang', db.all<ReceivedRow>('SELECT id, matterId, sender, reference, title, area, at, urgent, receipt, papers, hearings, documentId, servedOn FROM legalReceived WHERE matterId = ? ORDER BY id DESC', [matterId]), viewOf)
