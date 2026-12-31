import { z } from 'zod'
import { daysInMonth } from '../../../../core/dates.ts'
import { careExtraNames, careExtras, type CareExtra, careOffset, extraOffset, healthNr, pbvByAccount } from '../../../../core/industry/health/accounts.ts'
import { type CareMonth, careTypeIds, careTypes, grades, occupancy, type PbvDuty, pbvDuty, type PbvLimits, pbvLimits } from '../../../../core/industry/health/care.ts'
import { buildPbv } from '../../../../core/industry/health/pbv.ts'
import { health as pack } from '../../../../core/industry/packs/health.ts'
import { rateAt } from '../../../../core/industry/rates.ts'
import { round, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { json } from '../../../db.ts'
import { AppError, type Client, client, zId, zMonth } from '../../../module.ts'
import { readRows } from '../../../rows.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { balancesAt, legalGroup, monthsOf, previousYear } from '../../reports/data.ts'
import { hgbStatement } from '../../reports/service.ts'
import { liabilitySchedule } from '../../closing/service.ts'
import { requirePack } from '../store.ts'
import { grantItems } from './careAnnex.ts'
import { zRange } from './income.ts'
import { healthSettings } from './settings.ts'

const daysIn = (month: string) => daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)))

export const careMonths = (db: Db, clientId: number, from: string, to: string): CareMonth[] =>
  readRows('Pflegetage', db.all<{ month: string; places: number; days: string }>('SELECT month, places, days FROM healthDays WHERE clientId = ? AND month BETWEEN ? AND ? ORDER BY month', [clientId, from.slice(0, 7), to.slice(0, 7)]), (m) => ({ ...m, days: json<number[]>(m.days, []) }))

export function careView(db: Db, c: Client, from: string, to: string) {
  const { care, places } = healthSettings(db, c)
  const chart = getChart(db, c)
  const booked = new Map(
    db.all<{ account: string; amount: number }>("SELECT account, SUM(credit - debit) AS amount FROM postings WHERE clientId = ? AND date BETWEEN ? AND ? AND phase <> 'open' AND book IN ('all', 'hgb') GROUP BY account", [c.id, from, to]).map((r) => [r.account, r.amount]),
  )
  const on = (n: number) => booked.get(chart.std(healthNr(c.chart, n))) ?? 0
  const types = careTypeIds.map((type) => ({ type, label: careTypes[type], grades: grades.map((g) => on(careOffset(type, g))) }))
  const extras = (Object.keys(careExtras) as CareExtra[]).map((extra) => ({ extra, label: careExtraNames[extra], byType: Object.fromEntries((['teil', 'voll', 'kurz'] as const).map((t) => [t, on(extraOffset(extra, t))])) as Record<'teil' | 'voll' | 'kurz', number> }))
  const rows = types.map((t) => {
    const of = (extra: CareExtra) => (t.type === 'ambulant' ? 0 : extras.find((e) => e.extra === extra)!.byType[t.type])
    const row = { type: t.type, label: t.label, grades: t.grades, care: sum(t.grades), support: of('betreuung'), board: of('unterkunft'), extra: of('zusatz'), investment: of('investition') }
    return { ...row, total: row.care + row.support + row.board + row.extra + row.investment }
  })
  const [transport, relief] = [on(74), on(79)]
  const other = transport + relief
  const months = careMonths(db, c.id, from, to)
  const stay = occupancy(months, daysIn)
  const total = sum(rows.map((r) => r.total)) + other
  // Outpatient care has no occupied days, and nobody can tell to which kind the relief services belong.
  const homes = sum(rows.filter((r) => r.type !== 'ambulant').map((r) => r.total)) + transport
  return {
    care, places, rows: rows.filter((r) => r.total !== 0), other, total,
    occupancy: { ...stay, perDay: stay.occupied ? Math.round(homes / stay.occupied) : null }, months,
  }
}

/** What counts for the limit of § 9 Abs. 1 PBV: care, support, board and lodging. No investment cost, no extra services, no other income. */
const contractTurnover = (rows: ReturnType<typeof careView>['rows']) => sum(rows.map((r) => r.care + r.support + r.board))

