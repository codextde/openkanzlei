import { z } from 'zod'
import { addDays, addMonths, daysInMonth, diffDays, endOfMonth, formatDate, formatMonth, makeDate, month, today, year } from '../../../core/dates.ts'
import { getClient } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { Failures } from '../../jobs.ts'
import { mailReady } from '../../mail.ts'
import { AppError, type Client, zDate } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { type DocInput, getDoc, getPartner, saveDraft, totalsOf, waiverProblem, zDoc } from './docs.ts'
import { finalize, mailFor, sendDoc } from './finish.ts'

export interface Subscription {
  id: number
  clientId: number
  name: string
  partnerId: number
  template: DocInput
  months: number
  /** Day of the month; the last one in shorter months. */
  day: number
  nextDate: string
  endDate: string | null
  period: 'current' | 'previous' | 'none'
  mode: 'draft' | 'final' | 'send'
  active: number
  lastRun: string | null
  lastError: string | null
}
export const zSubscription = z.object({
  name: z.string().trim().min(1, 'Der Name fehlt').max(120), template: zDoc, months: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(6), z.literal(12)]), nextDate: zDate, endDate: zDate.nullable().default(null),
  period: z.enum(['current', 'previous', 'none']).default('current'), mode: z.enum(['draft', 'final', 'send']).default('draft'), active: z.boolean().default(true),
})

const parse = (row: Omit<Subscription, 'template'> & { template: string }): Subscription => ({ ...row, template: json(row.template, {} as DocInput) })
export const subscriptions = (db: Db, clientId: number): (Subscription & { customer: string; net: number; gross: number })[] =>
  readRows('Wiederkehrende Rechnung', db.all<never>('SELECT s.*, p.name AS customer FROM subscriptions s JOIN partners p ON p.id = s.partnerId WHERE s.clientId = ? ORDER BY s.active DESC, s.nextDate, s.name', [clientId]), (row) => {
    const s = parse(row) as Subscription & { customer: string }
    const { net, gross } = totalsOf({ ...s.template, advances: [], lines: s.template.lines.map((l) => ({ ...l, id: 0, net: 0 })) })
    return { ...s, net, gross }
  })
export function getSubscription(db: Db, clientId: number, id: number): Subscription {
  const row = db.one<never>('SELECT * FROM subscriptions WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese wiederkehrende Rechnung gibt es nicht.')
  return parse(row)
}

export function saveSubscription(db: Db, client: Client, input: z.infer<typeof zSubscription>, id?: number): number {
  if (!input.template.partnerId) throw new AppError('Bitte einen Kunden wählen.', 'partnerId')
  getPartner(db, client.id, input.template.partnerId)
  if (input.template.lines.length === 0) throw new AppError('Es fehlt mindestens eine Position.', 'lines')
  if (input.endDate && input.endDate < input.nextDate) throw new AppError('Das Ende liegt vor der nächsten Rechnung.', 'endDate')
  const row = { name: input.name, partnerId: input.template.partnerId, template: JSON.stringify(input.template), months: input.months, day: Number(input.nextDate.slice(8)), nextDate: input.nextDate, endDate: input.endDate, period: input.period, mode: input.mode, active: input.active, lastError: null }
  if (!id) return db.insert('subscriptions', { ...row, clientId: client.id, createdAt: new Date().toISOString() })
  const old = getSubscription(db, client.id, id)
  db.update('subscriptions', id, { ...row, day: old.nextDate === input.nextDate ? old.day : row.day })
  return id
}

function nextRun(date: string, months: number, day: number): string {
  const first = addMonths(`${date.slice(0, 7)}-01`, months)
  return makeDate(year(first), month(first), Math.min(day, daysInMonth(year(first), month(first))))
}

/** The months an invoice is for: from its date on, or those just past. Whole months when it falls on the first or last day. */
function servicePeriod(s: Pick<Subscription, 'period' | 'months'>, date: string): { from: string; to: string } | null {
  if (s.period === 'none') return null
  const start = date === endOfMonth(date) && s.period === 'previous' ? addMonths(`${date.slice(0, 7)}-01`, 1 - s.months) : s.period === 'previous' ? addMonths(date, -s.months) : date
  return { from: start, to: addDays(addMonths(start, s.months), -1) }
}

