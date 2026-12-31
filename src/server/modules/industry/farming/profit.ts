import { z } from 'zod'
import { year } from '../../../../core/dates.ts'
import { costAccounts, flatAccounts, flatStandard, regularAccounts, supportAccounts } from '../../../../core/industry/farming/accounts.ts'
import { averageProfit } from '../../../../core/industry/farming/average.ts'
import { specialUses } from '../../../../core/industry/farming/data.ts'
import { type ProfitMethod, profitMethods, splitProfit } from '../../../../core/industry/farming/year.ts'
import { type Cents, sum } from '../../../../core/money.ts'
import { type Db, json } from '../../../db.ts'
import { type Client, partnerships, zCents, zDate } from '../../../module.ts'
import { readRow } from '../../../rows.ts'
import { type FiscalYear, fiscalYears } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { balances } from '../../ledger/service.ts'
import { businessProfit } from '../../taxes/books.ts'
import { packAccount } from '../store.ts'
import { herdView } from './herds.ts'
import { areaDay, landSums, parcelsOf } from './land.ts'
import { farmSettings } from './settings.ts'

const amount = zCents.min(-1_000_000_000).max(1_000_000_000)
const count = z.number().nonnegative().max(1_000_000)
export const zManual = z.object({ wood: amount, standingWood: amount, replanting: amount, services: amount, gains: amount, rent: amount, capital: amount, fishing: count, bees: count, sheep: count, /** Profit of the year typed by hand. */ profit: amount.nullable() })
export const zMethod = z.enum(Object.keys(profitMethods) as [ProfitMethod, ...ProfitMethod[]])
export const zGain = z.object({ date: zDate, amount: amount.refine((n) => n !== 0, 'Betrag fehlt'), name: z.string().trim().min(1, 'Bezeichnung fehlt').max(80) })
export type Manual = z.infer<typeof zManual>
const noFigures: Manual = { wood: 0, standingWood: 0, replanting: 0, services: 0, gains: 0, rent: 0, capital: 0, fishing: 0, bees: 0, sheep: 0, profit: null }

export interface Gain extends z.infer<typeof zGain> {
  id: number
}
const gainsOf = (db: Db, clientId: number): Gain[] => db.all<Gain>('SELECT * FROM farmGains WHERE clientId = ? ORDER BY date', [clientId])

export function saveAverage(db: Db, client: Client, fy: FiscalYear, method: ProfitMethod, manual: Manual): void {
  db.run('INSERT INTO farmAverages (clientId, fiscalYearId, method, manual) VALUES (?, ?, ?, ?) ON CONFLICT (clientId, fiscalYearId) DO UPDATE SET method = excluded.method, manual = excluded.manual', [client.id, fy.id, method, JSON.stringify(manual)])
}

/** Income and costs on the accounts of the pack: what the farm brings next to a shop or another trade, before shared costs. */
function farmAlone(db: Db, client: Client, fy: FiscalYear): { result: Cents; otherSales: Cents } {
  const chart = getChart(db, client)
  const own = balances(db, client.id, fy)
  const numbers = (list: { nr: Record<Client['chart'], string> }[]) => list.map((a) => packAccount(client, a.nr))
  const total = (nrs: string[]) => sum(nrs.map((nr) => own.get(nr)?.balance ?? 0))
  const sales = new Set(numbers([...flatAccounts, flatStandard, ...regularAccounts]))
  const others = [...own.keys()].filter((nr) => !sales.has(nr) && chart.get(nr)?.kind === 'revenue' && chart.get(nr)?.hgb === 'guv.1')
  return { result: -total([...sales, ...numbers(Object.values(supportAccounts))]) - total(numbers(costAccounts)), otherSales: -total(others) }
}

function yearFigures(db: Db, client: Client, fy: FiscalYear) {
  const row = db.one<{ method: ProfitMethod; manual: string }>('SELECT method, manual FROM farmAverages WHERE clientId = ? AND fiscalYearId = ?', [client.id, fy.id])
  const method = row?.method ?? 'books'
  const manual = { ...noFigures, ...(row && readRow(`Angaben zum Gewinn nach Durchschnittssätzen ${fy.name}`, row, (r) => json<Partial<Manual>>(r.manual, {}))) }
  const land = landSums(parcelsOf(db, client.id), areaDay(fy))
  const herds = herdView(db, client, fy)
  const { books, optedOut } = farmSettings(db, client.id)
  const special = { ...land.special, fishing: manual.fishing, bees: manual.bees, sheep: manual.sheep }
  const average = averageProfit({ ...manual, date: fy.end, hectares: land.plain, units: herds.result.units, forest: land.forest, special, books, optedOut })
  const booked = businessProfit(db, client, [fy])
  const alone = farmAlone(db, client, fy)
  const profits: Record<ProfitMethod, Cents | null> = { books: booked?.profit ?? null, alone: booked && alone.result, average: average.profit, manual: manual.profit }
  return { method, manual, average, booked, alone: alone.result, otherSales: alone.otherSales, profit: profits[method] }
}

export function profitView(db: Db, client: Client, fy: FiscalYear) {
  const now = yearFigures(db, client, fy)
  const calendar = [year(fy.start), year(fy.end)]
  const near = fiscalYears(db, client.id).filter((y) => year(y.start) <= calendar[1]! && year(y.end) >= calendar[0]!).reverse()
  const years = near.map((y) => ({ fy: y, profit: y.id === fy.id ? now.profit : yearFigures(db, client, y).profit }))
  const gains = gainsOf(db, client.id)
  const shares = splitProfit(years.map((y) => ({ start: y.fy.start, end: y.fy.end, profit: y.profit ?? 0 })), gains).filter((s) => calendar.includes(s.year))
  // A calendar year is only complete when both fiscal years around it are known.
  const complete = (y: number) => years.filter((x) => year(x.fy.start) <= y && year(x.fy.end) >= y).every((x) => x.profit !== null) && years.some((x) => x.fy.start <= `${y}-01-01`) && years.some((x) => x.fy.end >= `${y}-12-31`)
  return {
    ...now,
    years: years.map((y) => ({ id: y.fy.id, name: y.fy.name, start: y.fy.start, end: y.fy.end, profit: y.profit })),
    shares: shares.map((s) => ({ ...s, complete: complete(s.year) })),
    gains: gains.filter((g) => g.date >= near[0]!.start && g.date <= near.at(-1)!.end),
    extraUses: specialUses.filter((u) => ['fishing', 'bees', 'sheep'].includes(u.key)),
    partnership: partnerships.includes(client.legalForm),
  }
}
