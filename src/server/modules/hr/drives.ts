import { createHash } from 'node:crypto'
import type { TableCell } from 'pdfmake/interfaces'
import { formatDate, type IsoDate, localDay, today } from '../../../core/dates.ts'
import { startsFormula } from '../../../core/csv.ts'
import { type DriveKind, driveKinds, enteredLate, logbookGaps, logbookSum } from '../../../core/hr/logbook.ts'
import { readPapers, type VehiclePapers } from '../../../core/hr/logbookDls.ts'
import { round } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, type User } from '../../module.ts'
import { plainTable, reportPdf } from '../../pdf.ts'
import { employee } from '../payroll/service.ts'
import { oldNumber, originsOf } from '../system/importOrigin.ts'

export interface Vehicle {
  id: number
  employeeId: number | null
  plate: string
  name: string | null
  startKm: number
  startDate: string
  archived: number
  papers: VehiclePapers | null
}
export interface DriveRow {
  id: number
  vehicleId: number
  day: string
  startKm: number
  endKm: number
  kind: DriveKind
  origin: string | null
  destination: string | null
  purpose: string | null
  partner: string | null
  detour: string | null
  corrects: number | null
  reason: string | null
  /** The drive never took place; the line stays visible. */
  cancelled: number
  createdAt: string
  createdBy: number | null
  createdName: string
  hash: string
}

export const vehicles = (db: Db, clientId: number, employeeId?: number): Vehicle[] =>
  db.all<Omit<Vehicle, 'papers'> & { papers: string | null }>('SELECT id, employeeId, plate, name, startKm, startDate, archived, papers FROM hrVehicles WHERE clientId = $clientId AND ($employeeId IS NULL OR employeeId = $employeeId) ORDER BY archived, plate', { clientId, employeeId })
    .map((v) => ({ ...v, papers: readPapers(v.papers) }))
export function vehicle(db: Db, clientId: number, id: number, employeeId?: number): Vehicle {
  const v = vehicles(db, clientId, employeeId).find((x) => x.id === id)
  if (!v) throw new AppError('Dieses Fahrzeug gibt es nicht.', undefined, 404)
  return v
}
/** The files for the tax audit are read with table programs, and their format allows no mark in front of a text. */
function plainWords(fields: object): void {
  for (const [key, v] of Object.entries(fields)) if (typeof v === 'string' && startsFormula(v.trim())) throw new AppError('Ein Text darf nicht mit =, +, - oder @ beginnen.', key)
}
export function saveVehicle(db: Db, clientId: number, { papers, ...v }: Omit<Vehicle, 'id' | 'archived' | 'papers'> & { archived: boolean; papers?: VehiclePapers | null }, id?: number): number {
  if (v.employeeId) employee(db, clientId, v.employeeId)
  plainWords({ ...papers, plate: v.plate, name: v.name })
  const plate = v.plate.toUpperCase()
  const data = papers === undefined ? {} : { papers: papers && JSON.stringify(papers) }
  if (db.value('SELECT id FROM hrVehicles WHERE clientId = ? AND plate = ? AND id IS NOT ?', [clientId, plate, id ?? null])) throw new AppError(`Für ${plate} gibt es schon ein Fahrtenbuch.`, 'plate')
  if (!id) return db.insert('hrVehicles', { ...v, ...data, plate, clientId })
  const before = vehicle(db, clientId, id)
  if ((before.startKm !== v.startKm || before.startDate !== v.startDate) && db.value('SELECT id FROM hrDrives WHERE vehicleId = ? LIMIT 1', [id])) throw new AppError('Der Anfangsstand lässt sich nicht mehr ändern, weil schon Fahrten eingetragen sind.', 'startKm')
  db.update('hrVehicles', id, { ...v, ...data, plate })
  return id
}

