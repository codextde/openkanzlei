import { z } from 'zod'
import { addDays, formatDate, today } from '../../../../core/dates.ts'
import { cropGaps, cropNames, type CropRelief, cropReliefAfter, cropReliefs, cropSums, usualCrop } from '../../../../core/industry/farming/crops.ts'
import { round, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, zDate, zId } from '../../../module.ts'
import { type FiscalYear, fiscalYear, fiscalYearAt } from '../../clients/index.ts'
import { hasPack } from '../store.ts'
import { ownRow, type Parcel, parcelsOf, placeOf, saveRow } from './land.ts'
import { farmSettings } from './settings.ts'

const text = (max: number) => z.string().trim().max(max).nullable()
export const zCrop = z.object({
  parcelId: zId.nullable(), name: z.string().trim().min(1, 'Bezeichnung fehlt').max(80), place: text(200), area: z.number().positive('Größe fehlt').max(100_000), crop: z.string().trim().min(1, 'Fruchtart fehlt').max(80),
  extra: z.boolean(), sown: zDate.nullable(), harvested: zDate.nullable(), notes: text(300),
})
export type CropInput = z.infer<typeof zCrop>
export interface Crop extends CropInput {
  id: number
  fiscalYearId: number
}
export const zRelief = z.enum(Object.keys(cropReliefs) as [CropRelief, ...CropRelief[]]).nullable()

const requireOpen = (fy: FiscalYear) => {
  if (fy.status === 'closed') throw new AppError(`Das Wirtschaftsjahr ${fy.name} ist abgeschlossen.`)
}
const rowsOf = (db: Db, clientId: number, fy: FiscalYear): Crop[] =>
  db.all<Omit<Crop, 'extra'> & { extra: number }>('SELECT * FROM farmCrops WHERE clientId = ? AND fiscalYearId = ? ORDER BY extra, id', [clientId, fy.id]).map((r) => ({ ...r, extra: Boolean(r.extra) })).sort((a, b) => a.name.localeCompare(b.name, 'de'))
/** Land the farm worked itself at some time of the year. */
const plotsOf = (db: Db, clientId: number, fy: FiscalYear): Parcel[] => parcelsOf(db, clientId).filter((p) => p.held !== 'out' && p.from <= fy.end && (p.until === null || p.until >= fy.start))
const reliefOf = (db: Db, fy: FiscalYear): CropRelief | null => (fy.start > cropReliefAfter ? db.value<CropRelief>('SELECT relief FROM farmCropYears WHERE clientId = ? AND fiscalYearId = ?', [fy.clientId, fy.id]) : null)

export function saveCrop(db: Db, client: Client, fy: FiscalYear, id: number | undefined, crop: CropInput): number {
  requireOpen(fy)
  if (id !== undefined && ownRow<Crop>(db, 'farmCrops', client.id, id).fiscalYearId !== fy.id) throw new AppError('Dieser Eintrag gehört zu einem anderen Jahr.')
  if (crop.sown && crop.harvested && crop.harvested < crop.sown) throw new AppError('Die Ernte liegt vor der Aussaat.', 'harvested')
  const parcel = crop.parcelId === null ? null : ownRow<Parcel>(db, 'farmParcels', client.id, crop.parcelId)
  return saveRow(db, 'farmCrops', client.id, id, { ...crop, fiscalYearId: fy.id, extra: Number(crop.extra), place: crop.place || (parcel && placeOf(parcel)) || null })
}
export function removeCrop(db: Db, client: Client, id: number): Crop {
  const row = ownRow<Crop>(db, 'farmCrops', client.id, id)
  requireOpen(fiscalYear(db, client.id, row.fiscalYearId))
  db.remove('farmCrops', id)
  return row
}

