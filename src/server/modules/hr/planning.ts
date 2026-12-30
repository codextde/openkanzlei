import { z } from 'zod'
import { endOfMonth, makeDate, today, year as yearOf } from '../../../core/dates.ts'
import { fteOf, monthlyPay, plannedCost, type Post } from '../../../core/hr/planning.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../module.ts'
import { clientSetting, saveClientSetting } from '../clients/index.ts'
import { fullWeek as payrollWeek } from '../payroll/fullWeek.ts'
import { type Employee, employee, employees, monthlyCosts } from '../payroll/service.ts'
import { fullName, profileOf, saveProfile } from './people.ts'

export interface Position extends Post {
  id: number
  title: string
  department: string | null
  managerId: number | null
  note: string | null
}
export const positions = (db: Db, clientId: number): Position[] => db.all<Position>('SELECT id, title, department, managerId, fte, salary, salaries, extra, start, "end", note FROM hrPositions WHERE clientId = ? ORDER BY department, title, id', [clientId])
/** Hours of a full-time week: as entered here, otherwise what payroll takes for it. */
const fullWeek = (db: Db, c: Client): number => clientSetting<{ hours: number | null }>(c, 'hrPlan', { hours: null }).hours ?? payrollWeek(db, c)

const monthsOf = (year: number) => Array.from({ length: 12 }, (_, m) => `${year}-${String(m + 1).padStart(2, '0')}`)
interface PersonCost {
  id: number
  name: string
  jobTitle: string | null
  fte: number
  positionId: number | null
  end: string | null
  /** Cost for one euro of gross. */
  rate: number
  /** Locked months from payroll. */
  actual: number
  /** Locked months and the rest of the year at today's pay. */
  forecast: number
}

/** Cost of a year for everybody: what payroll has locked, then today's pay with the person's own share on top. */
export function peopleCost(db: Db, c: Client, year: number): { people: PersonCost[]; last: string | null; extra: number | null } {
  const rows = monthlyCosts(db, c.id, year)
  const last = rows.at(-1)?.month ?? null
  const known = rows.length ? rows : monthlyCosts(db, c.id, year - 1)
  const share = (list: { gross: number; cost: number }[]) => {
    const [gross, cost] = [list.reduce((n, r) => n + r.gross, 0), list.reduce((n, r) => n + r.cost, 0)]
    return gross > 0 ? cost / gross : null
  }
  const everybody = share(known)
  const day = makeDate(year, 12, 31) < today() ? makeDate(year, 12, 31) : makeDate(year, 1, 1) > today() ? makeDate(year, 1, 1) : today()
  const mine = Map.groupBy(known, (r) => r.employeeId)
  const here = employees(db, c.id, { who: 'staff', date: day }).filter((e) => e.start <= makeDate(year, 12, 31) && (!e.end || e.end >= makeDate(year, 1, 1)))
  const full = fullWeek(db, c)
  const people = here.map((e): PersonCost => {
    const own = rows.filter((r) => r.employeeId === e.id)
    const actual = own.reduce((n, r) => n + r.cost, 0)
    const rate = share(mine.get(e.id) ?? []) ?? everybody ?? 1.21
    const open = monthsOf(year).filter((m) => (!last || m > last) && endOfMonth(`${m}-01`) >= e.start && (!e.end || e.end >= `${m}-01`))
    return { id: e.id, name: fullName(e), jobTitle: e.jobTitle, fte: employed(e, day) ? fteOf(e.week, full) : 0, positionId: profileOf(db, e.id).positionId, end: e.end, rate, actual, forecast: actual + Math.round(open.length * monthlyPay(e) * rate) }
  })
  return { people, last, extra: everybody === null ? null : Math.round((everybody - 1) * 1000) / 10 }
}
const employed = (e: Employee, day: string) => e.start <= day && (!e.end || e.end >= day)

const active = (p: Position, year: number) => (!p.start || yearOf(p.start) <= year) && (!p.end || yearOf(p.end) >= year)
/** A manager may not end up below somebody who reports to him. */
function requireManager(db: Db, clientId: number, employeeId: number, managerId: number | null): void {
  for (let at = managerId, steps = 0; at !== null && steps < 200; at = profileOf(db, at).managerId, steps++) {
    employee(db, clientId, at)
    if (at === employeeId) throw new AppError('Das ergäbe einen Kreis: Diese Person berichtet schon an die andere.', 'managerId')
  }
}
const requirePosition = (db: Db, clientId: number, id: number) => {
  if (!db.value('SELECT 1 FROM hrPositions WHERE id = ? AND clientId = ?', [id, clientId])) throw new AppError('Diese Stelle gibt es nicht.', undefined, 404)
}