const allDrives = (db: Db, vehicleId: number) => db.all<DriveRow>('SELECT * FROM hrDrives WHERE vehicleId = ? ORDER BY id', [vehicleId])
/** The drives that count now, with the lines they replaced. */
export function currentDrives(db: Db, vehicleId: number): (DriveRow & { date: string; before: DriveRow[]; late: boolean })[] {
  const rows = allDrives(db, vehicleId)
  const byId = new Map(rows.map((r) => [r.id, r]))
  const replaced = new Set(rows.map((r) => r.corrects))
  return rows
    .filter((r) => !replaced.has(r.id))
    .map((r) => {
      const before: DriveRow[] = []
      for (let at = r; at.corrects; at = before.at(-1)!) before.push(byId.get(at.corrects)!)
      const first = before.at(-1) ?? r
      return { ...r, date: r.day, before, late: enteredLate({ date: first.day, createdAt: first.createdAt }) }
    })
    .sort((a, b) => a.startKm - b.startKm || a.endKm - b.endKm)
}
const driveHash = (previous: string, d: Omit<DriveRow, 'id' | 'hash'>) =>
  createHash('sha256').update(JSON.stringify([previous, d.vehicleId, d.day, d.startKm, d.endKm, d.kind, d.origin, d.destination, d.purpose, d.partner, d.detour, d.corrects, d.reason, d.cancelled, d.createdAt, d.createdName])).digest('hex')

export interface DriveInput {
  day: string
  startKm: number
  endKm: number
  kind: DriveKind
  origin?: string | null
  destination?: string | null
  purpose?: string | null
  partner?: string | null
  detour?: string | null
}
/** Adds a line. A correction is a new line that names the old one and the reason; nothing is ever overwritten. */
export function addDrive(db: Db, clientId: number, vehicleId: number, d: DriveInput, o: { user: Pick<User, 'id' | 'name'> | null; corrects?: number | null; reason?: string | null; cancelled?: boolean; at?: string }): number {
  return db.tx(() => {
    const v = vehicle(db, clientId, vehicleId)
    plainWords({ origin: d.origin, destination: d.destination, purpose: d.purpose, partner: d.partner, detour: d.detour, reason: o.reason })
    if (d.day > today()) throw new AppError('Dieser Tag liegt in der Zukunft.', 'day')
    if (d.day < v.startDate) throw new AppError(`Das Fahrtenbuch beginnt am ${formatDate(v.startDate)}.`, 'day')
    if (d.endKm <= d.startKm) throw new AppError('Der Kilometerstand am Ende muss höher sein als am Anfang.', 'endKm')
    if (d.kind === 'business') for (const [key, label] of [['destination', 'das Ziel'], ['purpose', 'den Reisezweck'], ['partner', 'den aufgesuchten Geschäftspartner']] as const) if (!d[key]?.trim()) throw new AppError(`Bei einer dienstlichen Fahrt bitte ${label} angeben (R 8.1 Abs. 9 LStR).`, key)
    const now = currentDrives(db, vehicleId)
    const old = o.corrects ? now.find((x) => x.id === o.corrects) : null
    if (o.corrects && !old) throw new AppError('Diese Fahrt wurde schon berichtigt.')
    if (old && !o.reason?.trim()) throw new AppError('Bitte den Grund der Berichtigung angeben.', 'reason')
    const others = now.filter((x) => x.id !== o.corrects && !x.cancelled)
    const clash = !o.cancelled && others.find((x) => x.startKm < d.endKm && x.endKm > d.startKm)
    if (clash) throw new AppError(`Diese Kilometer stehen schon bei der Fahrt vom ${formatDate(clash.day)} (${clash.startKm} bis ${clash.endKm}).`, 'startKm')
    if (d.startKm < v.startKm) throw new AppError(`Das Fahrtenbuch beginnt bei ${v.startKm} km.`, 'startKm')
    const row = {
      vehicleId, day: d.day, startKm: d.startKm, endKm: d.endKm, kind: d.kind, origin: d.origin?.trim() || null, destination: d.destination?.trim() || null, purpose: d.purpose?.trim() || null, partner: d.partner?.trim() || null, detour: d.detour?.trim() || null,
      corrects: o.corrects ?? null, reason: o.reason?.trim() || null, cancelled: Number(o.cancelled ?? false), createdAt: o.at ?? new Date().toISOString(), createdBy: o.user?.id ?? null, createdName: o.user?.name ?? 'Import',
    }
    const previous = db.value<string>('SELECT hash FROM hrDrives WHERE vehicleId = ? ORDER BY id DESC LIMIT 1', [vehicleId]) ?? ''
    return db.insert('hrDrives', { ...row, clientId, hash: driveHash(previous, row) })
  })
}
/** Recomputes the chain; false when a line was changed behind the program. */
export function logbookIntact(db: Db, vehicleId: number): boolean {
  let previous = ''
  const origins = originsOf(db, db.value<number>('SELECT clientId FROM hrVehicles WHERE id = ?', [vehicleId]) ?? 0)
  for (const row of allDrives(db, vehicleId)) {
    const before = { vehicleId: oldNumber(origins, 'hrDrives', row.id, 'hrVehicles', row.vehicleId)!, corrects: oldNumber(origins, 'hrDrives', row.id, 'hrDrives', row.corrects) }
    if (driveHash(previous, { ...row, ...before }) !== row.hash) return false
    previous = row.hash
  }
  return true
}

