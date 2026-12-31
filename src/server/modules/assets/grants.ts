import { z } from 'zod'
import type { FiscalCalendar } from '../../../core/assets/years.ts'
import { addDays } from '../../../core/dates.ts'
import { type Cents, round, sum } from '../../../core/money.ts'
import { type Db, json } from '../../db.ts'
import { AppError, client, type Client, zCents, zDate, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { getChart } from '../ledger/chart.ts'
import { post } from '../ledger/service.ts'
import { standardAccount } from './accounts.ts'
import type { DueContext, DueItem } from './due.ts'
import { dropEntries } from './entries.ts'
import { addEvent, getAsset } from './store.ts'
import { type Asset, mainBook } from './types.ts'
import { costCenterAt, flowBetween, fullCost, planOf, trackOf } from './valuation.ts'

export interface GrantRow {
  id: number
  assetId: number
  date: string
  amount: Cents
  method: 'reduce' | 'special'
  giver: string | null
  note: string | null
  eventId: number | null
  entryIds: string
}
export const rows = (db: Db, clientId: number) => db.all<GrantRow>('SELECT id, assetId, date, amount, method, giver, note, eventId, entryIds FROM assetGrants WHERE clientId = ? ORDER BY date, id', [clientId])

/** How much of a special item is dissolved by a day: in step with the depreciation, everything when the asset leaves (R 6.5 EStR, IDW HFA 1/1984). */
export function dissolvedBy(grant: GrantRow, asset: Asset, book: 'hgb' | 'tax', calendar: FiscalCalendar, day: string): Cents {
  if (day < grant.date) return 0
  if (asset.disposalDate && asset.disposalDate <= day) return grant.amount
  const flow = trackOf({ ...asset, disposalDate: null }, book, { calendar, lowValueGone: false })
  const part = (to: string) => {
    const f = flowBetween(flow, grant.date, to)
    return f.plan + f.special + f.down
  }
  const whole = part('9999-12-31')
  if (whole) return round((grant.amount * part(day)) / whole)
  // Written off already: nothing left to spread. Land keeps the item until it is sold.
  return planOf(asset, book).plan.method.kind === 'none' ? 0 : grant.amount
}

export function grantsDue(c: DueContext, assets: Asset[]): DueItem[] {
  const book = mainBook(c.client)
  return rows(c.db, c.client.id).flatMap((g): DueItem[] => {
    const asset = assets.find((a) => a.id === g.assetId)
    if (g.method !== 'special' || g.date > c.to || !asset) return []
    const planned = dissolvedBy(g, asset, book, c.options.calendar, c.to) - dissolvedBy(g, asset, book, c.options.calendar, addDays(c.fy.start, -1))
    const amount = planned - (c.booked.get(`grant:${g.id}:grant:all`) ?? 0)
    if (!amount) return []
    return [{ source: 'grant', refId: g.id, number: asset.number, name: asset.name, kind: 'grant', book: 'all', debit: standardAccount(c.chart, 'grant'), credit: standardAccount(c.chart, 'grantIncome'), ...pick(costCenterAt(asset, c.to)), amount }]
  })
}
const pick = ({ cost1, cost2 }: Pick<Asset, 'cost1' | 'cost2'>) => ({ cost1, cost2 })

/** Subsidy for an asset: lowers its cost, or goes to a special item that is dissolved with the depreciation. */
export function saveGrant(db: Db, client: Client, i: { assetId: number; date: string; amount: Cents; method: 'reduce' | 'special'; giver: string | null; note: string | null; contra: string | null }, userId: number | null): number {
  const asset = getAsset(db, client.id, i.assetId)
  const chart = getChart(db, client)
  if (asset.state === 'disposed') throw new AppError('Diese Anlage ist schon abgegangen.')
  if (i.date < asset.acquired) throw new AppError('Der Zuschuss liegt vor der Anschaffung.', 'date')
  if (i.amount > fullCost(asset)) throw new AppError('Der Zuschuss ist höher als die Anschaffungskosten.', 'amount')
  const entryIds = i.contra
    ? post(db, client.id, [{ date: i.date, amount: i.amount, side: 'S', account: i.contra, contra: i.method === 'reduce' ? asset.account : standardAccount(chart, 'grant'), taxKey: null, text: `Zuschuss ${i.giver ?? ''} ${asset.name}`.replace(/\s+/g, ' ').slice(0, 60), origin: `asset:grant:${asset.id}` }], { origin: 'assets', userId })
    : []
  const eventId = i.method === 'reduce' ? addEvent(db, client.id, asset.id, { type: 'cost', date: i.date, amount: -i.amount, note: `Zuschuss ${i.giver ?? ''}`.trim() }, userId) : null
  return db.insert('assetGrants', { clientId: client.id, assetId: asset.id, date: i.date, amount: i.amount, method: i.method, giver: i.giver, note: i.note, eventId, entryIds: JSON.stringify(entryIds), createdAt: new Date().toISOString(), createdBy: userId })
}

export const grantsApi = {
  grants: client('rewe:read', {}, (c) => {
    const names = new Map(c.db.all<{ id: number; number: string; name: string }>('SELECT id, number, name FROM assets WHERE clientId = ?', [c.clientId]).map((a) => [a.id, a]))
    const booked = new Map(c.db.all<{ refId: number; amount: number }>("SELECT refId, SUM(amount) AS amount FROM assetBookings b WHERE clientId = ? AND source = 'grant' AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = b.entryId) GROUP BY refId", [c.clientId]).map((r) => [r.refId, r.amount]))
    return readRows('Zuschuss', rows(c.db, c.clientId), ({ entryIds, ...g }) => ({ ...g, number: names.get(g.assetId)!.number, asset: names.get(g.assetId)!.name, dissolved: booked.get(g.id) ?? 0, booked: json<number[]>(entryIds, []).length > 0 }))
  }),
  saveGrant: client('rewe:write', { assetId: zId, date: zDate, amount: zCents.positive(), method: z.enum(['reduce', 'special']), giver: z.string().trim().max(80).nullable().default(null), note: z.string().trim().max(400).nullable().default(null), contra: z.string().regex(/^\d{4,9}$/).nullable().default(null) }, (c, i) => {
    const id = saveGrant(c.db, c.client, i, c.user.id)
    c.audit('create', 'assetGrant', id, i)
    return { id }
  }),
  removeGrant: client('rewe:write', { id: zId }, (c, i) => {
    const g = rows(c.db, c.clientId).find((r) => r.id === i.id)
    if (!g) throw new AppError('Diesen Zuschuss gibt es nicht.')
    if (sum(c.db.all<{ amount: number }>("SELECT amount FROM assetBookings WHERE clientId = ? AND source = 'grant' AND refId = ?", [c.clientId, g.id]).map((r) => r.amount))) throw new AppError('Der Sonderposten ist schon teilweise aufgelöst. Bitte zuerst die Läufe zurücknehmen.')
    dropEntries(c.db, c.clientId, json<number[]>(g.entryIds, []), c.user.id)
    if (g.eventId) c.db.run('DELETE FROM assetEvents WHERE id = ? AND clientId = ?', [g.eventId, c.clientId])
    c.db.remove('assetGrants', g.id)
    c.audit('delete', 'assetGrant', g.id, g)
    return true
  }),
}
