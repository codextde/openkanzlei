import { ownBooks } from '../../../core/assets/ownValuation.ts'
import { fiscalCalendar } from '../../../core/assets/years.ts'
import { formatDate } from '../../../core/dates.ts'
import { formatEuro, sum } from '../../../core/money.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { type FiscalYear, fiscalYears } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { familyOf, underConstruction } from './accounts.ts'
import { assetSettings, bookName, calendarOf, checkDocument, getAsset, nextNumber } from './store.ts'
import { type Asset, type AssetBook, type AssetInput, type AssetType, mainBook, zAsset } from './types.ts'
import { trackOf, type TrackOptions, valueAt } from './valuation.ts'

export const trackOptions = (db: Db, client: Client): TrackOptions => ({ calendar: calendarOf(db, client.id), lowValueGone: assetSettings(client).lowValueGone })

/** What kind of asset an account holds. */
export function typeForAccount(chart: Chart, nr: string): AssetType {
  const account = chart.get(nr)
  const position = account?.hgb ?? ''
  if (familyOf(chart, nr) === 'financial') return 'financial'
  if (position === 'aktiva.A.I.3') return 'goodwill'
  if (familyOf(chart, nr) === 'intangible') return 'intangible'
  if (position === 'aktiva.A.II.1') return account?.afa ? 'building' : 'land'
  return 'movable'
}

/** Runs every plan once, so that a wrong one is refused while somebody can still fix it. */
export function checkPlans(db: Db, client: Client, asset: Asset): void {
  const main = mainBook(client)
  if (!asset.plans[main]) throw new AppError(`Der Abschreibungsplan für „${bookName(client, main)}“ fehlt.`, 'plans')
  if (asset.plans.hgb?.special || asset.plans.hgb?.reduction) throw new AppError('Sonderabschreibungen und Kürzungen nach § 7g EStG gelten nur steuerlich. Bitte im Plan für das Steuerrecht eintragen.', 'plans')
  for (const book of ['hgb', 'ifrs'] as const) if (asset.plans[book]?.method.kind === 'monument') throw new AppError('Erhöhte Absetzungen nach § 7h und § 7i EStG gelten nur steuerlich. Bitte im Plan für das Steuerrecht eintragen.', 'plans')
  if (asset.plans.ifrs?.special || asset.plans.ifrs?.reduction) throw new AppError('IFRS kennt keine steuerlichen Abschreibungen.', 'plans')
  for (const book of ownBooks) if (asset.plans[book]?.special || asset.plans[book]?.reduction || asset.plans[book]?.method.kind === 'monument') throw new AppError(`Steuerliche Sonderabschreibungen gibt es unter „${bookName(client, book)}“ nicht. Bitte im Plan für das Steuerrecht eintragen.`, 'plans')
  const books = new Set<AssetBook>([main, 'tax', ...(Object.keys(asset.defaults) as AssetBook[]), ...(Object.keys(asset.plans) as AssetBook[])])
  for (const book of books) {
    trackOf(asset, book, trackOptions(db, client))
    // A plan the tax book only borrows must be allowed there too
    if (book === 'tax' && !asset.plans.tax && asset.plans.hgb && asset.state === 'active') {
      try {
        trackOf({ ...asset, plans: { tax: asset.plans.hgb } }, 'tax', trackOptions(db, client))
      } catch (error) {
        throw new AppError(`${(error as Error).message} Bitte für das Steuerrecht einen eigenen Plan anlegen.`, 'plans')
      }
    }
  }
}

function checkTakeover(years: FiscalYear[], asset: Pick<Asset, 'takeoverDate' | 'acquired' | 'plans'>): void {
  if (!asset.takeoverDate) {
    if (Object.values(asset.plans).some((p) => p?.takeover)) throw new AppError('Zum übernommenen Buchwert fehlt der Tag der Übernahme.', 'takeoverDate')
    return
  }
  if (!years.some((y) => y.start === asset.takeoverDate)) throw new AppError('Die Übernahme muss auf den ersten Tag eines Wirtschaftsjahres fallen.', 'takeoverDate')
  const calendar = fiscalCalendar(years)
  if (calendar.at(asset.acquired).year >= calendar.at(asset.takeoverDate).year) throw new AppError('Die Anlage ist erst im Jahr der Übernahme angeschafft. Bitte ohne Übernahme erfassen.', 'takeoverDate')
}

/** Years before the last one with bookings: their book values must not move any more. */
function settledValues(db: Db, client: Client, asset: Asset): { year: FiscalYear; book: AssetBook; value: number }[] {
  const ids = db.all<{ fiscalYearId: number }>("SELECT DISTINCT fiscalYearId FROM assetBookings WHERE clientId = ? AND source = 'asset' AND refId = ?", [client.id, asset.id]).map((r) => r.fiscalYearId)
  const booked = fiscalYears(db, client.id).filter((y) => ids.includes(y.id))
  const settled = booked.filter((y) => y.status === 'closed' || y !== booked[0])
  if (!settled.length) return []
  return ([mainBook(client), 'tax'] as AssetBook[]).flatMap((book) => {
    const t = trackOf(asset, book, trackOptions(db, client))
    return settled.map((year) => ({ year, book, value: valueAt(t, year.end) }))
  })
}
function keepSettled(db: Db, client: Client, before: ReturnType<typeof settledValues>, asset: Asset): void {
  for (const { year, book, value } of before) {
    const now = valueAt(trackOf(asset, book, trackOptions(db, client)), year.end)
    if (now !== value) throw new AppError(`Die Änderung verschiebt den Buchwert zum ${formatDate(year.end)} (${bookName(client, book)}) von ${formatEuro(value)} auf ${formatEuro(now)}. Dieses Jahr ist gebucht. Für eine andere Restlaufzeit ab jetzt gibt es „Neue Nutzungsdauer“.`, 'plans')
  }
}

