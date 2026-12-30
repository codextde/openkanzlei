import { z } from 'zod'
import { addDays } from '../../../../core/dates.ts'
import { pbvByAccount } from '../../../../core/industry/health/accounts.ts'
import { type AnnexInput, annex3, type AnnexLine, grantMovement } from '../../../../core/industry/health/annex3.ts'
import { pbvRow } from '../../../../core/industry/health/pbv.ts'
import { allocate, sum } from '../../../../core/money.ts'
import type { AccountBalance } from '../../../../core/reports/statements.ts'
import type { Db } from '../../../db.ts'
import { type Client, client } from '../../../module.ts'
import { standardAccount } from '../../assets/accounts.ts'
import { dissolvedBy, type GrantRow, rows as grantRows } from '../../assets/grants.ts'
import { trackOptions } from '../../assets/register.ts'
import { assetSchedule } from '../../assets/service.ts'
import { loadAssets } from '../../assets/store.ts'
import { type Asset, mainBook } from '../../assets/types.ts'
import { accountAt } from '../../assets/valuation.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { type Chart, getChart } from '../../ledger/chart.ts'
import { balancesAt } from '../../reports/data.ts'
import { requirePack, savePackSettings } from '../store.ts'
import { zRange } from './income.ts'
import { healthSettings } from './settings.ts'

const placeOf = (c: Client, chart: Chart) => {
  const own = new Map([...pbvByAccount(c.chart)].map(([nr, row]) => [chart.std(nr), row]))
  return (nr: string) => {
    const account = chart.get(nr)
    return { row: (account && pbvRow(account, account.hgb, own)) ?? '', name: account?.name ?? '' }
  }
}
const giverOf = (g: Pick<GrantRow, 'giver'>) => g.giver?.trim() ?? ''

/** Development of the grants of a year as annex 3b shows it, one per special item. */
function grantLines(db: Db, c: Client, fy: FiscalYear, to: string): { giver: string; amount: number; rest: number; input: AnnexInput[] }[] {
  const grants = grantRows(db, c.id).filter((g) => g.method === 'special' && g.date <= to)
  if (!grants.length) return []
  const assets = new Map(loadAssets(db, c.id).map((a) => [a.id, a]))
  const place = placeOf(c, getChart(db, c))
  const { calendar } = trackOptions(db, c)
  const book = mainBook(c)
  return grants.flatMap((g) => {
    const asset: Asset | undefined = assets.get(g.assetId)
    if (!asset || (asset.disposalDate && asset.disposalDate < fy.start)) return []
    const gone = asset.disposalDate !== null && asset.disposalDate <= to
    const until = gone ? asset.disposalDate! : to
    const opened = g.date < fy.start
    const kept = { ...asset, disposalDate: null }
    const input = grantMovement({
      amount: g.amount, opened, gone, before: opened ? dissolvedBy(g, kept, book, calendar, addDays(fy.start, -1)) : 0, through: dissolvedBy(g, kept, book, calendar, until),
      from: place(accountAt(asset, opened ? fy.start : g.date, false)), to: place(accountAt(asset, until, true)),
    })
    return [{ giver: giverOf(g), amount: g.amount, rest: sum(input.map((i) => i.amounts.bookValue)), input }]
  })
}

/** The register books every special item on one account. Annex 1 wants grants under state law apart from others. */
export function grantItems(db: Db, c: Client, fy: FiscalYear, to: string, list: AccountBalance[]): AccountBalance[] {
  const nr = standardAccount(getChart(db, c), 'grant')
  if (!list.some((b) => b.account.nr === nr && b.amount !== 0)) return list
  const others = new Set(healthSettings(db, c).otherGivers)
  const lines = grantLines(db, c, fy, to)
  const rest = (own: boolean) => sum(lines.filter((l) => others.has(l.giver) !== own).map((l) => l.rest))
  const [state, other] = [rest(true), rest(false)]
  if (state <= 0) return list
  return list.flatMap((b) => {
    if (b.account.nr !== nr) return [b]
    const [first, second] = allocate(b.amount, [state, Math.max(0, other)]) as [number, number]
    return [{ ...b, account: { ...b.account, name: `${b.account.name}, nach Landesrecht` }, amount: first }, ...(second ? [{ ...b, amount: second }] : [])]
  })
}

export interface CareAnnex {
  assets: AnnexLine[]
  state: AnnexLine[]
  other: AnnexLine[]
  givers: { name: string; amount: number; rest: number; state: boolean }[]
  /** Grants that lowered the cost of an asset, against § 5 Abs. 2 PBV. */
  reduced: { name: string; amount: number }[]
  /** Special items in the books against what is left of the grants here. */
  booked: number
  rest: number
}
/** Annexes 3a and 3b PBV from the register of fixed assets and its grants. */
export function careAnnex(db: Db, c: Client, fy: FiscalYear, to: string): CareAnnex {
  const chart = getChart(db, c)
  const place = placeOf(c, chart)
  const others = new Set(healthSettings(db, c).otherGivers)
  const assets = assetSchedule(db, c.id, fy.id, mainBook(c), to).map(({ account, ...amounts }): AnnexInput => ({ ...place(account), amounts }))
  const lines = grantLines(db, c, fy, to)
  const givers = [...Map.groupBy(lines, (l) => l.giver)].map(([name, list]) => ({ name, amount: sum(list.map((l) => l.amount)), rest: sum(list.map((l) => l.rest)), state: !others.has(name) }))
  const table = (state: boolean) => (givers.some((g) => g.state === state) ? annex3(lines.filter((l) => others.has(l.giver) !== state).flatMap((l) => l.input)) : [])
  const reduced = grantRows(db, c.id).filter((g) => g.method === 'reduce' && g.date <= to).map((g) => ({ name: giverOf(g), amount: g.amount }))
  return { assets: annex3(assets), state: table(true), other: table(false), givers: givers.sort((a, b) => a.name.localeCompare(b.name)), reduced, booked: specialItems(c, chart, balancesAt(db, c, fy, to).list), rest: sum(givers.map((g) => g.rest)) }
}

/** Special items of the balance sheet, credit positive: the account of the register and those of the pack. */
function specialItems(c: Client, chart: Chart, list: AccountBalance[]): number {
  const own = new Set([...pbvByAccount(c.chart)].filter(([, row]) => row === 'p.b1' || row === 'p.b2').map(([nr]) => chart.std(nr)))
  return -sum(list.filter((b) => own.has(b.account.nr) || (b.account.hgb?.startsWith('passiva.SP') ?? false)).map((b) => b.amount))
}

export const annexApi = {
  healthAnnex: client('rewe:read', zRange, (c, i) => {
    requirePack(c.db, c.clientId, 'health')
    return careAnnex(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), i.to)
  }),
  healthSaveGivers: client('rewe:write', { others: z.array(z.string().max(80)).max(200) }, (c, i) => {
    requirePack(c.db, c.clientId, 'health')
    savePackSettings(c.db, c.clientId, 'health', { ...healthSettings(c.db, c.client), otherGivers: [...new Set(i.others)] })
    c.audit('settings', 'healthGivers', null, i)
    return true
  }),
}