/** One position for every job title in use, with today's people, hours and pay as the plan. */
export function startPlan(db: Db, c: Client, userId: number | null): number {
  const { people, extra } = peopleCost(db, c, yearOf(today()))
  const rates = new Map(people.map((p) => [p.id, p.rate]))
  const open = employees(db, c.id).filter((e) => !profileOf(db, e.id).positionId)
  const groups = Map.groupBy(open, (e) => JSON.stringify([e.jobTitle ?? 'Ohne Tätigkeit', e.department]))
  const full = fullWeek(db, c)
  for (const [key, list] of groups) {
    const [title, department] = JSON.parse(key) as [string, string | null]
    const fte = Math.round(list.reduce((n, e) => n + fteOf(e.week, full), 0) * 100) / 100 || 1
    const pay = list.reduce((n, e) => n + monthlyPay(e), 0)
    const cost = list.reduce((n, e) => n + monthlyPay(e) * (rates.get(e.id) ?? 1 + (extra ?? 21) / 100), 0)
    const id = db.insert('hrPositions', { clientId: c.id, title, department, fte, salary: Math.round(pay / fte), salaries: 12, extra: pay ? Math.round((cost / pay - 1) * 1000) / 10 : (extra ?? 21), createdAt: new Date().toISOString(), createdBy: userId })
    for (const e of list) saveProfile(db, c.id, e.id, { positionId: id })
  }
  return groups.size
}

const zPosition = { title: z.string().trim().min(2).max(120), department: z.string().trim().max(80).nullable().default(null), managerId: zId.nullable().default(null), fte: z.number().positive('Bitte mehr als 0 angeben').max(500), salary: zCents.nonnegative(), salaries: z.number().min(1).max(16).default(12), extra: z.number().min(0).max(100), start: zDate.nullable().default(null), end: zDate.nullable().default(null), note: z.string().trim().max(500).nullable().default(null), people: z.array(zId).max(500).default([]) }
export const planningApi = {
  staffPlan: client('lohn:read', { year: z.number().int().min(2000).max(2100) }, (c, i) => {
    const { people, last, extra } = peopleCost(c.db, c.client, i.year)
    const rows = positions(c.db, c.clientId).filter((p) => active(p, i.year)).map((p) => {
      const own = people.filter((x) => x.positionId === p.id)
      return { ...p, people: own, now: own.reduce((n, x) => n + x.fte, 0), planned: plannedCost(p, i.year), actual: own.reduce((n, x) => n + x.actual, 0), forecast: own.reduce((n, x) => n + x.forecast, 0) }
    })
    const taken = new Set(rows.map((r) => r.id))
    return { positions: rows, others: people.filter((x) => !x.positionId || !taken.has(x.positionId)), last, extra, fullWeek: fullWeek(c.db, c.client) }
  }),
  savePosition: client('lohn:write', { id: zId.nullable(), ...zPosition }, (c, { id, people, ...i }) => {
    if (i.end && i.start && i.end < i.start) throw new AppError('Das Ende liegt vor dem Beginn.', 'end')
    if (i.managerId) employee(c.db, c.clientId, i.managerId)
    if (id) requirePosition(c.db, c.clientId, id)
    const saved = id ?? c.db.insert('hrPositions', { ...i, clientId: c.clientId, createdAt: new Date().toISOString(), createdBy: c.user.id })
    if (id) c.db.update('hrPositions', id, i)
    c.db.run('UPDATE hrProfiles SET positionId = NULL WHERE positionId = ? AND clientId = ?', [saved, c.clientId])
    for (const employeeId of people) saveProfile(c.db, c.clientId, employeeId, { positionId: saved })
    return { id: saved }
  }),
  removePosition: client('lohn:write', { id: zId }, (c, i) => {
    requirePosition(c.db, c.clientId, i.id)
    c.db.remove('hrPositions', i.id)
    return true
  }),
  startStaffPlan: client('lohn:write', {}, (c) => startPlan(c.db, c.client, c.user.id)),
  saveFullWeek: client('lohn:write', { hours: z.number().min(20).max(48) }, (c, i) => {
    saveClientSetting(c.db, c.clientId, 'hrPlan', i)
    return true
  }),

  orgChart: client('lohn:read', {}, (c) => {
    const people = employees(c.db, c.clientId)
    const staffed = Map.groupBy(people, (e) => profileOf(c.db, e.id).positionId)
    const full = fullWeek(c.db, c.client)
    return {
      people: people.map((e) => ({ id: e.id, name: fullName(e), jobTitle: e.jobTitle, department: e.department, managerId: profileOf(c.db, e.id).managerId })),
      open: positions(c.db, c.clientId).filter((p) => (!p.start || p.start <= today()) && (!p.end || p.end >= today())).flatMap((p) => {
        const free = Math.round((p.fte - (staffed.get(p.id) ?? []).reduce((n, e) => n + fteOf(e.week, full), 0)) * 100) / 100
        return free >= 0.1 ? [{ id: p.id, title: p.title, department: p.department, managerId: p.managerId, fte: free }] : []
      }),
    }
  }),
  saveManager: client('lohn:write', { employeeIds: z.array(zId).min(1).max(500), managerId: zId.nullable() }, (c, i) => {
    for (const id of i.employeeIds) {
      requireManager(c.db, c.clientId, id, i.managerId)
      saveProfile(c.db, c.clientId, id, { managerId: i.managerId })
    }
    return true
  }),
}