export interface CareDuty {
  /** null: nobody knows the turnover of last year, and it decides. */
  duty: PbvDuty | null
  size: number
  limits: PbvLimits
  turnover: number | null
  /** Name of the past financial year, whose averages and turnover count. */
  year: string | null
}
/** Size and turnover of the past financial year decide whether the books must follow the PBV, § 9 Abs. 1 Satz 2 and 3. */
export function dutyOf(db: Db, c: Client, fy: FiscalYear): CareDuty | null {
  const { care, places, staff, careTurnoverBefore } = healthSettings(db, c)
  const last = previousYear(db, fy)
  const months = last ? careMonths(db, c.id, last.start, last.end) : []
  const average = months.length ? round(sum(months.map((m) => m.places)) / months.length, 1) : places
  const size = care === 'ambulant' ? staff : average
  if (size === null) return null
  const booked = last && db.value("SELECT 1 FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase <> 'open' LIMIT 1", [c.id, last.id]) !== null
  const turnover = booked ? contractTurnover(careView(db, c, last.start, last.end).rows) : careTurnoverBefore
  const limits = pbvLimits(care, (key) => rateAt(pack.rates!, key, fy.end))
  return { duty: pbvDuty(size, turnover, limits), size, limits, turnover, year: last?.name ?? null }
}

/** What of each debt is due within a year; loans know it from their plan. */
function dueWithinYear(db: Db, c: Client, fy: FiscalYear): Map<string, number> {
  return new Map(liabilitySchedule(db, c, fy, hgbStatement(db, c.id, fy, { size: 'gross' })).map((l) => [l.nr, l.upTo1]))
}
export function pbvStatements(db: Db, c: Client, fy: FiscalYear, to: string) {
  const chart = getChart(db, c)
  const own = new Map([...pbvByAccount(c.chart)].map(([nr, row]) => [chart.std(nr), row]))
  const last = previousYear(db, fy)
  const balances = (y: FiscalYear, day: string) => grantItems(db, c, y, day, balancesAt(db, c, y, day).list)
  const due = { now: to === fy.end ? dueWithinYear(db, c, fy) : new Map(), before: last ? dueWithinYear(db, c, last) : new Map() }
  return { ...buildPbv(balances(fy, to), last ? balances(last, last.end) : [], own, legalGroup(c), due), previousYear: last?.name ?? null }
}

export const careApi = {
  healthCare: client('rewe:read', zRange, (c, i) => {
    requirePack(c.db, c.clientId, 'health')
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    return { ...careView(c.db, c.client, i.from, i.to), duty: dutyOf(c.db, c.client, fy) }
  }),
  healthDays: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    const known = new Map(careMonths(c.db, c.clientId, fy.start, fy.end).map((m) => [m.month, m]))
    const { places } = healthSettings(c.db, c.client)
    return monthsOf(fy).map((month) => {
      const m = known.get(month)
      const row: CareMonth = m ?? { month, places: places ?? 0, days: grades.map(() => 0) }
      return { ...row, saved: Boolean(m), possible: row.places * daysIn(month), rate: occupancy([row], daysIn).rate }
    })
  }),
  healthSaveDays: client('rewe:write', { month: zMonth, places: z.number().int().min(0).max(2000), days: z.array(z.number().int().min(0).max(62_000)).length(5) }, (c, i) => {
    requirePack(c.db, c.clientId, 'health')
    if (sum(i.days) > i.places * daysIn(i.month)) throw new AppError('Mehr belegte Tage als Plätze mal Tage im Monat.', 'days')
    c.db.run('INSERT INTO healthDays (clientId, month, places, days) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET places = excluded.places, days = excluded.days', [c.clientId, i.month, i.places, JSON.stringify(i.days)])
    c.audit('save', 'healthDays', null, i)
    return true
  }),
  healthPbv: client('rewe:read', zRange, (c, i) => {
    requirePack(c.db, c.clientId, 'health')
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    return { ...pbvStatements(c.db, c.client, fy, i.to), duty: dutyOf(c.db, c.client, fy) }
  }),
}