export function logbook(db: Db, clientId: number, vehicleId: number, from: IsoDate, to: IsoDate, employeeId?: number) {
  const v = vehicle(db, clientId, vehicleId, employeeId)
  const all = currentDrives(db, vehicleId)
  const valid = all.filter((d) => !d.cancelled)
  const rows = all.filter((d) => d.day >= from && d.day <= to)
  return {
    vehicle: v, rows, nextKm: Math.max(v.startKm, ...valid.map((d) => d.endKm)), intact: logbookIntact(db, vehicleId),
    sum: logbookSum(rows.filter((d) => !d.cancelled)), gaps: logbookGaps(v.startKm, valid).filter((g) => g.date >= from && g.date <= to), late: rows.filter((d) => d.late).length,
  }
}

export function logbookPdf(db: Db, client: Client, vehicleId: number, from: IsoDate, to: IsoDate): Promise<Uint8Array> {
  const b = logbook(db, client.id, vehicleId, from, to)
  const line = (d: DriveRow, old: boolean): TableCell[] => {
    const style = old || d.cancelled ? { decoration: 'lineThrough' as const, color: '#8c8e95' } : {}
    const text = (t: string, more = {}) => ({ text: t, ...style, ...more })
    return [
      text(formatDate(d.day)), text(String(d.startKm), { alignment: 'right' }), text(String(d.endKm), { alignment: 'right' }), text(String(d.endKm - d.startKm), { alignment: 'right' }), text(driveKinds[d.kind]),
      { stack: [text([d.origin, d.destination].filter(Boolean).join(' – ')), ...(d.detour ? [text(`Umweg: ${d.detour}`)] : [])] },
      { stack: [text([d.purpose, d.partner].filter(Boolean).join(', ')), ...(d.reason ? [{ text: `Berichtigt: ${d.reason}`, italics: true }] : [])] },
      { text: `${formatDate(localDay(d.createdAt))} ${d.createdName}`, color: '#62646b' },
    ]
  }
  const head = ['Tag', 'km Beginn', 'km Ende', 'Strecke', 'Art', 'Von – Ziel', 'Zweck, Geschäftspartner', 'Eingetragen'].map((text, i): TableCell => ({ text, style: 'th', alignment: i > 0 && i < 4 ? 'right' : 'left' }))
  const percent = (n: number) => `${round(b.sum.km ? (n * 100) / b.sum.km : 0, 2).toLocaleString('de-DE')} %`
  return reportPdf(db, client, {
    landscape: true, title: `Fahrtenbuch ${b.vehicle.plate}`, subtitle: `${b.vehicle.name ? `${b.vehicle.name}, ` : ''}${formatDate(from)} bis ${formatDate(to)}`,
    content: [
      { table: { headerRows: 1, widths: [48, 46, 46, 38, 78, '*', '*', 92], body: [head, ...b.rows.flatMap((d) => [...[...d.before].reverse().map((x) => line(x, true)), line(d, false)])] }, layout: plainTable, fontSize: 7.5 },
      { table: { widths: [150, 60, 60], body: ([['Gesamt', b.sum.km], ['Dienstlich', b.sum.business], ['Wohnung und Arbeit', b.sum.commute], ['Privat', b.sum.private]] as const).map(([label, km]) => [label, { text: `${km} km`, alignment: 'right' }, { text: percent(km), alignment: 'right' }]) }, layout: plainTable, margin: [0, 14, 0, 8] },
      { text: [b.gaps.length ? `Achtung: ${b.gaps.length} Lücken oder Überschneidungen im Kilometerstand. ` : 'Der Kilometerstand ist lückenlos. ', b.late ? `${b.late} Fahrten wurden später als sieben Tage eingetragen. ` : '', b.intact ? 'Die Prüfkette ist unverändert.' : 'Die Prüfkette ist unterbrochen.'], style: 'muted', fontSize: 8 },
    ],
  })
}
