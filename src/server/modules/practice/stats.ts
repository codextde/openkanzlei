import { z } from 'zod'
import { addDays, addMonths, endOfMonth, pad, today } from '../../../core/dates.ts'
import { allocate, round, sum } from '../../../core/money.ts'
import { computeLine, hectaresOf, type PlannedService, yearlyBooks } from '../../../core/practice/fee.ts'
import { type Absence, workMinutes } from '../../../core/practice/schedule.ts'
import { isWorkday } from '../../../core/tax/deadlines.ts'
import { atSite, getClient, visibleClients } from '../../access.ts'
import type { Db } from '../../db.ts'
import { firm } from '../../module.ts'
import { berlinDay } from '../../rows.ts'
import { type EngagementRow, engagementSql, type EngagementView } from './engagements.ts'
import { autoValue, orderedOf, servicesOf, wipSql } from './feeData.ts'
import { openSql } from './fees.ts'
import { engagementKinds, monthlyKinds } from './kinds.ts'
import { placeOf } from './place.ts'
import { inSight, seen } from './rights.ts'
import { profileOf } from './times.ts'
import { figures } from './values.ts'

/** What an engagement should bring over its whole term. */
export function expectedFee(db: Db, e: EngagementRow): number {
  const start = e.start ?? `${e.year}-01-01`
  const due = e.due ?? `${e.year}-12-31`
  const months = Math.max(1, (Number(due.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(due.slice(5, 7)) - Number(start.slice(5, 7)) + 1)
  if (e.billing === 'none') return 0
  if (e.billing === 'flat') return e.fee ?? 0
  if (e.billing === 'monthly') return (e.fee ?? 0) * months
  if (e.billing === 'hours') return round((e.budgetMinutes * (e.hourlyRate ?? 0)) / 60)
  const client = getClient(db, e.clientId)
  const known = figures(db, e.clientId, e.year)
  const ordered = orderedOf(e)
  const services = servicesOf(db, e, client)
  const fee = (s: PlannedService, period: string | null) => computeLine({ kind: 'stbvv', service: s.service, text: '', value: s.value ?? autoValue(s.service, known, ordered, period), rate: s.rate, hectares: s.hectares ?? hectaresOf(s.service, known), quantity: s.quantity, ordered, period }).amount
  if (!monthlyKinds.includes(e.kind)) return sum(services.map((s) => fee(s, null)))
  const periods = Array.from({ length: months }, (_, m) => addMonths(`${start.slice(0, 7)}-01`, m).slice(0, 7))
  return sum(services.flatMap((s) => (yearlyBooks.includes(s.service) ? [fee(s, null)] : periods.map((period) => fee(s, period)))))
}

const shares = <K>(rows: { key: K; amount: number }[]) => {
  const map = new Map<K, number>()
  for (const { key, amount } of rows) map.set(key, (map.get(key) ?? 0) + amount)
  return map
}

export const statsApi = {
  firmStats: firm('kanzlei:commit', { year: z.number().int().min(2000).max(2100) }, (c, i) => {
    const db = c.db
    const visible = new Set(visibleClients(db, c.user, 'kanzlei:read'))
    const from = `${i.year}-01-01`
    const to = `${i.year}-12-31`
    // Advances are no income of their own: the final invoice carries the whole fee.
    const invoices = db.all<{ id: number; clientId: number; date: string; net: number; userId: number | null }>("SELECT id, clientId, date, net, createdBy AS userId FROM feeInvoices WHERE status = 'issued' AND kind <> 'advance' AND date >= ? AND date <= ?", [`${i.year - 1}-01-01`, to]).filter((r) => visible.has(r.clientId))
    const current = invoices.filter((r) => r.date >= from)
    const lines = db.all<{ invoiceId: number; amount: number; kind: keyof typeof engagementKinds | null; userId: number | null }>('SELECT l.invoiceId, l.amount, e.kind, e.userId FROM feeLines l LEFT JOIN engagements e ON e.id = l.engagementId WHERE l.invoiceId IN (SELECT value FROM json_each(?))', [JSON.stringify(current.map((r) => r.id))])
    const times = db.all<{ userId: number; clientId: number | null; minutes: number; billable: number; cost: number }>('SELECT userId, clientId, minutes, billable, cost FROM workTimes WHERE date >= ? AND date <= ?', [from, to])
    const staff = db.all<{ id: number; name: string }>(`SELECT id, name FROM users WHERE kind = 'staff' AND active = 1 AND ${atSite(c.user)} ORDER BY name`)

    // Fees go to people by the hours behind the invoice, otherwise to who is responsible.
    const byInvoice = Map.groupBy(db.all<{ invoiceId: number; userId: number; minutes: number }>('SELECT invoiceId, userId, SUM(minutes) AS minutes FROM workTimes WHERE invoiceId IS NOT NULL GROUP BY invoiceId, userId'), (t) => t.invoiceId)
    const perLine = Map.groupBy(lines, (l) => l.invoiceId)
    const person = shares(current.flatMap((r) => {
      const worked = byInvoice.get(r.id)
      if (worked) return allocate(r.net, worked.map((w) => w.minutes)).map((amount, n) => ({ key: worked[n]!.userId as number | null, amount }))
      const own = (perLine.get(r.id) ?? []).filter((l) => l.userId !== null)
      return own.length && r.net ? allocate(r.net, own.map((l) => Math.abs(l.amount))).map((amount, n) => ({ key: own[n]!.userId, amount })) : [{ key: r.userId, amount: r.net }]
    }))
    const end = to < today() ? to : today()
    const place = placeOf(db, null)
    const people = staff.map((u) => {
      const own = times.filter((t) => t.userId === u.id)
      const profile = profileOf(db, u.id)
      const { plan, absent } = workMinutes(from, end, profile.week, (d) => !isWorkday(d, place), db.all<Absence>('SELECT start, "end", half FROM staffAbsences WHERE userId = ?', [u.id]))
      const first = db.value<string>('SELECT MIN(date) FROM workTimes WHERE userId = ? AND date >= ?', [u.id, from])
      // Who starts recording in November is not measured against the whole year.
      const measured = first && first > addDays(from, 31) ? workMinutes(first, end, profile.week, (d) => !isWorkday(d, place), []).plan : plan - absent
      const recorded = sum(own.map((t) => t.minutes))
      const billable = sum(own.filter((t) => t.billable).map((t) => t.minutes))
      return { ...u, recorded, billable, available: measured, target: profile.target, fees: person.get(u.id) ?? 0, cost: round(sum(own.map((t) => (t.minutes * t.cost) / 60))) }
    })

    const unbilled = new Map(db.all<{ clientId: number; value: number }>(`SELECT w.clientId, CAST(ROUND(SUM(w.minutes * w.rate / 60.0)) AS INTEGER) AS value FROM workTimes w LEFT JOIN engagements e ON e.id = w.engagementId WHERE w.clientId IS NOT NULL AND ${wipSql} GROUP BY w.clientId`).map((r) => [r.clientId, r.value]))
    const feeOf = shares(current.map((r) => ({ key: r.clientId, amount: r.net })))
    const clients = db.all<{ id: number; number: number; name: string }>('SELECT id, number, name FROM clients ORDER BY number').filter((r) => visible.has(r.id)).flatMap((r) => {
      const own = times.filter((t) => t.clientId === r.id)
      const net = feeOf.get(r.id) ?? 0
      const minutes = sum(own.map((t) => t.minutes))
      if (!net && !minutes) return []
      const cost = round(sum(own.map((t) => (t.minutes * t.cost) / 60)))
      const wip = unbilled.get(r.id) ?? 0
      return [{ ...r, net, minutes, cost, margin: net - cost, perHour: minutes ? round((net * 60) / minutes) : null, wip }]
    })

    const open = db.all<{ clientId: number; due: string; open: number }>(`SELECT i.clientId, i.due, ${openSql} AS open FROM feeInvoices i WHERE i.status = 'issued' AND i.kind <> 'credit' AND open > 0`).filter((r) => visible.has(r.clientId))
    const now = today()
    const within = (a: number, b: number) => sum(open.filter((r) => r.due < addDays(now, -a) && r.due >= addDays(now, -b)).map((r) => r.open))
    // What was entered after its day says nothing about how well the book is kept.
    const deadlines = db.one<{ met: number; late: number; missed: number }>(
      `SELECT COALESCE(SUM(status IN ('done','check') AND ${berlinDay('doneAt')} <= due), 0) AS met, COALESCE(SUM(status IN ('done','check') AND ${berlinDay('doneAt')} > due), 0) AS late, COALESCE(SUM(status = 'open' AND due < $now), 0) AS missed
       FROM deadlines WHERE ${inSight('clientId', 'userId, createdBy')} AND due >= $from AND due <= $end AND ${berlinDay('createdAt')} <= due`, { from, end, now, seen: seen(c) })!

    const engagements = db.all<EngagementView>(`${engagementSql} WHERE e.year = ?`, [i.year]).filter((e) => visible.has(e.clientId))
    const expected = engagements.map((e) => ({ kind: e.kind, expected: expectedFee(db, e), billed: e.billed }))
    const series = (year: number) => Array.from({ length: 12 }, (_, m) => sum(invoices.filter((r) => r.date.startsWith(`${year}-${pad(m + 1)}`)).map((r) => r.net)))
    return {
      months: series(i.year), before: series(i.year - 1), net: sum(current.map((r) => r.net)),
      netBefore: sum(invoices.filter((r) => r.date < from && r.date <= (to < now ? `${i.year - 1}-12-31` : addMonths(now, -12))).map((r) => r.net)),
      kinds: [...shares(lines.map((l) => ({ key: l.kind ? engagementKinds[l.kind] : 'Auslagen und Sonstiges', amount: l.amount })))].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value),
      people, clients, deadlines,
      open: { total: sum(open.map((r) => r.open)), notDue: sum(open.filter((r) => r.due >= now).map((r) => r.open)), to30: within(0, 30), to60: within(30, 60), older: sum(open.filter((r) => r.due < addDays(now, -60)).map((r) => r.open)) },
      wip: sum(clients.map((r) => r.wip)),
      forecast: (Object.keys(engagementKinds) as (keyof typeof engagementKinds)[]).map((kind) => ({ kind: engagementKinds[kind], count: expected.filter((e) => e.kind === kind).length, expected: sum(expected.filter((e) => e.kind === kind).map((e) => e.expected)), billed: sum(expected.filter((e) => e.kind === kind).map((e) => e.billed)) })).filter((k) => k.count > 0),
      through: endOfMonth(end),
    }
  }),
  /** Work done and not billed, oldest first. */
  workInProgress: firm('kanzlei:read', {}, (c) => {
    const visible = new Set(visibleClients(c.db, c.user, 'kanzlei:read'))
    return c.db
      .all<{ clientId: number; name: string; number: number; engagementId: number | null; title: string | null; minutes: number; value: number; oldest: string; billing: string | null }>(
        `SELECT w.clientId, c.name, c.number, w.engagementId, e.title, e.billing, SUM(w.minutes) AS minutes, CAST(ROUND(SUM(w.minutes * w.rate / 60.0)) AS INTEGER) AS value, MIN(w.date) AS oldest
         FROM workTimes w JOIN clients c ON c.id = w.clientId LEFT JOIN engagements e ON e.id = w.engagementId WHERE ${wipSql} GROUP BY w.clientId, w.engagementId ORDER BY oldest`)
      .filter((r) => visible.has(r.clientId))
  }),
}
