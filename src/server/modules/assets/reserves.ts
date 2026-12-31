import {
  costReduction, holdingEnd, purchaseWindow, releaseSurcharge, replaceable, reserveAge, reserveEnd, reserveFor, type ReserveKind, type ReserveObject, reserveSources, reserveTargets, type ReserveTerms, shareLimit, taxablePart,
} from '../../../core/assets/reserves.ts'
import type { FiscalCalendar } from '../../../core/assets/years.ts'
import { formatDate } from '../../../core/dates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { type Cents, formatEuro, sum } from '../../../core/money.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, corporations } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { fiscalYear } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { post } from '../ledger/service.ts'
import { type AccountKey, isShare, standardAccount } from './accounts.ts'
import type { OffBalanceRow } from './deductions.ts'
import { dropEntries } from './entries.ts'
import { openYear, type Scope } from './events.ts'
import { checkDay, checkPlans, trackOptions } from './register.ts'
import { addEvent, calendarOf, getAsset, loadAssets } from './store.ts'
import { type Asset, mainBook } from './types.ts'
import { costAt, inServiceSince, trackOf, valueBefore, valueOut } from './valuation.ts'

interface ReserveRow {
  id: number
  kind: ReserveKind
  sold: ReserveObject
  name: string
  /** Day of the sale or loss. */
  date: string
  assetId: number | null
  price: Cents
  costs: Cents
  bookValue: Cents
  /** Favoured gain. What goes onto assets in the same year never reaches the reserve. */
  amount: Cents
  /** Was in the opening balance when the client came. */
  carried: number
  urban: number
  building: number
  extended: number
  reason: string | null
  note: string | null
}
export interface ReserveUse {
  id: number
  reserveId: number
  kind: 'transfer' | 'release'
  date: string
  amount: Cents
  /** What the cost of the asset fell by. */
  reduction: Cents
  surcharge: Cents
  assetId: number | null
  asset: string | null
  eventId: number | null
  entryIds: number[]
  note: string | null
}
export interface Reserve extends ReserveRow {
  terms: ReserveTerms
  law: string
  entryIds: number[]
  uses: ReserveUse[]
  open: Cents
  /** Last day for the balance sheet. */
  end: string
  /** Last day to buy shares or movables; only for § 6b Abs. 10 EStG. */
  shareEnd: string | null
}

const laws: Record<ReserveKind, string> = { gain: '§ 6b EStG', shares: '§ 6b Abs. 10 EStG', replacement: 'R 6.6 Abs. 4 EStR', damage: 'R 6.6 Abs. 7 EStR' }
const lawOf = (client: Client, kind: ReserveKind) => (kind === 'gain' && mainBook(client) === 'tax' ? '§ 6c EStG' : laws[kind])
const accountKeys: Record<ReserveKind, [reserve: AccountKey, expense: AccountKey, income: AccountKey]> = {
  gain: ['reserve', 'toReserve', 'fromReserve'], shares: ['reserve', 'toReserveShares', 'fromReserveShares'],
  replacement: ['reserveReplacement', 'toReserveReplacement', 'fromReserveReplacement'], damage: ['reserveReplacement', 'toReserveReplacement', 'fromReserveReplacement'],
}

