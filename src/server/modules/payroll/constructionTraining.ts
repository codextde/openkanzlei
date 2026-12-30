import type { Cents } from '../../../core/money.ts'
import { type TrainingMonth, trainingRefund, type TrainingScheme, trainingScheme } from '../../../core/payroll/constructionTraining.ts'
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
  months: TrainingMonth[]
  pay: Cents
  refund: Cents
}
/** Training pay of a year and what the fund pays back of it. */
export function trainingRefunds(db: Db, client: Client, year: number): { rows: TrainingRow[]; scheme: Pick<TrainingScheme, 'law' | 'text' | 'extra'> | null } {
  const s = payrollSettings(client).construction
  const scheme = trainingScheme(s.fund, s.region)
  if (!scheme) return { rows: [], scheme }
  // A training year reaches back into the year before.
  const slips = effective(db, client.id, `${year - 1}-01`, `${year}-12`)
  const rows = employees(db, client.id, { who: 'active', date: `${year}-12-31` }).flatMap((e): TrainingRow[] => {
    const paid = [...(slips.get(e.id) ?? [])].filter(([, slip]) => slip.construction?.staff === 'trainee' && slip.construction.gross > 0).sort(([a], [b]) => a.localeCompare(b))
    const c = e.construction
    const from = c?.trainingFrom ?? e.start
    const office = c?.staff === 'clerk'
    const months = trainingRefund(scheme, from, office, paid.map(([month, slip]) => ({ month, pay: slip.construction!.gross, agreed: e.salary }))).filter((m) => m.at.startsWith(`${year}-`)).map((m) => (c ? m : { ...m, refund: 0 }))
    if (!months.length) return []
    return [{ id: e.id, name: nameOf(e), office, open: !c, from, months, pay: months.reduce((n, m) => n + m.pay, 0), refund: months.reduce((n, m) => n + m.refund, 0) }]
  })
  return { rows, scheme: { law: scheme.law, text: scheme.text, extra: scheme.extra } }
}
