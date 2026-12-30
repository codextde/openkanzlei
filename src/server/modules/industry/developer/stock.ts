import { z } from 'zod'
import { formatDate } from '../../../../core/dates.ts'
import { valueProject } from '../../../../core/industry/construction/valuation.ts'
import { extraOn } from '../../../../core/industry/developer/plan.ts'
import type { EntryInput } from '../../../../core/ledger/types.ts'
import { allocate, percentOf, round, sum } from '../../../../core/money.ts'
import { type Db, json } from '../../../db.ts'
import { AppError, type Client, client, zId } from '../../../module.ts'
import { type FiscalYear, fiscalYear, fiscalYears } from '../../clients/index.ts'
import { costLines, costView } from '../../costing/lines.ts'
import { deleteEntry, getEntry, post, reverseEntry } from '../../ledger/service.ts'
import { balancesAt } from '../../reports/data.ts'
import { packSettings, requirePack, savePackSettings } from '../store.ts'
import { devAccount } from './accounts.ts'
import { claimEntries, claimOf, replay } from './claims.ts'
import { getUnit, pack, type Site, sites, type Unit, units } from './sites.ts'

export interface StockSettings {
  /** Cost of the own site management in percent of the building cost, § 255 Abs. 2 Satz 2 HGB. */
  overhead: number
  /** Interest on loans for the building during construction, § 255 Abs. 3 HGB: allowed, not required. */
  interest: boolean
}
export const stockSettings = (db: Db, clientId: number): StockSettings => packSettings<StockSettings>(db, clientId, pack, { overhead: 0, interest: false })

// § 255 Abs. 2 Satz 4 HGB: cost of selling never belongs to the cost of production.
const selling = ['werbung_reise', 'warenabgabe']

export interface SiteCost {
  land: number
  building: number
  interest: number
  selling: number
}
/** Cost of each building project up to the end of a year, by its cost unit. */
export function siteCosts(db: Db, c: Client, fy: Pick<FiscalYear, 'start' | 'end'>, from: string | null = null): Map<string, SiteCost> {
  const land = devAccount(c, 'land')
  const own = new Set((['stock', 'finished', 'change', 'provision', 'provisionCost'] as const).map((k) => devAccount(c, k)))
  const totals = new Map<string, SiteCost>()
  for (const y of fiscalYears(db, c.id).filter((y) => y.start <= fy.start && (!from || y.end >= from))) {
    const view = costView(db, c, y)
    for (const l of costLines(db, c.id, y)) {
      const account = view.chart.get(l.account)
      const interest = account?.bwa === 'zinsaufwand'
      const row = interest ? account.bwa : view.costRow(account)
      if (!l.cost2 || !row || own.has(l.account)) continue
      const t = totals.get(l.cost2) ?? { land: 0, building: 0, interest: 0, selling: 0 }
      totals.set(l.cost2, t)
      t[l.account === land ? 'land' : interest ? 'interest' : selling.includes(row) ? 'selling' : 'building'] += l.amount
    }
  }
  return totals
}

