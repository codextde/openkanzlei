import { addDays, today, type IsoDate } from '../../../core/dates.ts'
import { type Calendar, daysPerWeek, type Week } from '../../../core/hr/days.ts'
import { ageOn, type LocalTime } from '../../../core/hr/worktime.ts'
import { fullName } from '../../../core/payroll/record.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, type Ctx } from '../../module.ts'
import { type Change, changes, type Employee, employee, employees, employeesOfUser, recordAt } from '../payroll/service.ts'
import { hrSettings, placeOf } from './settings.ts'

export type { Employee } from '../payroll/service.ts'
export { fullName } from '../../../core/payroll/record.ts'

export interface Profile {
  employeeId: number
  modelId: number | null
  tracksTime: number
  /** First day of the time account, and the minutes it starts with. */
  balanceFrom: string | null
  balanceStart: number
  permit: string | null
  permitUntil: string | null
  disabledFrom: string | null
  /** Expected day of birth, for maternity protection. */
  expecting: string | null
  /** Position of the staff plan, and the person to report to. */
  positionId: number | null
  managerId: number | null
}
const noProfile = (employeeId: number): Profile => ({ employeeId, modelId: null, tracksTime: 1, balanceFrom: null, balanceStart: 0, permit: null, permitUntil: null, disabledFrom: null, expecting: null, positionId: null, managerId: null })
export const profileOf = (db: Db, employeeId: number): Profile => db.one<Profile>('SELECT employeeId, modelId, tracksTime, balanceFrom, balanceStart, permit, permitUntil, disabledFrom, expecting, positionId, managerId FROM hrProfiles WHERE employeeId = ?', [employeeId]) ?? noProfile(employeeId)

export function saveProfile(db: Db, clientId: number, employeeId: number, patch: Partial<Omit<Profile, 'employeeId'>>): void {
  employee(db, clientId, employeeId)
  db.run('INSERT INTO hrProfiles (employeeId, clientId) VALUES (?, ?) ON CONFLICT DO NOTHING', [employeeId, clientId])
  const keys = Object.keys(patch).filter((k) => patch[k as keyof typeof patch] !== undefined)
  if (keys.length) db.run(`UPDATE hrProfiles SET ${keys.map((k) => `"${k}" = $${k}`).join(', ')} WHERE employeeId = $employeeId`, { ...Object.fromEntries(keys.map((k) => [k, patch[k as keyof typeof patch]])), employeeId })
}

/** An employee with the history of the weekly hours: what calendars and accounts need. */
export interface Person {
  e: Employee
  client: Client
  name: string
  history: Change[]
  calendar: Calendar
}
export function toPerson(db: Db, client: Client, e: Employee): Person {
  const history = changes(db, e.id)
  const weeks = history.filter((c) => c.patch.week)
  const known = new Map<string, Week>()
  const weekAt = (date: IsoDate): Week => {
    if (weeks.length < 2) return e.week
    const key = weeks.findLast((c) => c.validFrom <= date)?.validFrom ?? weeks[0]!.validFrom
    if (!known.has(key)) known.set(key, recordAt(history, key).week)
    return known.get(key)!
  }
  return { e, client, name: fullName(e), history, calendar: { place: placeOf(client, e.workState), weekAt, eve: hrSettings(client).eve } }
}
export const person = (db: Db, client: Client, employeeId: number): Person => toPerson(db, client, employee(db, client.id, employeeId))

/** Everybody who worked here at some time between two days. */
export const staffBetween = (db: Db, clientId: number, from: IsoDate, to: IsoDate): Employee[] => employees(db, clientId, { date: to, who: 'staff' }).filter((e) => e.start <= to && (!e.end || e.end >= from))

/** Sections of the employment with their leave and working days per week. */
export function leaveSections(p: Person): { from: IsoDate; days: number; daysPerWeek: number }[] {
  const dates = [...new Set(p.history.filter((c, i) => i === 0 || c.patch.week || c.patch.vacationDays !== undefined).map((c) => c.validFrom))]
  return dates.map((from) => {
    const r = recordAt(p.history, from)
    return { from, days: r.vacationDays, daysPerWeek: daysPerWeek(r.week) }
  })
}

/** The job of the signed-in person. With several jobs the page says which one. */
export function own(c: Ctx, employeeId?: number): Person {
  const jobs = employeesOfUser(c.db, c.user.id)
  const e = employeeId === undefined ? (jobs.find((j) => !j.end || j.end >= today()) ?? jobs[0]) : jobs.find((j) => j.id === employeeId)
  if (!e) throw new AppError(jobs.length ? 'Diesen Mitarbeiter gibt es nicht.' : 'Ihr Zugang ist noch mit keinem Mitarbeiter verbunden. Bitte fragen Sie Ihren Arbeitgeber.', undefined, 403)
  return toPerson(c.db, getClient(c.db, e.clientId), e)
}
/** Writing ends some time after the last day; reading stays possible. */
export function requireEmployed(p: Person): void {
  if (p.e.end && addDays(p.e.end, 42) < today()) throw new AppError('Das Arbeitsverhältnis ist beendet. Neue Einträge sind nicht mehr möglich.')
}

export const isYouth = (e: Employee, date: IsoDate): boolean => e.birthDate !== null && ageOn(e.birthDate, date) < 18
/** Now in Germany, to the minute. */
export const nowLocal = (): LocalTime => berlin.format(new Date()).replace(' ', 'T')
const berlin = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' })
