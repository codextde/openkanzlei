import { z } from 'zod'
import { type DoctorInput, doctorTable } from '../../../../core/industry/health/doctors.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, zId, zMonth } from '../../../module.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { costLines } from '../../costing/lines.ts'
import { costRows } from '../../../../core/costing/bwa.ts'
import { getChart } from '../../ledger/chart.ts'
import { requirePack } from '../store.ts'
import { zRange } from './income.ts'
import { healthSettings } from './settings.ts'

interface DoctorRow {
  id: number
  cost1: string
  name: string
  percent: number
}
const doctorsOf = (db: Db, clientId: number) => db.all<DoctorRow>('SELECT id, cost1, name, percent FROM healthDoctors WHERE clientId = ? ORDER BY name', [clientId])

export function doctorFigures(db: Db, c: Client, fy: FiscalYear, from: string, to: string) {
  const chart = getChart(db, c)
  const work = new Map(db.all<{ doctorId: number; hours: number; cases: number }>('SELECT doctorId, SUM(hours) AS hours, SUM(cases) AS cases FROM healthWork WHERE clientId = ? AND month BETWEEN ? AND ? GROUP BY doctorId', [c.id, from.slice(0, 7), to.slice(0, 7)]).map((w) => [w.doctorId, w]))
  const lines = costLines(db, c.id, fy, from, to).flatMap((l) => {
    const account = chart.get(l.account)
    if (account?.kind === 'revenue' && account.bwa === 'umsatz') return [{ cost1: l.cost1, income: true, amount: -l.amount }]
    return account?.bwa && costRows.includes(account.bwa) ? [{ cost1: l.cost1, income: false, amount: l.amount }] : []
  })
  const { shareBy } = healthSettings(db, c)
  const doctors = doctorsOf(db, c.id).map((d): DoctorInput => ({ ...d, hours: work.get(d.id)?.hours ?? 0, cases: work.get(d.id)?.cases ?? 0 }))
  return { shareBy, ...doctorTable(doctors, lines, shareBy) }
}

function requireDoctor(db: Db, clientId: number, id: number): void {
  if (!db.value('SELECT id FROM healthDoctors WHERE id = ? AND clientId = ?', [id, clientId])) throw new AppError('Diesen Behandler gibt es nicht.')
}

export const doctorApi = {
  healthFigures: client('rewe:read', zRange, (c, i) => {
    requirePack(c.db, c.clientId, 'health')
    return doctorFigures(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), i.from, i.to)
  }),
  healthDoctors: client('rewe:read', {}, (c) => doctorsOf(c.db, c.clientId)),
  /** The cost centre is created when it is new, so that bookings can carry it at once. */
  healthSaveDoctor: client('rewe:write', { id: zId.optional(), name: z.string().trim().min(2).max(80), cost1: z.string().trim().regex(/^[A-Za-z0-9]{1,8}$/, 'Bis zu 8 Ziffern oder Buchstaben.'), percent: z.number().min(0).max(100) }, (c, i) => {
    requirePack(c.db, c.clientId, 'health')
    const { clientId: _, id, ...row } = i as typeof i & { clientId?: number }
    if (id) requireDoctor(c.db, c.clientId, id)
    if (c.db.value('SELECT id FROM healthDoctors WHERE clientId = ? AND cost1 = ? AND id IS NOT ?', [c.clientId, i.cost1, id ?? null])) throw new AppError('Diese Kostenstelle gehört schon zu einem anderen Behandler.', 'cost1')
    c.db.run('INSERT OR IGNORE INTO costCenters (clientId, dimension, nr, name) VALUES (?, 1, ?, ?)', [c.clientId, i.cost1, i.name])
    if (id) c.db.update('healthDoctors', id, row)
    const saved = id ?? c.db.insert('healthDoctors', { clientId: c.clientId, ...row })
    c.audit(id ? 'update' : 'create', 'healthDoctor', saved, row)
    return { id: saved }
  }),
  healthRemoveDoctor: client('rewe:write', { id: zId }, (c, i) => {
    requireDoctor(c.db, c.clientId, i.id)
    c.audit('delete', 'healthDoctor', i.id)
    return c.db.remove('healthDoctors', i.id) > 0
  }),
  healthWork: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    return c.db.all<{ doctorId: number; month: string; hours: number; cases: number }>('SELECT doctorId, month, hours, cases FROM healthWork WHERE clientId = ? AND month BETWEEN ? AND ?', [c.clientId, fy.start.slice(0, 7), fy.end.slice(0, 7)])
  }),
  healthSaveWork: client('rewe:write', { rows: z.array(z.object({ doctorId: zId, month: zMonth, hours: z.number().min(0).max(744), cases: z.number().int().min(0).max(100_000) })).max(400) }, (c, i) => {
    for (const r of i.rows) {
      requireDoctor(c.db, c.clientId, r.doctorId)
      c.db.run('INSERT INTO healthWork (clientId, doctorId, month, hours, cases) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET hours = excluded.hours, cases = excluded.cases', [c.clientId, r.doctorId, r.month, r.hours, r.cases])
    }
    c.audit('save', 'healthWork', null, { rows: i.rows.length })
    return true
  }),
}