export interface SaveOptions {
  id?: number
  userId?: number | null
  state?: Asset['state']
}
/** Creates or changes a card of the register. */
export function saveAsset(db: Db, clientId: number, input: AssetInput, options: SaveOptions = {}): number {
  return db.tx(() => {
    const client = getClient(db, clientId)
    const chart = getChart(db, client)
    const { costSplit, plans, ...fields } = zAsset.parse(input)
    const account = chart.get(fields.account)
    if (!account) throw new AppError(`Konto ${fields.account} gibt es nicht.`, 'account')
    if (!account.asset) throw new AppError(`Konto ${account.nr} ist kein Konto des Anlagevermögens.`, 'account')
    if (costSplit.length && Math.abs(sum(costSplit.map((s) => s.share)) - 100) > 0.001) throw new AppError('Die Anteile der Kostenstellen ergeben nicht 100 %.', 'costSplit')
    const number = fields.number || nextNumber(db, client)
    if (db.value('SELECT id FROM assets WHERE clientId = ? AND number = ? AND id IS NOT ?', [clientId, number, options.id ?? null])) throw new AppError(`Die Inventarnummer ${number} ist schon vergeben.`, 'number')
    checkTakeover(fiscalYears(db, clientId), { ...fields, plans })
    const before = options.id ? getAsset(db, clientId, options.id) : null
    checkDocument(db, clientId, fields.documentId, before?.documentId)
    checkDocument(db, clientId, fields.pictureId, before?.pictureId)
    if (before && before.account !== account.nr && (before.events.length || db.value("SELECT 1 FROM assetBookings WHERE clientId = ? AND source = 'asset' AND refId = ? LIMIT 1", [clientId, before.id]))) throw new AppError('Auf diese Anlage ist schon gebucht. Das Konto ändern Sie mit „Umbuchen“.', 'account')
    const settled = before ? settledValues(db, client, before) : []
    const row = { ...fields, number, account: account.nr, costSplit: JSON.stringify(costSplit), plans: JSON.stringify(plans) }
    let id = options.id
    if (id) db.update('assets', id, row)
    else id = db.insert('assets', { ...row, clientId, state: options.state ?? (underConstruction(chart, account.nr) ? 'construction' : 'active'), createdAt: new Date().toISOString(), createdBy: options.userId ?? null })
    const saved = getAsset(db, clientId, id)
    checkPlans(db, client, saved)
    if (before) keepSettled(db, client, settled, saved)
    return id
  })
}

export function removeAsset(db: Db, clientId: number, id: number): Asset {
  const asset = getAsset(db, clientId, id)
  if (asset.events.some((e) => e.entryIds.length)) throw new AppError('Zu dieser Anlage gibt es gebuchte Vorgänge. Bitte zuerst zurücknehmen.')
  if (db.value("SELECT 1 FROM assetBookings WHERE clientId = ? AND source = 'asset' AND refId = ? LIMIT 1", [clientId, id])) throw new AppError('Zu dieser Anlage ist Abschreibung gebucht. Bitte zuerst die Läufe zurücknehmen.')
  if (asset.parts.length || asset.parentId) throw new AppError('Diese Anlage wurde geteilt. Bitte zuerst den Abgang zurücknehmen.')
  if (db.value('SELECT 1 FROM assetGrants WHERE assetId = ? LIMIT 1', [id]) || db.value('SELECT 1 FROM assetDeductionUses WHERE assetId = ? LIMIT 1', [id])) throw new AppError('An dieser Anlage hängt ein Zuschuss oder Investitionsabzugsbetrag.')
  if (db.value('SELECT 1 FROM assetReserveUses WHERE assetId = ? LIMIT 1', [id])) throw new AppError('Auf diese Anlage ist eine Rücklage übertragen. Bitte zuerst dort zurücknehmen.')
  if (db.value('SELECT 1 FROM leases WHERE assetId = ? LIMIT 1', [id])) throw new AppError('Diese Anlage gehört zu einem Leasingvertrag.')
  db.run('DELETE FROM assets WHERE id = ? AND clientId = ?', [id, clientId])
  return asset
}

/** Refuses a day that makes no sense for the asset. */
export function checkDay(asset: Asset, date: string): void {
  if (date < asset.acquired) throw new AppError(`Die Anlage gibt es erst seit dem ${formatDate(asset.acquired)}.`, 'date')
  if (asset.takeoverDate && date < asset.takeoverDate) throw new AppError(`Vor dem ${formatDate(asset.takeoverDate)} gelten die übernommenen Werte.`, 'date')
  if (asset.disposalDate) throw new AppError(`Die Anlage ist am ${formatDate(asset.disposalDate)} abgegangen.`)
}
