import { daysInMonth, type IsoDate, makeDate } from '../dates.ts'
import type { Cents } from '../money.ts'

export interface Post {
  /** Full-time equivalents. */
  fte: number
  /** Gross for a month of full-time work. */
  salary: Cents
  /** Salaries in a year, 13 with a Christmas salary. */
  salaries: number
  /** Employer's share on top of the gross, in percent. */
  extra: number
  start: IsoDate | null
  end: IsoDate | null
}

/** Months of a year inside a span; a month begun counts by its days. */
export function yearMonths(year: number, start: IsoDate | null, end: IsoDate | null): number {
  let months = 0
  for (let m = 1; m <= 12; m++) {
    const days = daysInMonth(year, m)
    const [first, last] = [makeDate(year, m, 1), makeDate(year, m, days)]
    const from = start && start > first ? start : first
    const to = end && end < last ? end : last
    if (from <= to) months += (Number(to.slice(8)) - Number(from.slice(8)) + 1) / days
  }
  return months
}
export const plannedCost = (p: Post, year: number): Cents => Math.round((p.fte * p.salary * p.salaries * (100 + p.extra) * yearMonths(year, p.start, p.end)) / 1200)

const hours = (week: number[]) => week.reduce((n, h) => n + h, 0)
/** Gross of a normal month; hourly pay with 13 weeks in three months. */
export const monthlyPay = (e: { payKind: 'salary' | 'hourly'; salary: Cents; week: number[] }): Cents => (e.payKind === 'hourly' ? Math.round((e.salary * hours(e.week) * 13) / 3) : e.salary)
export const fteOf = (week: number[], fullTime: number): number => Math.round((hours(week) / fullTime) * 100) / 100

export type OrgNode<T> = T & { children: OrgNode<T>[] }
/** People below their managers. Somebody whose manager is gone, or who sits in a circle, starts a tree of their own. */
export function orgTree<T extends { id: number; managerId: number | null }>(people: T[]): OrgNode<T>[] {
  const known = new Set(people.map((p) => p.id))
  const placed = new Set<number>()
  const node = (p: T): OrgNode<T> => {
    placed.add(p.id)
    return { ...p, children: people.filter((c) => c.managerId === p.id && !placed.has(c.id)).map(node) }
  }
  const roots = people.filter((p) => p.managerId === null || !known.has(p.managerId)).map(node)
  for (const p of people) if (!placed.has(p.id)) roots.push(node(p))
  return roots
}
