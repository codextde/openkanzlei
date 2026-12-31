import { allocate, type Cents, round, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { checkJson } from '../../rows.ts'
import { bookedKey, type DueSource } from './due.ts'
import { trackOptions } from './register.ts'
import { addEvent, getAsset } from './store.ts'
import { type Asset, type AssetBook, mainBook, type Plan, type Plans } from './types.ts'
import { flowBetween, trackOf } from './valuation.ts'

/** Cuts a part off an asset. The part takes its share of cost, book values, later costs and booked depreciation along, to the cent. */
export function splitAsset(db: Db, client: Client, asset: Asset, i: { date: string; cost: Cents; name: string }, userId: number | null): Asset {
  const main = mainBook(client)
  const moves = trackOf(asset, main, trackOptions(db, client)).moves.filter((m) => !m.reduction)
  const whole = sum(moves.map((m) => m.amount))
  if (i.cost <= 0 || i.cost >= whole) throw new AppError('Der Teil muss kleiner sein als die ganze Anlage.', 'cost')
  const share = (amount: Cents) => round((amount * i.cost) / whole)
  /** What still belongs to the asset after earlier parts. */
  const net = (amount: Cents, ofPart: (part: Asset) => Cents | undefined) => amount - sum(asset.parts.map((p) => ofPart(p) ?? 0))

  const scaled = (book: AssetBook, plan: Plan): Plan => {
    const own = (pick: (p: Plan) => Cents | undefined) => {
      const value = pick(plan)
      return value === undefined ? undefined : share(net(value, (part) => part.plans[book] && pick(part.plans[book])))
    }
    const base = own((p) => p.special?.base)
    return {
      ...plan,
      ...(plan.cost !== undefined ? { cost: own((p) => p.cost) } : {}),
      ...(plan.residual !== undefined ? { residual: own((p) => p.residual) } : {}),
      ...(plan.reduction !== undefined ? { reduction: own((p) => p.reduction) } : {}),
      ...(plan.special && base !== undefined ? { special: { ...plan.special, base } } : {}),
      ...(plan.components ? { components: plan.components.map((c, n) => ({ ...c, cost: own((p) => p.components?.[n]?.cost)!, ...(c.residual ? { residual: own((p) => p.components?.[n]?.residual) } : {}) })) } : {}),
      ...(plan.takeover ? { takeover: { ...plan.takeover, value: own((p) => p.takeover?.value)! } } : {}),
    }
  }
  const plans = Object.fromEntries((Object.entries(asset.plans) as [AssetBook, Plan][]).map(([book, plan]) => [book, scaled(book, plan)])) as Plans
  const copies = (id: number) => (part: Asset) => part.events.find((e) => e.data.copyOf === id)
  const events = asset.events.filter((e) => ['cost', 'life', 'value', 'transfer', 'complete'].includes(e.type)).map((e) => ({
    ...e, entryIds: [], amount: share(net(e.amount, (p) => copies(e.id)(p)?.amount)),
    data: { ...e.data, copyOf: e.id, ...(e.data.value !== undefined ? { value: share(net(e.data.value, (p) => copies(e.id)(p)?.data.value)) } : {}) },
  }))
  const cost = i.cost - sum(events.filter((e) => e.type === 'cost' && !e.data.books).map((e) => e.amount))
  const number = `${asset.number}-${asset.parts.length + 1}`
  const id = db.insert('assets', {
    clientId: client.id, number, name: i.name, account: asset.account, type: asset.type, state: asset.state, acquired: asset.acquired, cost, takeoverDate: asset.takeoverDate, plans: JSON.stringify(plans),
    cost1: asset.cost1, cost2: asset.cost2, costSplit: JSON.stringify(asset.costSplit), location: asset.location, supplier: asset.supplier, documentNo: asset.documentNo, documentId: asset.documentId, afaNo: asset.afaNo,
    parentId: asset.id, splitDate: i.date, createdAt: new Date().toISOString(), createdBy: userId,
  })
  for (const e of events) addEvent(db, client.id, id, e, userId)
  addEvent(db, client.id, asset.id, { type: 'split', date: i.date, amount: -i.cost, data: { childId: id }, note: i.name }, userId)
  const child = getAsset(db, client.id, id)
  moveBookings(db, client, asset, child)
  return child
}

interface BookingRow {
  id: number
  fiscalYearId: number
  start: string
  end: string
  to: string
  kind: 'plan' | 'special' | 'reduction' | 'down' | 'up'
  book: 'all' | 'tax' | 'calc'
  amount: Cents
  runId: number | null
  eventId: number | null
  entryId: number
}

/** The part gets the booked depreciation its own plan had by the day of each run. */
function moveBookings(db: Db, client: Client, asset: Asset, child: Asset): void {
  const rows = db.all<BookingRow>(
    `SELECT b.id, b.fiscalYearId, y.start, y."end", COALESCE(r."to", e.date) AS "to", b.kind, b.book, b.amount, b.runId, b.eventId, b.entryId FROM assetBookings b
       JOIN fiscalYears y ON y.id = b.fiscalYearId JOIN entries e ON e.id = b.entryId LEFT JOIN assetRuns r ON r.id = b.runId
     WHERE b.clientId = ? AND b.source = 'asset' AND b.refId = ? AND NOT EXISTS (SELECT 1 FROM entries x WHERE x.reversalOf = b.entryId) ORDER BY y.start, "to", b.id`, [client.id, asset.id])
  const main = mainBook(client)
  const options = trackOptions(db, client)
  const tracks = new Map<AssetBook, ReturnType<typeof trackOf>>()
  const planned = (book: AssetBook, kind: BookingRow['kind'], from: string, to: string): Cents => {
    const t = tracks.get(book) ?? tracks.set(book, trackOf(child, book, options)).get(book)!
    if (kind === 'reduction') return -sum(t.moves.filter((m) => m.reduction && m.date >= from && m.date <= to).map((m) => m.amount))
    return flowBetween(t, from, to)[kind]
  }
  const target = (r: BookingRow): Cents => {
    if (r.book === 'calc') return child.plans.calc ? planned('calc', 'plan', r.start, r.to) + planned('calc', 'special', r.start, r.to) : 0
    const base = planned(main, r.kind, r.start, r.to)
    return r.book === 'all' ? base : planned('tax', r.kind, r.start, r.to) - base
  }
  const moved = new Map<string, Cents>()
  const groups = Map.groupBy(rows, (r) => `${bookedKey('asset' satisfies DueSource, asset.id, r.kind, r.book)}:${r.fiscalYearId}:${r.runId ?? `e${r.entryId}`}`)
  for (const list of groups.values()) {
    const first = list[0]!
    const key = `${first.kind}:${first.book}:${first.fiscalYearId}`
    const amount = target(first) - (moved.get(key) ?? 0)
    moved.set(key, target(first))
    allocate(amount, list.map((r) => Math.abs(r.amount) || 1)).forEach((part, n) => {
      if (!part) return
      const { fiscalYearId, kind, book, runId, eventId, entryId, id, amount: before } = list[n]!
      db.update('assetBookings', id, { amount: before - part })
      db.insert('assetBookings', { clientId: client.id, fiscalYearId, source: 'asset', refId: child.id, kind, book, amount: part, runId, eventId, entryId })
    })
  }
}

/** Puts a part back into the asset it came from. */
export function joinPart(db: Db, clientId: number, child: Asset): void {
  for (const b of db.all<{ id: number; fiscalYearId: number; kind: string; book: string; entryId: number; amount: number }>("SELECT id, fiscalYearId, kind, book, entryId, amount FROM assetBookings WHERE clientId = ? AND source = 'asset' AND refId = ?", [clientId, child.id])) {
    const home = db.one<{ id: number; amount: number }>("SELECT id, amount FROM assetBookings WHERE clientId = ? AND source = 'asset' AND refId = ? AND fiscalYearId = ? AND kind = ? AND book = ? AND entryId = ?", [clientId, child.parentId, b.fiscalYearId, b.kind, b.book, b.entryId])
    if (home) {
      db.update('assetBookings', home.id, { amount: home.amount + b.amount })
      db.remove('assetBookings', b.id)
    } else db.update('assetBookings', b.id, { refId: child.parentId })
  }
  checkJson(db, 'Vorgang an einer Anlage', 'assetEvents', 'data', "clientId = $clientId AND assetId = $id AND type = 'split'", { clientId, id: child.parentId! })
  db.run("DELETE FROM assetEvents WHERE clientId = ? AND assetId = ? AND type = 'split' AND json_extract(data, '$.childId') = ?", [clientId, child.parentId, child.id])
  db.run('DELETE FROM assets WHERE id = ? AND clientId = ?', [child.id, clientId])
}