export function loadReserves(db: Db, client: Client): Reserve[] {
  const calendar = calendarOf(db, client.id)
  const uses = Map.groupBy(
    readRows('Übertragung einer Rücklage', db.all<Omit<ReserveUse, 'entryIds'> & { entryIds: string }>("SELECT id, reserveId, kind, date, amount, reduction, surcharge, assetId, (SELECT number || ' ' || name FROM assets a WHERE a.id = u.assetId) AS asset, eventId, entryIds, note FROM assetReserveUses u WHERE clientId = ? ORDER BY date, id", [client.id]), (u): ReserveUse => ({ ...u, entryIds: json<number[]>(u.entryIds, []) })),
    (u) => u.reserveId)
  return readRows('Rücklage', db.all<ReserveRow & { entryIds: string }>('SELECT id, kind, sold, name, date, assetId, price, costs, bookValue, amount, carried, urban, building, extended, reason, note, entryIds FROM assetReserves WHERE clientId = ? ORDER BY date, id', [client.id]), (r) => {
    const terms: ReserveTerms = { kind: r.kind, sold: r.sold, urban: Boolean(r.urban), building: Boolean(r.building), extended: Boolean(r.extended) }
    const own = uses.get(r.id) ?? []
    return {
      ...r, terms, law: lawOf(client, r.kind), entryIds: json<number[]>(r.entryIds, []), uses: own, open: r.amount - sum(own.map((u) => u.amount)),
      end: reserveEnd(terms, r.date, calendar), shareEnd: r.kind === 'shares' ? purchaseWindow(terms, 'shares', r.date, calendar).to : null,
    }
  })
}
export function getReserve(db: Db, client: Client, id: number): Reserve {
  const found = loadReserves(db, client).find((r) => r.id === id)
  if (!found) throw new AppError('Diese Rücklage gibt es nicht.', undefined, 404)
  return found
}

export function objectOf(chart: Chart, asset: Pick<Asset, 'type' | 'account'>): ReserveObject | null {
  if (asset.type === 'land' || asset.type === 'building' || asset.type === 'movable') return asset.type
  return isShare(chart, asset.account) ? 'shares' : null
}
/** Growth and vessels are cards of movable assets. */
function targetOf(chart: Chart, terms: ReserveTerms, asset: Asset): ReserveObject | null {
  const object = objectOf(chart, asset)
  return reserveTargets(terms).find((t) => t === object || (object === 'movable' && (t === 'growth' || t === 'vessel'))) ?? null
}

export interface Candidate {
  assetId: number
  name: string
  date: string
  kinds: ReserveKind[]
  sold: ReserveObject
  price: Cents
  bookValue: Cents
  gain: Cents
  /** Why § 6b EStG does not fit as it stands. */
  problem: string | null
}
/** Sales and losses with a gain in the tax books that could go into a reserve. */
export function reserveCandidates(db: Db, client: Client): Candidate[] {
  const chart = getChart(db, client)
  const options = trackOptions(db, client)
  const used = new Set(loadReserves(db, client).map((r) => r.assetId))
  return loadAssets(db, client.id).flatMap((a): Candidate[] => {
    const sold = objectOf(chart, a)
    const event = a.events.findLast((e) => e.type === 'disposal')
    if (!a.disposalDate || !event || !sold || used.has(a.id) || a.disposalKind === 'withdrawal' || a.disposalKind === 'scrap') return []
    const track = trackOf(a, 'tax', options)
    if (track.plan.method.kind === 'pool') return []
    const price = event.data.net ?? event.amount
    const bookValue = valueOut(track)
    if (price <= bookValue) return []
    const lost = a.disposalKind === 'loss'
    // A plain sale of a machine leaves no reserve; land may be sold to avoid an expropriation (R 6.6 Abs. 1 EStR)
    const kinds: ReserveKind[] = lost ? ['replacement'] : sold === 'land' || sold === 'building' ? ['gain', 'replacement'] : sold === 'shares' && !corporations.includes(client.legalForm) ? ['shares'] : []
    if (!kinds.length) return []
    const since = holdingEnd(a.acquired)
    return [{ assetId: a.id, name: `${a.number} ${a.name}`, date: a.disposalDate, kinds, sold, price, bookValue, gain: price - bookValue, problem: !lost && a.disposalDate < since ? `Erst seit dem ${formatDate(a.acquired)} im Betrieb, nötig sind sechs Jahre (§ 6b Abs. 4 Satz 1 Nr. 2 EStG).` : null }]
  }).sort((a, b) => b.date.localeCompare(a.date))
}

