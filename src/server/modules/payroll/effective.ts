import { monthDays, type MonthAbsence } from '../../../core/payroll/month.ts'
import type { EmployeeRecord } from '../../../core/payroll/record.ts'
import type { Slip } from '../../../core/payroll/slip.ts'
import type { Counted } from '../../../core/payroll/reports.ts'
import type { Db } from '../../db.ts'
import { readRows } from '../../rows.ts'

export interface PaidSlip extends Counted {
  id: number
  runId: number
  employeeId: number
  month: string
  payMonth: string
}
const select = `SELECT s.id, s.runId, s.employeeId, s.month, s.payMonth, s.data, b.data AS before FROM payslips s JOIN payRuns r ON r.id = s.runId LEFT JOIN payslips b ON b.id = s.replaces`
type Row = Omit<PaidSlip, 'slip' | 'before'> & { data: string; before: string | null }
const parse = ({ data, before, ...row }: Row): PaidSlip => ({ ...row, slip: JSON.parse(data) as Slip, before: before ? (JSON.parse(before) as Slip) : null })

/** Everything paid with the runs of some months, corrections with their difference. */
export const paidIn = (db: Db, clientId: number, from: string, to: string): PaidSlip[] =>
  readRows('Lohnabrechnung', db.all<Row>(`${select} WHERE s.clientId = ? AND r.status = 'locked' AND s.payMonth BETWEEN ? AND ? ORDER BY s.payMonth, s.employeeId, s.month, s.id`, [clientId, from, to]), parse)

/** What counts today for every employee and month: the last locked calculation. */
export function effective(db: Db, clientId: number, from: string, to: string, employeeId: number | null = null): Map<number, Map<string, Slip>> {
  const result = new Map<number, Map<string, Slip>>()
  const rows = db.all<{ id: number; employeeId: number; month: string; data: string }>(
    `SELECT s.id, s.employeeId, s.month, s.data FROM payslips s JOIN payRuns r ON r.id = s.runId
     WHERE s.clientId = $clientId AND r.status = 'locked' AND s.month BETWEEN $from AND $to AND ($employeeId IS NULL OR s.employeeId = $employeeId) ORDER BY s.id`,
    { clientId, from, to, employeeId },
  )
  for (const row of readRows('Lohnabrechnung', rows, (r) => ({ ...r, slip: JSON.parse(r.data) as Slip }))) {
    const months = result.get(row.employeeId) ?? new Map<string, Slip>()
    months.set(row.month, row.slip)
    result.set(row.employeeId, months)
  }
  return result
}

/** The slip with the days of leave and sickness as they are known today: a late sick note rarely changes the pay. */
export function currentDays(e: Pick<EmployeeRecord, 'start' | 'end' | 'week'>, s: Slip, absences: MonthAbsence[]): Slip {
  const d = monthDays(e, s.month, absences)
  return { ...s, days: { ...s.days, vacation: d.vacation, sick: d.sick.workdays, ...(d.states.released ? { released: d.states.released.workdays, releasedPart: d.states.released.calendar / d.paidDates.size } : {}) } }
}