/** Writes the invoice that is due and moves the date on. */
export async function runSubscription(db: Db, client: Client, s: Subscription, userId: number | null): Promise<number> {
  const date = s.nextDate
  const span = servicePeriod(s, date)
  const label = span ? (span.from.endsWith('-01') && span.to === endOfMonth(span.to) ? (s.months === 1 ? formatMonth(span.from) : `${formatMonth(span.from)} bis ${formatMonth(span.to)}`) : `${formatDate(span.from)} bis ${formatDate(span.to)}`) : ''
  const fillIn = (text: string | null) => text?.replace(/\{Zeitraum\}/g, label) ?? null
  const term = s.template.dueDate ? Math.max(0, diffDays(s.template.date, s.template.dueDate)) : 14
  const input: DocInput = {
    ...s.template, date, dueDate: addDays(date, term), deliveryDate: span ? null : date, periodStart: span?.from ?? null, periodEnd: span?.to ?? null, intro: fillIn(s.template.intro), closing: fillIn(s.template.closing),
    lines: s.template.lines.map((l) => ({ ...l, name: fillIn(l.name)!, details: fillIn(l.details) })),
  }
  const following = nextRun(date, s.months, s.day)
  const id = db.tx(() => {
    if (getSubscription(db, client.id, s.id).nextDate !== date) throw new AppError('Diese Rechnung wurde gerade schon erstellt.')
    db.update('subscriptions', s.id, { nextDate: following, active: s.endDate && following > s.endDate ? 0 : s.active, lastRun: new Date().toISOString() })
    if (s.lastError) db.run('UPDATE subscriptions SET lastError = NULL WHERE id = ?', [s.id])
    return saveDraft(db, client, input, { kind: 'invoice', subscriptionId: s.id }, userId)
  })
  if (s.mode === 'draft') return id
  try {
    // Nobody looks at this invoice before it goes out. What was chosen for the customer on purpose stays.
    const problem = waiverProblem(db, client, getDoc(db, client.id, id))
    if (problem && input.taxCase !== db.value<string>('SELECT taxCase FROM salesCustomers WHERE partnerId = ?', [input.partnerId])) throw new AppError(`${problem} Die Rechnung bleibt deshalb ein Entwurf. Ändern Sie hier die Umsatzsteuer, oder legen Sie beim Kunden unter „Umsatzsteuer“ fest, dass es so bleibt.`)
    await finalize(db, client, id, userId)
    if (s.mode === 'send') {
      if (!mailReady(db)) throw new AppError('Es ist kein Postausgang eingerichtet. Die Rechnung ist fertig, aber nicht versendet.')
      await sendDoc(db, client, id, mailFor(client, getDoc(db, client.id, id)), userId)
    }
  } catch (error) {
    db.update('subscriptions', s.id, { lastError: `${formatDate(date)}: ${error instanceof Error ? error.message : 'Fehler'}` })
  }
  return id
}

/** Job: every client, every subscription that is due; several times when the program was off for long. */
export async function runDue(db: Db, day = today()): Promise<number> {
  let count = 0
  const failed = new Failures('Abo-Rechnungen')
  for (const { id, clientId } of db.all<{ id: number; clientId: number }>('SELECT s.id, s.clientId FROM subscriptions s JOIN clients c ON c.id = s.clientId WHERE s.active = 1 AND s.nextDate <= ? AND c.archived = 0 ORDER BY s.nextDate, s.id', [day])) {
    try {
      const client = getClient(db, clientId)
      for (let i = 0; i < 24; i++) {
        const s = getSubscription(db, clientId, id)
        if (!s.active || s.nextDate > day) break
        await runSubscription(db, client, s, null)
        count++
      }
    } catch (error) {
      failed.add(clientId, error)
    }
  }
  failed.report(db)
  return count
}
