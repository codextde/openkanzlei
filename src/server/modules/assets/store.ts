import { ownBooks, ownPlan, type OwnBook, type OwnValuation } from '../../../core/assets/ownValuation.ts'
import { getClient } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { type FiscalCalendar, fiscalCalendar } from '../../../core/assets/years.ts'
import { clientSetting, fiscalYears } from '../clients/index.ts'
import { getDocument } from '../files/service.ts'
import { type Asset, type AssetBook, type AssetEventRow, bookNames, type Plans } from './types.ts'

type Raw = Omit<Asset, 'plans' | 'defaults' | 'costSplit' | 'events' | 'parts'> & { plans: string; costSplit: string }
type RawEvent = Omit<AssetEventRow, 'data' | 'entryIds'> & { data: string; entryIds: string }

/** All assets of a client with their events and cut-off parts. */
export function loadAssets(db: Db, clientId: number): Asset[] {
  const events = new Map<number, AssetEventRow[]>()
  for (const e of readRows('Vorgang an einer Anlage', db.all<RawEvent>('SELECT id, assetId, type, date, amount, data, entryIds, note, createdAt FROM assetEvents WHERE clientId = ? ORDER BY date, id', [clientId]), (e): AssetEventRow => ({ ...e, data: json(e.data, {}), entryIds: json(e.entryIds, []) }))) {
    events.set(e.assetId, [...(events.get(e.assetId) ?? []), e])
  }
  const settings = assetSettings(getClient(db, clientId))
  const all = readRows('Anlage', db.all<Raw>('SELECT * FROM assets WHERE clientId = ? ORDER BY number', [clientId]), (r): Asset => ({ ...r, ...plansOf(settings, r.type, json(r.plans, {})), costSplit: json(r.costSplit, []), events: events.get(r.id) ?? [], parts: [] }))
  const byId = new Map(all.map((x) => [x.id, x]))
  for (const x of all) if (x.parentId) byId.get(x.parentId)?.parts.push(x)
  return all
}

export function getAsset(db: Db, clientId: number, id: number): Asset {
  const found = loadAssets(db, clientId).find((x) => x.id === id)
  if (!found) throw new AppError('Diese Anlage gibt es nicht.', undefined, 404)
  return found
}

export const calendarOf = (db: Db, clientId: number): FiscalCalendar => fiscalCalendar(fiscalYears(db, clientId))

export interface AssetSettings {
  /** Low-value assets and pools leave the schedule once they are written off. */
  lowValueGone: boolean
  /** First free number is offered from here. */
  firstNumber: number
  /** A third valuation for the group, with the rate for its deferred tax. */
  ifrs: boolean
  ifrsTaxRate: number
  /** Up to two further valuations of the firm. */
  own: Partial<Record<OwnBook, OwnValuation>>
}
const defaults: AssetSettings = { lowValueGone: true, firstNumber: 1001, ifrs: false, ifrsTaxRate: 30, own: {} }
export const assetSettings = (client: Client): AssetSettings => clientSetting(client, 'assets', defaults)

export const bookName = (client: Client, book: AssetBook): string => assetSettings(client).own[book as OwnBook]?.name ?? bookNames[book]
/** Valuations a client keeps, in the order they are shown. */
export function clientBooks(client: Client): AssetBook[] {
  const { ifrs, own } = assetSettings(client)
  return [...(client.profitMethod === 'bilanz' ? ['hgb' as const] : []), 'tax', ...(ifrs ? ['ifrs' as const] : []), 'calc', ...ownBooks.filter((b) => own[b])]
}
/** The plans of an asset and those that follow from the valuations of the firm. */
export function plansOf(settings: AssetSettings, type: Asset['type'], plans: Plans): Pick<Asset, 'plans' | 'defaults'> {
  const main = plans.hgb ?? plans.tax
  const defaults: Plans = {}
  for (const book of ownBooks) {
    const derived = main && settings.own[book] && ownPlan(settings.own[book], type, main)
    if (derived) defaults[book] = derived
  }
  return { plans, defaults }
}

/** Next inventory number: the highest plain number plus one. */
export function nextNumber(db: Db, client: Client): string {
  const highest = db.value<number>("SELECT MAX(CAST(number AS INTEGER)) FROM assets WHERE clientId = ? AND number NOT GLOB '*[^0-9]*'", [client.id])
  return String(highest ? highest + 1 : assetSettings(client).firstNumber)
}

export function addEvent(db: Db, clientId: number, assetId: number, e: Pick<AssetEventRow, 'type' | 'date'> & Partial<Pick<AssetEventRow, 'amount' | 'data' | 'entryIds' | 'note'>>, userId: number | null): number {
  return db.insert('assetEvents', { clientId, assetId, type: e.type, date: e.date, amount: e.amount ?? 0, data: JSON.stringify(e.data ?? {}), entryIds: JSON.stringify(e.entryIds ?? []), note: e.note ?? null, createdAt: new Date().toISOString(), createdBy: userId })
}

/** A linked document has to belong to the client. A link that was there before may stay, also when the document is in the bin by now. */
export function checkDocument(db: Db, clientId: number, id: number | null, before: number | null = null): void {
  if (id !== null && id !== before) getDocument(db, clientId, id)
}