export interface StockRow {
  unitId: number
  site: string
  unit: string
  /** Contract signed before the end of the year. */
  sold: boolean
  handedOver: boolean
  finished: boolean
  price: number
  land: number
  building: number
  overhead: number
  production: number
  loss: number
  writeDown: number
  value: number
  provision: number
  /** Cost still to come for a unit that was handed over: a provision the closing has to look at. */
  later: number
  /** Price of a unit handed over without a final invoice by the end of the year; revenue all the same. */
  claim: number
}
/** Units at the end of a year. No profit before the handover: what is not handed over stays with its cost, or less when it brings a loss. */
export function stockRows(db: Db, c: Client, fy: FiscalYear): StockRow[] {
  const { overhead: percent, interest } = stockSettings(db, c.id)
  const costs = siteCosts(db, c, fy)
  const all = Map.groupBy(units(db, c.id), (u) => u.siteId)
  return sites(db, c.id).flatMap((s: Site) => {
    const list: Unit[] = all.get(s.id) ?? []
    const cost = costs.get(s.nr) ?? { land: 0, building: 0, interest: 0, selling: 0 }
    const building = cost.building + (interest ? cost.interest : 0)
    const weight = list.map((u) => u.share)
    const share = (amount: number) => allocate(amount, weight)
    const parts = { land: share(cost.land + s.costBefore), building: share(building), overhead: share(percentOf(cost.building, percent)), estimate: share(s.estimate) }
    return list.flatMap((u, i): StockRow[] => {
      const [land, made, overhead] = [parts.land[i]!, parts.building[i]!, parts.overhead[i]!]
      const production = land + made + overhead
      const handedOver = u.handoverOn !== null && u.handoverOn <= fy.end
      const sold = u.contractOn !== null && u.contractOn <= fy.end
      const claim = claimOf(db, c, u, fy).amount
      if ((production === 0 && !claim) || (handedOver && u.handoverOn! < fy.start)) return []
      const price = u.price + extraOn(u.extras, fy.end)
      const estimate = Math.max(parts.estimate[i]!, production)
      const v = valueProject({ orderValue: price || estimate, estimate, revenue: 0, material: 0, wages: 0, other: production, accepted: handedOver }, { material: 0, production: 0, admin: 0, withAdmin: false })
      return [{
        unitId: u.id, site: `${s.nr} ${s.name}`, unit: `${u.nr} ${u.name}`, sold, handedOver, finished: Boolean(s.progress.done && s.progress.done <= fy.end), price, claim, land, building: made, overhead, production, loss: v.loss, writeDown: v.writeDown, value: v.value,
        // A contract is needed for a provision; without one only the stock goes down.
        provision: sold ? v.provision : 0, later: handedOver ? Math.max(0, estimate - production) : 0,
      }]
    })
  })
}

interface Saved { rows: string; entryIds: string; bookedAt: string }
const saved = (db: Db, clientId: number, fyId: number) => db.one<Saved>('SELECT rows, entryIds, bookedAt FROM devValuations WHERE clientId = ? AND fiscalYearId = ?', [clientId, fyId])

/** Takes back what an earlier run booked: open entries go, locked ones are reversed. */
function takeBack(db: Db, c: Client, fyId: number, userId: number | null): void {
  for (const id of json<number[]>(saved(db, c.id, fyId)?.entryIds ?? '[]', [])) {
    if (!db.value('SELECT id FROM entries WHERE id = ? AND clientId = ?', [id, c.id]) || db.value('SELECT id FROM entries WHERE reversalOf = ?', [id])) continue
    getEntry(db, c.id, id).journalNo === null ? deleteEntry(db, c.id, id, userId) : reverseEntry(db, c.id, id, { userId })
  }
  db.run('DELETE FROM devValuations WHERE clientId = ? AND fiscalYearId = ?', [c.id, fyId])
}

function entriesFor(db: Db, c: Client, fy: FiscalYear, rows: StockRow[]): EntryInput[] {
  const balances = balancesAt(db, c, fy, fy.end, 'hgb').list
  const standing = (account: string) => balances.find((a) => a.account.nr === account)?.amount ?? 0
  const [stock, finished, change, provision, cost] = (['stock', 'finished', 'change', 'provision', 'provisionCost'] as const).map((k) => devAccount(c, k)) as [string, string, string, string, string]
  const base = { date: fy.end, phase: 'close' as const, taxKey: '40', origin: `dev:valuation:${fy.id}` }
  const move = (amount: number, account: string, contra: string, text: string, more: Partial<EntryInput> = {}): EntryInput[] => (amount === 0 ? [] : [{ ...base, ...more, amount: Math.abs(amount), side: amount > 0 ? 'S' : 'H', account, contra, text: text.slice(0, 60) }])
  // § 5 Abs. 4a EStG: no provision for impending losses in the tax balance sheet.
  const hgb = { book: 'hgb' as const }
  return [
    ...move(-standing(stock), stock, change, 'Unfertige Bauten Vorjahr aufgelöst'),
    ...move(-standing(finished), finished, change, 'Fertige Bauten Vorjahr aufgelöst'),
    ...rows.flatMap((r) => move(r.value, r.finished ? finished : stock, change, `${r.finished ? 'Fertig' : 'Unfertig'}: ${r.site}, ${r.unit}`)),
    ...move(-standing(provision), provision, cost, 'Verluste aus Verkäufen: Vorjahr aufgelöst', hgb),
    ...rows.flatMap((r) => move(r.provision, cost, provision, `Verlust aus Verkauf ${r.unit}`, hgb)),
  ]
}

