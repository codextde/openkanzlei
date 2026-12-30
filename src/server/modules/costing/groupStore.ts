import type { EquityMove } from '../../../core/costing/groupEquity.ts'
import type { CashMove } from '../../../core/costing/groupFlow.ts'
import type { Db } from '../../db.ts'
import { yearEarlier } from './members.ts'

/** What people add to the group report of a year; the figures always come from the books. */
export interface GroupReportData {
  cashMoves: (CashMove & { text: string })[]
  equityMoves: (EquityMove & { text: string })[]
  flags: Record<string, boolean>
  values: Record<string, string>
  tables: Record<string, string[][]>
  /** Edits of library blocks. */
  blocks: Record<string, { title: string; text: string | null; included: boolean }>
  own: { id: string; section: string; title: string; text: string }[]
}
const empty = (): GroupReportData => ({ cashMoves: [], equityMoves: [], flags: {}, values: {}, tables: {}, blocks: {}, own: [] })

const stored = (db: Db, groupId: number, year: string): GroupReportData | null => {
  const data = db.value<string>('SELECT data FROM groupReports WHERE groupId = ? AND year = ?', [groupId, year])
  return data ? { ...empty(), ...(JSON.parse(data) as Partial<GroupReportData>) } : null
}
/** Answers about the year itself; they do not carry over. */
const yearly = ['nachtrag', 'ungesichert', 'freiwillig']
/** A new year starts with last year's answers and texts, but not with its figures. */
export function reportData(db: Db, groupId: number, year: string): GroupReportData {
  const own = stored(db, groupId, year)
  if (own) return own
  const before = stored(db, groupId, yearEarlier(year))
  return before ? { ...empty(), flags: Object.fromEntries(Object.entries(before.flags).filter(([name]) => !yearly.includes(name))), blocks: before.blocks, own: before.own } : empty()
}
export function changeReport(db: Db, groupId: number, year: string, userId: number | null, change: (d: GroupReportData) => void): void {
  db.tx(() => {
    const data = reportData(db, groupId, year)
    change(data)
    db.run(
      'INSERT INTO groupReports (groupId, year, data, updatedAt, updatedBy) VALUES ($groupId, $year, $data, $at, $userId) ON CONFLICT DO UPDATE SET data = excluded.data, updatedAt = excluded.updatedAt, updatedBy = excluded.updatedBy',
      { groupId, year, data: JSON.stringify(data), at: new Date().toISOString(), userId })
  })
}