/** Rows of last year for plots that have none yet. The size is the one of today unless the plot was split. */
function fromLastYear(db: Db, client: Client, fy: FiscalYear): CropInput[] {
  const before = fiscalYearAt(db, client.id, addDays(fy.start, -1))
  const old = before ? rowsOf(db, client.id, before).filter((r) => !r.extra) : []
  const now = rowsOf(db, client.id, fy)
  const plots = new Map(plotsOf(db, client.id, fy).map((p) => [p.id, p]))
  return old.flatMap((r) => {
    const plot = r.parcelId === null ? null : plots.get(r.parcelId)
    if (plot === undefined || now.some((n) => (r.parcelId === null ? n.name === r.name : n.parcelId === r.parcelId && !n.extra))) return []
    const alone = old.filter((o) => o.parcelId === r.parcelId).length === 1
    return [{ parcelId: r.parcelId, name: plot?.name ?? r.name, place: plot ? placeOf(plot) || null : r.place, area: plot && alone ? plot.area : r.area, crop: r.crop, extra: false, sown: null, harvested: null, notes: null }]
  })
}
/** Fills in what is known already; what stands there stays. */
export function cropsFrom(db: Db, client: Client, fy: FiscalYear, source: 'lastYear' | 'parcels'): number {
  requireOpen(fy)
  const rows = source === 'lastYear' ? fromLastYear(db, client, fy) : cropsView(db, client, fy).open.flatMap((p): CropInput[] => (p.usual ? [{ parcelId: p.id, name: p.name, place: p.place, area: p.area, crop: p.usual, extra: false, sown: null, harvested: null, notes: null }] : []))
  if (!rows.length) throw new AppError(source === 'lastYear' ? 'Es gibt nichts zu übernehmen: Das Vorjahr ist leer, oder alle Flächen daraus sind schon eingetragen.' : 'Bei diesen Flächen steht die Fruchtart nicht fest. Bitte eintragen.')
  return db.tx(() => rows.map((r) => saveCrop(db, client, fy, undefined, r))).length
}

export function saveRelief(db: Db, client: Client, fy: FiscalYear, relief: CropRelief | null): void {
  requireOpen(fy)
  if (fy.start <= cropReliefAfter) throw new AppError(`Diese Erleichterung gibt es erst für Wirtschaftsjahre, die nach dem ${formatDate(cropReliefAfter)} beginnen (Art. 100 EGAO).`, 'relief')
  if (relief) db.run('INSERT INTO farmCropYears (clientId, fiscalYearId, relief) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET relief = excluded.relief', [client.id, fy.id, relief])
  else db.run('DELETE FROM farmCropYears WHERE clientId = ? AND fiscalYearId = ?', [client.id, fy.id])
}

export function cropsView(db: Db, client: Client, fy: FiscalYear) {
  const rows = rowsOf(db, client.id, fy)
  const relief = reliefOf(db, fy)
  const { books } = farmSettings(db, client.id)
  const { open, off } = cropGaps(plotsOf(db, client.id, fy).map((p) => ({ id: p.id, name: p.name, place: placeOf(p) || null, area: p.area, use: p.use })), rows, relief)
  return {
    /** The tax office asked for books, and nothing releases this year (§ 142 Abs. 1 and 3 AO). */
    duty: books && relief !== 'released', books, relief, reliefPossible: fy.start > cropReliefAfter,
    rows, off, open: open.map((p) => ({ ...p, usual: usualCrop(p.use) })), sums: cropSums(rows), total: round(sum(rows.filter((r) => !r.extra).map((r) => r.area)), 4), lastYear: fromLastYear(db, client, fy).length, names: cropNames,
  }
}

/** What the reminders say about a year; null when the farm needs no record. */
export function cropDuty(db: Db, client: Client, fy: FiscalYear): { problem: string | null; rows: number; total: number } | null {
  if (!hasPack(db, client.id, 'farming')) return null
  const v = cropsView(db, client, fy)
  if (!v.duty) return null
  const names = (list: { name: string }[]) => (list.length > 3 ? `${list.length} Flächen` : list.map((p) => p.name).join(', '))
  const problems = [!v.rows.length && !v.open.length && 'Es sind keine Flächen eingetragen', v.open.length && `Fruchtart fehlt: ${names(v.open)}`, v.off.length && `Größe weicht vom Flächenverzeichnis ab: ${names(v.off)}`].filter(Boolean)
  return { problem: problems.length ? problems.join('. ') : null, rows: v.rows.length, total: v.total }
}
export const cropsPage = 'branche?paket=farming&ansicht=anbauverzeichnis'
/** After the year is over the record has to be complete. A closed year takes no entries any more; its closing has asked before. */
export const cropsLate = (db: Db, client: Client, fy: FiscalYear): string | null => (fy.end < today() && fy.status === 'open' ? (cropDuty(db, client, fy)?.problem ?? null) : null)
