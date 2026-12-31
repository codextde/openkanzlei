import { z } from 'zod'
import { addDays, diffDays, endOfMonth, formatDate, formatMonth, type IsoDate } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { CASUAL_DAYS, isCasual, joinJobs, type Span, spanText } from '../../../core/payroll/casual.ts'
import type { Db } from '../../db.ts'
import { AppError, client, zCents, zDate, zId, zMonth } from '../../module.ts'
import { casualRow } from './compute.ts'
import { planInstant } from './notices.ts'
import { nameOf } from './run.ts'
import { addMovement, changes, employee, employees, isLocked, type Movement, movements, recordAt, removeMovement } from './service.ts'

/** Jobs of less than a week are movements with their days: hours and pay stand on the wage type for hourly pay. */
const WAGE = '1010'
const rowsOf = (db: Db, clientId: number, employeeId: number): Movement[] => db.all<Movement>('SELECT * FROM payMovements WHERE clientId = ? AND employeeId = ? AND day IS NOT NULL ORDER BY day', [clientId, employeeId])

export interface CasualJob extends Span {
  employeeId: number
  hours: number
  /** Pay of the job; null: hours times the hourly pay of the record. */
  pay: Cents | null
  cost?: string | null
  text?: string | null
}
/** Stores a job. One that goes over the end of a month becomes two entries: pay and hours follow the days (circular of 21 November 2018, 3.2.2.1). */
export function saveCasualJob(db: Db, clientId: number, job: CasualJob, o: { id?: number | undefined; userId?: number | null } = {}): number {
  const { employeeId, from, to } = job
  const person = employee(db, clientId, employeeId)
  const old = o.id ? rowsOf(db, clientId, employeeId).find((m) => m.id === o.id) : null
  if (o.id && !old) throw new AppError('Diesen Einsatz gibt es nicht.', undefined, 404)
  if (to < from) throw new AppError('Der letzte Tag liegt vor dem ersten.', 'to')
  const history = changes(db, employeeId)
  const e = recordAt(history, to)
  if (!isCasual(e)) throw new AppError(`${nameOf(person)} ist nicht als unständig beschäftigt angelegt.`, 'employeeId')
  if (from < e.start || (e.end && to > e.end)) throw new AppError(`${nameOf(person)} ist ${e.end ? `vom ${formatDate(e.start)} bis ${formatDate(e.end)}` : `erst ab ${formatDate(e.start)}`} gemeldet.`, 'from')
  const others = rowsOf(db, clientId, employeeId).filter((m) => m.id !== o.id).map(casualRow)
  const double = others.find((r) => r.from <= to && r.to >= from)
  if (double) throw new AppError(`Für ${spanText(double)} ist schon ein Einsatz erfasst.`, 'from')
  const whole = joinJobs([...others, { from, to }]).find((j) => j.from <= from && j.to >= to)!
  const length = diffDays(whole.from, whole.to) + 1
  if (length > CASUAL_DAYS) throw new AppError(`${spanText(whole)} sind ${length} Tage am Stück. Unständig ist nur eine Beschäftigung von weniger als einer Woche (§ 27 Abs. 3 Nr. 1 SGB III).`, 'to')
  const days = diffDays(from, to) + 1
  if (job.hours > 24 * days) throw new AppError('So viele Stunden haben diese Tage nicht.', 'hours')
  if (job.pay === null && !e.salary) throw new AppError('Bitte den Lohn eintragen. Einen Stundenlohn gibt es in den Stammdaten nicht.', 'pay')

  return db.tx(() => {
    if (old) removeMovement(db, clientId, { id: old.id })
    const inner = endOfMonth(from) < to ? endOfMonth(from) : null
    const first = inner ? (diffDays(from, inner) + 1) / days : 1
    const [hours, pay] = [Math.round(job.hours * first * 100) / 100, job.pay === null ? null : Math.round(job.pay * first)]
    const add = (day: IsoDate, until: IsoDate, quantity: number, amount: Cents | null) => addMovement(db, clientId, { employeeId, month: day.slice(0, 7), nr: WAGE, day, until, quantity, amount, cost: job.cost, text: job.text, source: 'job', userId: o.userId })
    const id = add(from, inner ?? to, hours, pay)
    if (inner) add(addDays(inner, 1), to, Math.round((job.hours - hours) * 100) / 100, job.pay === null ? null : job.pay - pay!)
    return id
  })
}

const zJob = z.object({ employeeId: zId, from: zDate, to: zDate, hours: z.number().positive('Die Stunden fehlen').max(144), pay: zCents.min(1, 'Der Lohn fehlt').nullable().default(null), cost: z.string().trim().max(36).nullable().default(null), text: z.string().trim().max(80).nullable().default(null) })
export const casualApi = {
  /** People who work by the job, and what they did in a month. */
  casualMonth: client('lohn:read', { month: zMonth }, (c, { month }) => {
    const last = endOfMonth(`${month}-01`)
    const people = employees(c.db, c.clientId, { who: 'active', date: last }).filter((e) => isCasual(e) && e.start <= last && (!e.end || e.end >= `${month}-01`))
    return {
      people: people.map((e) => ({ id: e.id, number: e.number, name: nameOf(e), rate: e.salary, personGroup: e.personGroup })),
      jobs: movements(c.db, c.clientId, month).filter((m) => m.day).sort((a, b) => a.day!.localeCompare(b.day!) || a.id - b.id)
        .map((m) => ({ id: m.id, employeeId: m.employeeId, from: m.day!, to: m.until ?? m.day!, hours: m.quantity ?? 0, pay: m.amount, cost: m.cost, text: m.text })),
    }
  }),
  saveCasualJob: client('lohn:write', { month: zMonth, id: zId.optional(), job: zJob }, (c, { month, id, job }) => {
    if (!job.from.startsWith(month)) throw new AppError(`Der erste Tag liegt nicht im ${formatMonth(month)}. Bitte oben den Monat wechseln.`, 'from')
    const next = job.to.slice(0, 7)
    if (next !== month && isLocked(c.db, c.clientId, next)) throw new AppError(`${formatMonth(next)} ist schon festgeschrieben. Bitte die Tage in jedem Monat einzeln erfassen.`, 'to')
    const saved = saveCasualJob(c.db, c.clientId, job, { id, userId: c.user.id })
    // The Sofortmeldung is due with the work.
    planInstant(c.db, c.client)
    return { id: saved, parts: next === month ? 1 : 2 }
  }),
}
