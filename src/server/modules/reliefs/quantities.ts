import { z } from 'zod'
import { formatMonth } from '../../../core/dates.ts'
import { packagingKinds, packagingSheet, plasticKinds, plasticSheet, quantitySources } from '../../../core/tax/reliefs/quantities.ts'
import type { Db } from '../../db.ts'
import { AppError, client, zId } from '../../module.ts'
import { requireStaff } from '../portal/service.ts'
import { type FormSection, section } from './form.ts'
import { zMonthKey } from './shapes.ts'

export const zQuantityKind = z.enum(['packaging', 'plastic'])
type Kind = z.infer<typeof zQuantityKind>
const kindsOf = (kind: Kind): string[] => (kind === 'plastic' ? plasticKinds : packagingKinds).map(([id]) => id)

export function loadQuantities(db: Db, clientId: number, kind: Kind, year: number) {
  const rows = db.all<{ id: number; month: string; material: string; kg: number; note: string }>("SELECT id, month, material, kg, note FROM dutyQuantities WHERE clientId = ? AND kind = ? AND month LIKE ? || '-%' ORDER BY month, id", [clientId, kind, String(year)])
  return { year, rows, plastic: plasticSheet(kind === 'plastic' ? rows : []), packaging: packagingSheet(kind === 'packaging' ? rows : []) }
}
const number = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 3 })
const kg = (n: number) => `${number(n)} kg`
/** The figures in the order in which LUCID and DIVID ask for them; both take them only typed in. */
export function quantityForm(db: Db, clientId: number, kind: Kind, year: number): FormSection[] {
  const { rows, plastic, packaging } = loadQuantities(db, clientId, kind, year)
  const names = new Map((kind === 'plastic' ? plasticKinds.map(([id, name]) => [id, name] as const) : packagingKinds))
  const months = section('Nachweis nach Monaten', ...rows.map((r): [string, string] => [`${formatMonth(`${r.month}-01`)}, ${names.get(r.material)}`, `${kg(r.kg)}${r.note ? `, ${r.note}` : ''}`]))
  return kind === 'plastic'
    ? [section('Meldung an das Umweltbundesamt', ...plastic.rows.map((r): [string, string] => [r.name, kg(r.kg)]), ['Summe', kg(plastic.kg)]),
      section('Voraussichtliche Abgabe', ...plastic.rows.map((r): [string, string | number] => (r.rate ? [`${r.name}, ${number(r.rate)} € je kg`, r.levy] : [r.name, 'noch kein Satz in § 2 EWKFondsV'])), ['Summe', plastic.levy]),
      section('Prüfung', ['Prüfer', plastic.audit ? 'Bestätigung durch einen registrierten Sachverständigen, Wirtschaftsprüfer oder Steuerberater nötig' : 'keine Bestätigung nötig']), months]
    : [section('Datenmeldung an LUCID und an das System', ...packaging.rows.map((r): [string, string] => [r.name, kg(r.kg)]), ['Summe', kg(packaging.kg)]),
      section('Einordnung', ['Rhythmus', packaging.small ? 'weniger als 10 Tonnen im Jahr' : 'mindestens 10 Tonnen im Jahr'], ['Vollständigkeitserklärung', packaging.statement ? 'Pflicht, eine Mengenschwelle ist erreicht' : 'nicht nötig, keine Mengenschwelle erreicht']), months]
}

const zYear = z.number().int().min(2023).max(2100)
export const quantityApi = {
  quantities: client('steuern:read', { kind: zQuantityKind, year: zYear }, (c, i) => {
    requireStaff(c.user)
    return { ...loadQuantities(c.db, c.clientId, i.kind, i.year), source: quantitySources[i.kind] }
  }),
  saveQuantity: client('steuern:write', { id: zId.nullable(), kind: zQuantityKind, month: zMonthKey, material: z.string().max(30), kg: z.number().positive('fehlt').max(1e9), note: z.string().trim().max(200) }, (c, { id, ...i }) => {
    requireStaff(c.user)
    if (!kindsOf(i.kind).includes(i.material)) throw new AppError('Diese Art gibt es nicht.', 'material')
    if (id && !c.db.value('SELECT 1 FROM dutyQuantities WHERE id = ? AND clientId = ? AND kind = ?', [id, c.clientId, i.kind])) throw new AppError('Diese Menge gibt es nicht.', undefined, 404)
    if (id) c.db.update('dutyQuantities', id, i)
    const saved = id ?? c.db.insert('dutyQuantities', { ...i, clientId: c.clientId })
    c.audit(id ? 'update' : 'create', 'dutyQuantity', saved, { kind: i.kind, month: i.month })
    return { id: saved }
  }),
  removeQuantity: client('steuern:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    if (!c.db.run('DELETE FROM dutyQuantities WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes) throw new AppError('Diese Menge gibt es nicht.', undefined, 404)
    c.audit('delete', 'dutyQuantity', i.id)
  }),
}