const line = (s: Scope, id: number, date: string, amount: Cents, debit: string, credit: string, text: string, phase: EntryInput['phase'] = 'close'): EntryInput =>
  ({ date, amount, side: 'S', account: debit, contra: credit, taxKey: null, text: text.slice(0, 60), book: mainBook(s.client) === 'hgb' ? 'tax' : 'all', phase, origin: `asset:reserve:${id}` })
const book = (s: Scope, entries: EntryInput[]) => post(s.db, s.client.id, entries, { origin: 'assets', batchName: 'Steuerliche Rücklagen', userId: s.userId })

export interface ReserveInput {
  kind: ReserveKind
  sold: ReserveObject
  name: string
  date: string
  assetId: number | null
  /** Price or compensation without VAT, costs of the sale, book value in the tax books. */
  price: Cents
  costs: Cents
  bookValue: Cents
  amount: Cents
  carried: boolean
  urban: boolean
  reason: string | null
  note: string | null
}
export interface ReserveResult {
  id: number
  entryIds: number[]
}

/** Puts a gain into a reserve at the end of the fiscal year of the sale. Only the tax books know it. */
export function saveReserve(s: Scope, i: ReserveInput): ReserveResult {
  const { db, client } = s
  if (!reserveSources[i.kind].includes(i.sold)) throw new AppError('Dieses Wirtschaftsgut passt nicht zu der Vorschrift.', 'sold')
  if (i.kind === 'shares' && corporations.includes(client.legalForm)) throw new AppError('§ 6b Abs. 10 EStG gilt nicht für Körperschaften. Ihre Gewinne aus Anteilen stellt § 8b KStG frei.', 'kind')
  const favoured = i.kind === 'damage' ? i.price : i.price - i.costs - i.bookValue
  if (i.amount <= 0 || (!i.carried && i.amount > favoured)) throw new AppError(favoured > 0 || i.carried ? `Höchstens ${formatEuro(favoured)}: Preis weniger Kosten und Buchwert.` : 'Es ist kein Gewinn entstanden.', 'amount')
  if (i.kind !== 'gain' && i.kind !== 'shares' && !i.reason) throw new AppError('Bitte den Grund nennen, etwa Brand, Diebstahl oder Enteignung.', 'reason')
  if (i.urban && !i.reason) throw new AppError('Bitte die Bescheinigung der Behörde nennen (§ 6b Abs. 9 EStG).', 'reason')
  const all = loadReserves(db, client)
  if (i.assetId) {
    const asset = getAsset(db, client.id, i.assetId)
    if (asset.disposalDate !== i.date) throw new AppError('Diese Anlage ist an dem Tag nicht abgegangen.', 'assetId')
    if (all.some((r) => r.assetId === asset.id)) throw new AppError('Zu diesem Abgang gibt es schon eine Rücklage.', 'assetId')
    if ((i.kind === 'gain' || i.kind === 'shares') && asset.disposalKind !== 'sale') throw new AppError('§ 6b EStG setzt eine Veräußerung voraus (R 6b.1 Abs. 1 EStR). Bei höherer Gewalt gilt R 6.6 EStR.', 'kind')
    if ((i.kind === 'gain' || i.kind === 'shares') && i.date < holdingEnd(asset.acquired, i.urban) && !i.reason) throw new AppError(`Die Anlage gehört erst seit dem ${formatDate(asset.acquired)} zum Betrieb. Nötig sind ${i.urban ? 'zwei' : 'sechs'} Jahre. Zählt die Zeit eines Vorgängers mit, nennen Sie bitte den Grund.`, 'reason')
  }
  const calendar = calendarOf(db, client.id)
  if (i.kind === 'shares') {
    const year = calendar.at(i.date)
    const limit = shareLimit(year.from)
    const other = sum(all.filter((r) => r.kind === 'shares' && r.date >= year.from && r.date <= year.to).map((r) => r.amount))
    if (other + i.amount > limit) throw new AppError(`Je Person und Jahr sind höchstens ${formatEuro(limit)} begünstigt (§ 6b Abs. 10 Satz 1 EStG)${other ? `, davon sind ${formatEuro(other)} verbraucht` : ''}.`, 'amount')
  }
  const id = db.insert('assetReserves', { ...i, clientId: client.id, createdAt: new Date().toISOString(), createdBy: s.userId })
  if (i.carried) return { id, entryIds: [] }
  const fy = openYear(s, i.date)
  const chart = getChart(db, client)
  const [reserve, expense] = accountKeys[i.kind]
  const entryIds = book(s, [line(s, id, fy.end, i.amount, standardAccount(chart, expense), standardAccount(chart, reserve), `Rücklage ${lawOf(client, i.kind)} ${i.name}`)])
  db.update('assetReserves', id, { entryIds: JSON.stringify(entryIds) })
  return { id, entryIds }
}

