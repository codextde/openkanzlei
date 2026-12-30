import { z } from 'zod'
import { formatDate } from '../../../../core/dates.ts'
import { type Valuation, valueProject } from '../../../../core/industry/construction/valuation.ts'
import type { EntryInput } from '../../../../core/ledger/types.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { json } from '../../../db.ts'
import { AppError, type Client, client, zId } from '../../../module.ts'
import { type FiscalYear, fiscalYear, fiscalYears } from '../../clients/index.ts'
import { centerList, productionCenters } from '../../costing/centers.ts'
import { costLines, costSettings, costView, directKind } from '../../costing/lines.ts'
import { deleteEntry, getEntry, post, reverseEntry } from '../../ledger/service.ts'
import { balancesAt } from '../../reports/data.ts'
import { requirePack } from '../store.ts'
import { buildAccount } from './accounts.ts'
import type { BuildProject } from './projects.ts'

export interface ValuationRow extends Valuation {
  nr: string
  name: string
  orderValue: number
  estimate: number
  revenue: number
  material: number
  wages: number
  other: number
}
interface Saved { rows: string; withAdmin: number; entryIds: string; bookedAt: string }

/** Direct cost and revenue of every project up to the end of a year. The project list of costing only knows today. */
function booked(db: Db, c: Client, fy: FiscalYear) {
  const production = productionCenters(db, c.id)
  const totals = new Map<string, Record<'revenue' | 'material' | 'wages' | 'other', number>>()
  for (const y of fiscalYears(db, c.id).filter((y) => y.start <= fy.start)) {
    const view = costView(db, c, y)
    for (const l of costLines(db, c.id, y)) {
      if (!l.cost2) continue
      const account = view.chart.get(l.account)
      const cost = view.costRow(account)
      if (!cost && !view.outputRow(account)) continue
      const t = totals.get(l.cost2) ?? { revenue: 0, material: 0, wages: 0, other: 0 }
      totals.set(l.cost2, t)
      if (cost) t[directKind(view, production, cost, l) ?? 'other'] += l.amount
      else t.revenue -= l.amount
    }
  }
  return totals
}

/** Unfinished projects on the last day of a year, valued as § 255 Abs. 2 HGB asks. */
export function valuation(db: Db, c: Client, fy: FiscalYear, withAdmin: boolean): ValuationRow[] {
  const { material, production, admin } = costSettings(c).rates
  const totals = booked(db, c, fy)
  const names = new Map(centerList(db, c.id, 2).map((u) => [u.nr, u]))
  const projects = db.all<BuildProject & { agreed: number }>(
    'SELECT p.*, (SELECT COALESCE(SUM(s.amount), 0) FROM buildSupplements s WHERE s.projectId = p.id AND s.agreedOn <= $end) AS agreed FROM buildProjects p WHERE p.clientId = $clientId ORDER BY p.nr', { clientId: c.id, end: fy.end })
  return projects.flatMap((p) => {
    const unit = names.get(p.nr)
    if (unit?.start && unit.start > fy.end) return []
    const t = totals.get(p.nr) ?? { revenue: 0, material: 0, wages: 0, other: 0 }
    const base = { orderValue: p.contract + p.agreed, estimate: p.estimate, ...t }
    const accepted = p.acceptedOn !== null && p.acceptedOn <= fy.end
    if (accepted) return []
    return [{ nr: p.nr, name: unit?.name ?? '', ...base, ...valueProject({ ...base, accepted }, { material, production, admin, withAdmin }) }]
  })
}

const saved = (db: Db, clientId: number, fyId: number) => db.one<Saved>('SELECT rows, withAdmin, entryIds, bookedAt FROM buildValuations WHERE clientId = ? AND fiscalYearId = ?', [clientId, fyId])
const reversed = (db: Db, id: number) => db.value('SELECT id FROM entries WHERE reversalOf = ?', [id]) !== null

/** Takes back what an earlier run booked: open entries go, locked ones are reversed. */
function takeBack(db: Db, c: Client, fyId: number, userId: number | null): void {
  for (const id of json<number[]>(saved(db, c.id, fyId)?.entryIds ?? '[]', [])) {
    if (!db.value('SELECT id FROM entries WHERE id = ? AND clientId = ?', [id, c.id]) || reversed(db, id)) continue
    getEntry(db, c.id, id).journalNo === null ? deleteEntry(db, c.id, id, userId) : reverseEntry(db, c.id, id, { userId })
  }
  db.run('DELETE FROM buildValuations WHERE clientId = ? AND fiscalYearId = ?', [c.id, fyId])
}

