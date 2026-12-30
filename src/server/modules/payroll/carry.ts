import { z } from 'zod'
import type { Db } from '../../db.ts'
import { writeAudit } from '../../access.ts'
import { zCents, zDate } from '../../module.ts'
import type { Carry } from './compute.ts'
import { employee, recalcFrom } from './service.ts'

const zDays = z.number().int().min(0).max(360)
const branches = <T extends z.ZodNumber>(of: T) => z.object({ kv: of, pv: of, rvAlv: of, alv: of.optional() })
export const zCarry = {
  svDays: zDays, taxRegular: zCents.min(0), taxOnce: zCents.min(0), counted: branches(zCents.min(0)), insured: z.object({ days: branches(zDays), pay: branches(zCents.min(0)) }).optional(),
  pensionTaxFree: zCents.min(0).default(0), pensionSvFree: zCents.min(0).default(0), oldInsurance: zCents.min(0).optional(), support: zCents.min(0).optional(), supported: zCents.min(0).optional(), carTrips: z.number().int().min(0).max(180).default(0), lines: z.record(z.string().max(4), zCents).default({}),
  /** What the old program has not reported to the funds yet: from which day, and with which pay. */
  report: z.object({ from: zDate, pay: zCents.min(0), pension: zCents.min(0).nullable() }).nullable().default(null),
  /** Pay and hours of the year for the accident insurance. `open`: the old program has not handed in a Lohnnachweis for them. */
  accident: z.object({ pay: zCents.min(0), hours: z.number().min(0).max(9999), open: z.boolean().optional() }).nullable().default(null),
}
export type ReportCarry = Partial<Pick<z.output<z.ZodObject<typeof zCarry>>, 'report' | 'accident'>>

/** Figures from the program used before. They count for the year itself and for one-time pay until March of the next. */
export function saveCarry(db: Db, clientId: number, employeeId: number, year: number, data: Carry & ReportCarry, userId: number | null): void {
  employee(db, clientId, employeeId)
  const paid = db.value<string>("SELECT MIN(s.month) FROM payslips s JOIN payRuns r ON r.id = s.runId WHERE s.employeeId = ? AND r.status = 'locked' AND s.month BETWEEN ? AND ?", [employeeId, `${year}-01`, `${year + 1}-03`])
  if (paid) recalcFrom(db, clientId, employeeId, `${paid}-01`, 'Vortragswerte geändert')
  db.run('INSERT INTO payCarry (employeeId, clientId, year, data) VALUES (?, ?, ?, ?) ON CONFLICT (employeeId, year) DO UPDATE SET data = excluded.data', [employeeId, clientId, year, JSON.stringify(data)])
  writeAudit(db, userId, clientId, 'update', 'payCarry', employeeId, { year })
}