/** What an asset can take over from a reserve: how much of the reserve, and from which day. */
function capacity(s: Scope, r: Reserve, asset: Asset, calendar: FiscalCalendar): { target: ReserveObject; date: string; most: Cents; problem: string | null } | null {
  const chart = getChart(s.db, s.client)
  const target = targetOf(chart, r.terms, asset)
  if (!target || asset.id === r.assetId || asset.state !== 'active' || (r.kind === 'shares' && target === 'movable' && trackOf(asset, 'tax', trackOptions(s.db, s.client)).plan.method.kind === 'none')) return null
  const bought = inServiceSince(asset)
  const window = purchaseWindow(r.terms, target, r.date, calendar)
  if (bought < window.from || bought > window.to) return null
  const sale = calendar.at(r.date)
  const early = calendar.at(bought).index < sale.index
  if (r.carried && calendar.at(bought).index <= sale.index) return null
  const date = early ? sale.from : bought
  const track = trackOf(asset, 'tax', trackOptions(s.db, s.client))
  // Bought in the year before: the book value at its end takes the place of the cost (§ 6b Abs. 5 EStG)
  const cost = early ? valueBefore(track, sale.from) : costAt(track, calendar.at(date).to)
  let most = Math.min(r.open, reserveFor(r.kind, target, cost))
  if (r.kind === 'replacement') {
    const moved = r.uses.filter((u) => u.kind === 'transfer')
    const costs = sum([...new Set([asset.id, ...moved.map((u) => u.assetId!)])].map((id) => costBefore(s, id)))
    most = Math.min(most, replaceable(r.amount, r.price, costs) - sum(moved.map((u) => u.amount)))
  }
  return { target, date, most: Math.max(0, most), problem: r.kind === 'replacement' && most < r.open && most < cost ? 'Der Ersatz kostet weniger als die Entschädigung. Die stillen Reserven gehen nur im selben Verhältnis über (H 6.6 Abs. 3 EStH).' : null }
}
/** Cost in the tax books before reserves were moved onto the asset. */
function costBefore(s: Scope, assetId: number): Cents {
  const asset = getAsset(s.db, s.client.id, assetId)
  return sum(trackOf(asset, 'tax', trackOptions(s.db, s.client)).moves.map((m) => m.amount)) - sum(asset.events.filter((e) => e.data.reserveId).map((e) => e.amount))
}

export interface Target {
  assetId: number
  name: string
  date: string
  cost: Cents
  most: Cents
  problem: string | null
}
export function reserveTargetsFor(s: Scope, r: Reserve): Target[] {
  const calendar = calendarOf(s.db, s.client.id)
  return loadAssets(s.db, s.client.id).flatMap((a): Target[] => {
    const c = r.open > 0 ? capacity(s, r, a, calendar) : null
    return c && c.most > 0 ? [{ assetId: a.id, name: `${a.number} ${a.name}`, date: inServiceSince(a), cost: costBefore(s, a.id), most: c.most, problem: c.problem }] : []
  })
}