/** Balance of an account at the end of the year without what this valuation booked, debit positive. */
function standing(db: Db, c: Client, fy: FiscalYear, account: string): number {
  return balancesAt(db, c, fy, fy.end, 'hgb').list.find((a) => a.account.nr === account)?.amount ?? 0
}

function entriesFor(db: Db, c: Client, fy: FiscalYear, rows: ValuationRow[]): EntryInput[] {
  const nr = (key: Parameters<typeof buildAccount>[1]) => buildAccount(c, key)
  const base = { date: fy.end, phase: 'close' as const, taxKey: '40', origin: `build:valuation:${fy.id}` }
  const move = (amount: number, account: string, contra: string, text: string, more: Partial<EntryInput> = {}): EntryInput[] => (amount === 0 ? [] : [{ ...base, ...more, amount: Math.abs(amount), side: amount > 0 ? 'S' : 'H', account, contra, text: text.slice(0, 60) }])
  const [stock, change, provision, cost] = [nr('stock'), nr('stockChange'), nr('provision'), nr('provisionCost')]
  // § 5 Abs. 4a EStG: no provision for impending losses in the tax balance sheet.
  const hgb = { book: 'hgb' as const }
  return [
    ...move(-standing(db, c, fy, stock), stock, change, 'Unfertige Projekte Vorjahr aufgelöst'),
    ...rows.flatMap((r) => move(r.value, stock, change, `Unfertiges Projekt ${r.nr} ${r.name}`)),
    ...move(-standing(db, c, fy, provision), provision, cost, 'Verluste aus Projekten: Vorjahr aufgelöst', hgb),
    ...rows.flatMap((r) => move(r.provision, cost, provision, `Drohender Verlust ${r.nr} ${r.name}`, hgb)),
  ]
}

const pack = 'construction' as const
export const valuationApi = {
  buildValuation: client('rewe:read', { fiscalYearId: zId, withAdmin: z.boolean().optional() }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    const run = saved(c.db, c.clientId, fy.id)
    const withAdmin = i.withAdmin ?? Boolean(run?.withAdmin)
    const rows = valuation(c.db, c.client, fy, withAdmin)
    const total = (key: 'value' | 'provision' | 'writeDown' | 'production') => sum(rows.map((r) => r[key]))
    const before = run ? json<ValuationRow[]>(run.rows, []) : null
    return {
      rows, withAdmin, rates: costSettings(c.client).rates, value: total('value'), provision: total('provision'), writeDown: total('writeDown'), possible: c.client.profitMethod === 'bilanz',
      booked: run ? { at: run.bookedAt, value: sum(before!.map((r) => r.value)), provision: sum(before!.map((r) => r.provision)) } : null,
    }
  }),
  buildBookValuation: client('rewe:write', { fiscalYearId: zId, withAdmin: z.boolean() }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    if (c.client.profitMethod !== 'bilanz') throw new AppError('Unfertige Leistungen stehen nur in einer Bilanz. In der Einnahmenüberschussrechnung zählt die Zahlung.')
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    return c.db.tx(() => {
      takeBack(c.db, c.client, fy.id, c.user.id)
      const rows = valuation(c.db, c.client, fy, i.withAdmin)
      const ids = post(c.db, c.clientId, entriesFor(c.db, c.client, fy, rows), { userId: c.user.id, origin: 'closing', batchName: `Unfertige Projekte ${formatDate(fy.end)}` })
      c.db.insert('buildValuations', { clientId: c.clientId, fiscalYearId: fy.id, rows: JSON.stringify(rows), withAdmin: i.withAdmin, entryIds: JSON.stringify(ids), bookedAt: new Date().toISOString(), bookedBy: c.user.id })
      c.audit('book', 'buildValuation', fy.id, { value: sum(rows.map((r) => r.value)), provision: sum(rows.map((r) => r.provision)) })
      return { entries: ids.length }
    })
  }),
  buildUndoValuation: client('rewe:write', { fiscalYearId: zId }, (c, i) => {
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    c.db.tx(() => takeBack(c.db, c.client, fy.id, c.user.id))
    c.audit('undo', 'buildValuation', fy.id)
  }),
}
