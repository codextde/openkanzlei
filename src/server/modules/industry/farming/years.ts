import { formatDate, year } from '../../../../core/dates.ts'
import { type FarmYear, planYear, type YearPlan } from '../../../../core/industry/farming/year.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client } from '../../../module.ts'
import { addFiscalYear, fiscalYears } from '../../clients/index.ts'

/** What stands in the way of a change: closed years and entries after it. */
function blockedBy(db: Db, client: Client, plan: YearPlan): string | null {
  if (plan.problem) return plan.problem
  const touched = fiscalYears(db, client.id).filter((y) => y.end >= plan.from)
  const closed = touched.find((y) => y.status === 'closed')
  if (closed) return `${closed.name} ist abgeschlossen.`
  const first = db.value<string>('SELECT MIN(date) FROM entries WHERE clientId = ? AND date >= ?', [client.id, plan.from])
  return first ? `Ab dem ${formatDate(first)} ist schon gebucht. Bitte einen späteren Beginn wählen.` : null
}

export function yearPlan(db: Db, client: Client, target: FarmYear, startYear: number) {
  const years = fiscalYears(db, client.id)
  const plan = planYear(years, target, startYear)
  return { plan, blocked: blockedBy(db, client, plan), years: years.map(({ id, name, start, end, status }) => ({ id, name, start, end, status })) }
}

export function changeYear(db: Db, client: Client, target: FarmYear, startYear: number): YearPlan {
  const { plan, blocked } = yearPlan(db, client, target, startYear)
  if (blocked) throw new AppError(blocked)
  return db.tx(() => {
    db.run('DELETE FROM batches WHERE clientId = ? AND start >= ? AND NOT EXISTS (SELECT 1 FROM entries WHERE batchId = batches.id)', [client.id, plan.from])
    let steps = plan.steps
    for (const fy of fiscalYears(db, client.id).filter((y) => y.end >= plan.from)) {
      const cut = steps.find((s) => s.start === fy.start && s.kind !== 'full')
      if (cut) {
        const name = year(cut.start) === year(cut.end) ? String(year(cut.start)) : `${year(cut.start)}/${String(year(cut.end)).slice(2)}`
        db.update('fiscalYears', fy.id, { end: cut.end, name })
        steps = steps.filter((s) => s !== cut)
        continue
      }
      try {
        db.remove('fiscalYears', fy.id)
      } catch {
        throw new AppError(`Zu ${fy.name} gibt es schon Unterlagen, zum Beispiel eine Planung oder einen Abschluss.`)
      }
    }
    for (const s of steps) addFiscalYear(db, client.id, s.start, s.end)
    return plan
  })
}
