import { today } from '../../../core/dates.ts'
import { round } from '../../../core/money.ts'
import { type EmployeeRecord, evenWeek, weekHours } from '../../../core/payroll/record.ts'
import { fullHours } from '../../../core/payroll/tariff.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { clientSetting } from '../clients/index.ts'
import { employees } from './service.ts'
import { tariffs } from './tariffTables.ts'

/** The most common of several values; of equally common ones the larger. */
const common = (list: number[]): number | undefined =>
  [...Map.groupBy(list, (n) => n)].sort((a, b) => b[1].length - a[1].length || b[0] - a[0])[0]?.[0]

/** The hours most people have, from thirty on. Forty without anybody: the longest usual week, so that part-time pay is never found too low by mistake. */
export const commonWeek = (hours: number[]): number => common(hours.map((h) => round(h, 2)).filter((h) => h >= 30)) ?? 40

type Working = Pick<EmployeeRecord, 'kind' | 'week'>
const counts = (e: Working) => e.kind !== 'trainee' || weekHours(e) >= 35

/** Weekly hours of a full-time job here: as entered for the pay gap report or the staff plan, otherwise those of the pay tables and the staff. `more`: people about to be stored. */
export function fullWeek(db: Db, client: Client, { date = today(), more = [] }: { date?: string; more?: Working[] } = {}): number {
  const entered = clientSetting<{ fullWeek: number | null }>(client, 'payroll.payGap', { fullWeek: null }).fullWeek ?? clientSetting<{ hours: number | null }>(client, 'hrPlan', { hours: null }).hours
  if (entered) return entered
  const tables = new Map(tariffs(db, client.id).map((t) => [t.id, t]))
  const staff = employees(db, client.id, { date }).filter(counts).map((e) => {
    const t = e.tariff && tables.get(e.tariff.table)
    return (t && fullHours(t, e.tariff!, date, e.workState ?? client.state)) || weekHours(e)
  })
  return commonWeek([...staff, ...more.filter(counts).map(weekHours)])
}

/** The full week with the days most people work, for somebody new. */
export function usualWeek(db: Db, client: Client, more: Working[] = []): number[] {
  const full = fullWeek(db, client, { more })
  const weeks = [...employees(db, client.id), ...more].filter((e) => round(weekHours(e), 2) === full).map((e) => JSON.stringify(e.week))
  const [first] = [...Map.groupBy(weeks, (w) => w)].sort((a, b) => b[1].length - a[1].length)
  return first ? (JSON.parse(first[0]) as number[]) : evenWeek(full)
}
