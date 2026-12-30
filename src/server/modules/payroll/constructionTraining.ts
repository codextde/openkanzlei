import type { Cents } from '../../../core/money.ts'
import { type TrainingPlace, trainingPlace, trainingRefund } from '../../../core/payroll/constructionTraining.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { effective } from './effective.ts'
import { nameOf } from './run.ts'
import { employees } from './service.ts'
import { payrollSettings } from './settings.ts'

export interface TrainingRow {
  id: number
  name: string
  office: boolean
  /** Kind of the training or its first day is missing. */
  open: boolean
  from: string
  months: ({ month: string; pay: Cents; refund: Cents } & Pick<TrainingPlace, 'year'>)[]
  pay: Cents
  refund: Cents
}
/** Training pay of a year and what the fund pays back of it. */
export function trainingRefunds(db: Db, client: Client, year: number): { rows: TrainingRow[]; berlin: boolean } {
  const s = payrollSettings(client).construction
  const berlin = s.region.startsWith('berlin')
  if (s.fund !== 'bau' || berlin) return { rows: [], berlin }
  const slips = effective(db, client.id, `${year}-01`, `${year}-12`)
  const rows = employees(db, client.id, { who: 'active', date: `${year}-12-31` }).flatMap((e): TrainingRow[] => {
    const paid = [...(slips.get(e.id) ?? [])].filter(([, slip]) => slip.construction?.staff === 'trainee' && slip.construction.gross > 0).sort(([a], [b]) => a.localeCompare(b))
    if (!paid.length) return []
    const c = e.construction
    const from = c?.trainingFrom ?? e.start
    const office = c?.staff === 'clerk'
    const months = paid.flatMap(([month, slip]) => {
      const at = trainingPlace(from, month)
      const pay = slip.construction!.gross
      return at ? [{ month, year: at.year, pay, refund: c ? trainingRefund(pay, at, office) : 0 }] : []
    })
    return [{ id: e.id, name: nameOf(e), office, open: !c, from, months, pay: months.reduce((n, m) => n + m.pay, 0), refund: months.reduce((n, m) => n + m.refund, 0) }]
  })
  return { rows, berlin }
}