/** Moves hidden reserves onto a new asset: its cost falls in the tax books, and with it the depreciation (§ 6b Abs. 6 EStG). */
export function transferReserve(s: Scope, id: number, i: { assetId: number; amount: Cents; note: string | null }): ReserveResult {
  const { db, client } = s
  const r = getReserve(db, client, id)
  const asset = getAsset(db, client.id, i.assetId)
  const calendar = calendarOf(db, client.id)
  const c = capacity(s, r, asset, calendar)
  if (!c) throw new AppError('Auf diese Anlage lässt sich die Rücklage nicht übertragen. Art oder Tag der Anschaffung passen nicht.', 'assetId')
  if (i.amount <= 0 || i.amount > c.most) throw new AppError(`Höchstens ${formatEuro(c.most)}.${c.problem ? ` ${c.problem}` : ''}`, 'amount')
  checkDay(asset, c.date)
  openYear(s, c.date)
  const reduction = costReduction(r.kind, c.target, i.amount)
  const eventId = addEvent(db, client.id, asset.id, { type: 'cost', date: c.date, amount: -reduction, data: { books: ['tax'], reserveId: r.id }, note: `Stille Reserven aus ${r.name}, ${r.law}` }, s.userId)
  checkPlans(db, client, getAsset(db, client.id, asset.id))
  const useId = db.insert('assetReserveUses', { clientId: client.id, reserveId: r.id, kind: 'transfer', date: c.date, amount: i.amount, reduction, assetId: asset.id, eventId, note: i.note, createdAt: new Date().toISOString(), createdBy: s.userId })
  const chart = getChart(db, client)
  const [reserve, expense, income] = accountKeys[r.kind].map((key) => standardAccount(chart, key)) as [string, string, string]
  const text = `${r.law} auf ${asset.number} ${asset.name}`
  const sameYear = calendar.at(c.date).index === calendar.at(r.date).index
  const entryIds = book(s, r.kind === 'replacement'
    ? [line(s, id, c.date, i.amount, reserve, asset.account, text, 'run')]
    // The reserve ends as income, the deduction is an expense of the same amount (§ 6b Abs. 3 Satz 4 EStG); in the year of the sale it never came to be
    : [sameYear ? line(s, id, calendar.at(c.date).to, i.amount, reserve, expense, text) : line(s, id, c.date, i.amount, reserve, income, text, 'run'), line(s, id, c.date, reduction, standardAccount(chart, 'reserveCost'), asset.account, text, 'run')])
  db.update('assetReserveUses', useId, { entryIds: JSON.stringify(entryIds) })
  db.update('assetEvents', eventId, { entryIds: JSON.stringify(entryIds) })
  return { id, entryIds }
}

/** Ends a reserve without a new asset, with the addition of 6 % a year outside the balance sheet (§ 6b Abs. 7 EStG). */
export function releaseReserve(s: Scope, id: number, i: { amount: Cents; fiscalYearId: number; note: string | null }): ReserveResult & { surcharge: Cents; years: number } {
  const { db, client } = s
  const r = getReserve(db, client, id)
  const fy = openYear(s, fiscalYear(db, client.id, i.fiscalYearId).end)
  if (i.amount <= 0 || i.amount > r.open) throw new AppError(`Offen sind noch ${formatEuro(r.open)}.`, 'amount')
  const years = reserveAge(r.date, fy.end, calendarOf(db, client.id))
  if (years < 0) throw new AppError(`Die Rücklage gibt es erst seit dem ${formatDate(r.date)}.`)
  const surcharge = releaseSurcharge(r.kind, i.amount, years)
  const chart = getChart(db, client)
  const [reserve, expense, income] = accountKeys[r.kind].map((key) => standardAccount(chart, key)) as [string, string, string]
  const entryIds = book(s, [
    line(s, id, fy.end, i.amount, reserve, years ? income : expense, `Auflösung ${r.law} ${r.name}`),
    ...(surcharge ? [line(s, id, fy.end, surcharge, standardAccount(chart, 'surcharge'), standardAccount(chart, 'surchargeContra'), `Gewinnzuschlag ${r.law} ${r.name}`)] : []),
  ])
  db.insert('assetReserveUses', { clientId: client.id, reserveId: r.id, kind: 'release', date: fy.end, amount: i.amount, surcharge, entryIds: JSON.stringify(entryIds), note: i.note, createdAt: new Date().toISOString(), createdBy: s.userId })
  return { id, entryIds, surcharge, years }
}

