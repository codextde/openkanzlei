import { z } from 'zod'
import { addMonths, endOfMonth, today } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import { type Absence, spreadBudget, workMinutes } from '../../../core/practice/schedule.ts'
import { isWorkday } from '../../../core/tax/deadlines.ts'
import { firm, zMonth } from '../../module.ts'
import type { EngagementRow } from './engagements.ts'
import { type EngagementKind, monthlyKinds } from './kinds.ts'
import { placeOf } from './place.ts'
import { inSight, seen } from './rights.ts'
import { atSite } from '../../access.ts'
import { staffPlan, whereabouts } from './staff.ts'
import { profileOf } from './times.ts'

type Planned = Pick<EngagementRow, 'id' | 'title' | 'year' | 'kind' | 'userId' | 'start' | 'due' | 'budgetMinutes'> & { minutes: number; clientName: string }

/** Bookkeeping and payroll need their share every month; of other work what is left goes evenly into the months up to the due date, late work into this one. */
export function sharesOf(e: Planned, now: string): [month: string, minutes: number][] {
  const start = e.start && e.start > now ? e.start : now
  const shares = monthlyKinds.includes(e.kind) ? spreadBudget(e.budgetMinutes, e.start ?? `${e.year}-01-01`, e.due!) : spreadBudget(Math.max(0, e.budgetMinutes - e.minutes), start, e.due! < start ? start : e.due!)
  return [...shares].filter(([m]) => m >= start.slice(0, 7))
}

export const capacityApi = {
  /** Working time against planned work, per person and month. */
  capacity: firm('kanzlei:read', { from: zMonth, months: z.number().int().min(1).max(12).default(6) }, (c, i) => {
    const db = c.db
    const place = placeOf(db, null)
    const now = today()
    const months = Array.from({ length: i.months }, (_, n) => addMonths(`${i.from}-01`, n).slice(0, 7))
    const work = db.all<Planned>(
      `SELECT e.id, e.title, e.year, e.kind, e.userId, e.start, e.due, e.budgetMinutes, c.name AS clientName, (SELECT COALESCE(SUM(minutes), 0) FROM workTimes WHERE engagementId = e.id) AS minutes
       FROM engagements e JOIN clients c ON c.id = e.clientId WHERE ${inSight('e.clientId')} AND e.status <> 'done' AND e.budgetMinutes > 0 AND e.due IS NOT NULL ORDER BY e.due`, { seen: seen(c) })
    const people = db.all<{ id: number; name: string }>(`SELECT id, name FROM users WHERE kind = 'staff' AND active = 1 AND ${atSite(c.user)} ORDER BY name`).map((u) => {
      const profile = profileOf(db, u.id)
      const { skills } = staffPlan(db, u.id)
      const absences = db.all<Absence>('SELECT start, "end", half FROM staffAbsences WHERE userId = ?', [u.id])
      const courses = db.all<{ date: string; minutes: number }>('SELECT date, minutes FROM staffTrainings WHERE userId = ? AND date >= ? AND date <= ?', [u.id, `${months[0]}-01`, endOfMonth(`${months.at(-1)}-01`)])
      const days = whereabouts(db, u.id, `${months[0]}-01`, endOfMonth(`${months.at(-1)}-01`))
      const planned = new Map<string, number>()
      const own = work.filter((e) => e.userId === u.id)
      for (const e of own) for (const [m, minutes] of sharesOf(e, now)) planned.set(m, (planned.get(m) ?? 0) + minutes)
      return {
        ...u, skills,
        /** Work given to somebody who does not do this kind of work. */
        unfit: skills.length ? own.filter((e) => !skills.includes(e.kind)).map(({ id, title, clientName }) => ({ id, title, clientName })) : [],
        months: months.map((m) => {
          const { plan, absent } = workMinutes(`${m}-01`, endOfMonth(`${m}-01`), profile.week, (d) => !isWorkday(d, place), absences)
          // A course on a day off, or on one already entered as absent, takes no working time.
          const training = sum(courses.filter((t) => t.date.startsWith(m) && ['office', 'home'].includes(days.get(t.date) ?? '')).map((t) => t.minutes))
          return { month: m, available: Math.max(0, Math.round(((plan - absent - training) * profile.target) / 100)), absent, training, home: [...days].filter(([d, p]) => d.startsWith(m) && p === 'home').length, planned: planned.get(m) ?? 0 }
        }),
      }
    })
    const load = (id: number) => { const p = people.find((x) => x.id === id)!; return sum(p.months.map((m) => m.planned)) / Math.max(1, sum(p.months.map((m) => m.available))) }
    const suits = (kind: EngagementKind) => people.filter((p) => p.skills.includes(kind)).sort((a, b) => load(a.id) - load(b.id)).map(({ id, name }) => ({ id, name }))
    return { people, unassigned: work.filter((e) => e.userId === null).map((e) => ({ id: e.id, title: e.title, clientName: e.clientName, due: e.due, minutes: sum(sharesOf(e, now).map(([, m]) => m)), suits: suits(e.kind) })) }
  }),
}