const totals = (rows: StockRow[]) => ({ value: sum(rows.map((r) => r.value)), provision: sum(rows.map((r) => r.provision)), writeDown: sum(rows.map((r) => r.writeDown)), later: sum(rows.map((r) => r.later)), claims: sum(rows.map((r) => r.claim ?? 0)), released: sum(rows.filter((r) => r.handedOver).map((r) => r.production)) })

export function bookStock(db: Db, c: Client, fy: FiscalYear, userId: number | null): { entries: number; value: number; provision: number } {
  return db.tx(() => {
    takeBack(db, c, fy.id, userId)
    const rows = stockRows(db, c, fy)
    const handed = rows.filter((r) => r.claim > 0).map((r) => getUnit(db, c.id, r.unitId))
    const ids = post(db, c.id, [...entriesFor(db, c, fy, rows), ...handed.flatMap((u) => claimEntries(db, c, u, fy))], { userId, origin: 'closing', batchName: `Bauten zum Verkauf ${formatDate(fy.end)}` })
    db.insert('devValuations', { clientId: c.id, fiscalYearId: fy.id, rows: JSON.stringify(rows), entryIds: JSON.stringify(ids), bookedAt: new Date().toISOString(), bookedBy: userId })
    for (const u of handed) replay(db, c, u, fy, userId)
    const { value, provision } = totals(rows)
    return { entries: ids.length, value, provision }
  })
}

export const stockApi = {
  devStock: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    const rows = stockRows(c.db, c.client, fy)
    const run = saved(c.db, c.clientId, fy.id)
    const before = run ? totals(json<StockRow[]>(run.rows, [])) : null
    return { rows, ...totals(rows), settings: stockSettings(c.db, c.clientId), selling: sum([...siteCosts(c.db, c.client, fy, fy.start).values()].map((t) => t.selling)), possible: c.client.profitMethod === 'bilanz', booked: run ? { at: run.bookedAt, value: before!.value, provision: before!.provision, claims: before!.claims } : null }
  }),
  devSaveStockSettings: client('rewe:write', { overhead: z.number().min(0).max(100), interest: z.boolean() }, (c, { overhead, interest }) => {
    savePackSettings(c.db, c.clientId, pack, { ...stockSettings(c.db, c.clientId), overhead: round(overhead, 2), interest })
    c.audit('save', 'devStockSettings', c.clientId, { overhead, interest })
  }),
  devBookStock: client('rewe:write', { fiscalYearId: zId }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    if (c.client.profitMethod !== 'bilanz') throw new AppError('Unfertige Bauten stehen nur in einer Bilanz. In der Einnahmenüberschussrechnung zählt die Zahlung.')
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    const { entries, value, provision } = bookStock(c.db, c.client, fy, c.user.id)
    c.audit('book', 'devStock', fy.id, { value, provision })
    return { entries }
  }),
  devUndoStock: client('rewe:write', { fiscalYearId: zId }, (c, i) => {
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    c.db.tx(() => takeBack(c.db, c.client, fy.id, c.user.id))
    c.audit('undo', 'devStock', fy.id)
  }),
}