export function undoReserveUse(s: Scope, useId: number): Reserve {
  const { db, client } = s
  const r = loadReserves(db, client).find((x) => x.uses.some((u) => u.id === useId))
  const use = r?.uses.find((u) => u.id === useId)
  if (!r || !use) throw new AppError('Diesen Vorgang gibt es nicht.', undefined, 404)
  openYear(s, use.date)
  if (use.assetId && getAsset(db, client.id, use.assetId).disposalDate) throw new AppError('Die Anlage ist schon abgegangen. Bitte zuerst den Abgang zurücknehmen.')
  dropEntries(db, client.id, use.entryIds, s.userId)
  if (use.eventId) db.run('DELETE FROM assetEvents WHERE id = ? AND clientId = ?', [use.eventId, client.id])
  db.remove('assetReserveUses', use.id)
  return r
}
export function removeReserve(s: Scope, id: number): Reserve {
  const r = getReserve(s.db, s.client, id)
  if (r.uses.length) throw new AppError('Diese Rücklage ist schon verwendet. Bitte zuerst die Vorgänge zurücknehmen.')
  if (!r.carried) openYear(s, r.date)
  dropEntries(s.db, s.client.id, r.entryIds, s.userId)
  s.db.remove('assetReserves', r.id)
  return r
}

export interface ReserveYear {
  opening: Cents
  formed: Cents
  transferred: Cents
  released: Cents
  closing: Cents
  surcharge: Cents
}
/** Development of a reserve in a fiscal year. */
export function reserveYear(r: Reserve, from: string, to: string): ReserveYear {
  const uses = (kind: ReserveUse['kind'], start: string, end: string) => r.uses.filter((u) => u.kind === kind && u.date >= start && u.date <= end)
  const all = (list: ReserveUse[]) => sum(list.map((u) => u.amount))
  const opening = r.date < from ? r.amount - all(r.uses.filter((u) => u.date < from)) : 0
  const isNew = r.date >= from && r.date <= to
  const transferred = all(uses('transfer', from, to))
  const released = all(uses('release', from, to))
  // What went onto assets in the year of the sale never was in the reserve
  const formed = isNew ? r.amount - transferred - released : 0
  return { opening, formed, transferred: isNew ? 0 : transferred, released: isNew ? 0 : released, closing: opening + formed - (isNew ? 0 : transferred + released), surcharge: sum(uses('release', from, to).map((u) => u.surcharge)) }
}

/** Additions outside the balance sheet: the surcharge, and the exempt part of what the reserve for shares moved through the profit and loss account. */
export function reserveCorrections(db: Db, client: Client, from: string, to: string): OffBalanceRow[] {
  return loadReserves(db, client).flatMap((r): OffBalanceRow[] => {
    const y = reserveYear(r, from, to)
    const rows: OffBalanceRow[] = y.surcharge ? [{ law: r.kind === 'shares' ? '§ 6b Abs. 10 Satz 9 EStG' : '§ 6b Abs. 7 EStG', label: `Gewinnzuschlag ${r.name}`, amount: y.surcharge }] : []
    if (r.kind === 'shares') {
      const exempt = (amount: Cents) => amount - taxablePart('shares', amount)
      const ontoShares = sum(r.uses.filter((u) => u.kind === 'transfer' && u.reduction === u.amount && u.date >= from && u.date <= to).map((u) => u.amount))
      const amount = exempt(r.carried && r.date >= from ? 0 : y.formed) - exempt(y.transferred + y.released) + exempt(ontoShares)
      if (amount) rows.push({ law: '§ 3 Nr. 40, § 3c Abs. 2 EStG', label: `Steuerfreier Teil der Rücklage ${r.name}`, amount })
    }
    return rows
  })
}
