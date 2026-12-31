import { z } from 'zod'
import { formatDate, today, year } from '../../../core/dates.ts'
import { makeReference, plainReference, references } from '../../../core/public/reference.ts'
import { json } from '../../db.ts'
import type { SalesVat } from '../../../core/public/vat.ts'
import { AppError, zDate, zId } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { body, type Books, requirePartner, requireProduct } from './base.ts'
import { items } from './items.ts'
import { personId, zOrder } from './orders.ts'

type ObjectKind = 'land' | 'trade' | 'dog' | 'fee'
const landTypes = { a: 'Grundsteuer A', b: 'Grundsteuer B', wohn: 'Grundsteuer B, Wohnen', nichtwohn: 'Grundsteuer B, Nichtwohnen', c: 'Grundsteuer C' } as const
type LandType = keyof typeof landTypes
export const landLevy: Record<LandType, string> = { a: 'grundsteuer.a', b: 'grundsteuer.b', wohn: 'grundsteuer.b.wohn', nichtwohn: 'grundsteuer.b.nichtwohn', c: 'grundsteuer.c' }
/** Multipliers the council sets, percent. */
export const multipliers: Record<string, string> = { ...Object.fromEntries(Object.entries(landTypes).map(([k, name]) => [landLevy[k as LandType], name])), gewerbesteuer: 'Gewerbesteuer' }
export const chargeLevies = { hundesteuer: 'Hundesteuer', wasser: 'Wasser', abwasser: 'Abwasser', abfall: 'Abfall', strassenreinigung: 'Straßenreinigung' } as const

export interface ObjectData {
  type?: LandType
  /** File number of the tax office. */
  file?: string
  /** One payment on 1 July, § 28 Abs. 3 GrStG. */
  yearly?: boolean
  /** Charges: tariff and quantity (units, m² or, by use, nothing: the reading counts). */
  items?: { tariff: string; quantity: number }[]
  /** Breed and tag of a dog, number of a meter. */
  detail?: string
}
export interface LevyObject {
  id: number
  kind: ObjectKind
  reference: string
  partnerId: number
  name: string
  data: ObjectData
  start: string
  end: string | null
  note: string | null
}
export interface Basis {
  id: number
  objectId: number
  /** basis: land tax from this year on; advance and final: trade tax of the year; use: quantity of the year. */
  kind: 'basis' | 'advance' | 'final' | 'use'
  year: number
  amount: number
  noticeDate: string | null
  note: string | null
}
export interface Tariff {
  id: number
  key: string
  name: string
  levy: keyof typeof chargeLevies
  unit: string
  mode: 'yearly' | 'use'
  /** "quarter" or one day, "07-01". */
  due: string
  product: string
  law: string | null
  /** VAT inside the rate, for charges of a business such as water. */
  vat: SalesVat | null
}
export interface Rate {
  id: number
  key: string
  validFrom: string
  value: number
  law: string | null
}

const row = (o: Omit<LevyObject, 'data'> & { data: string }): LevyObject => readRow('Abgabenobjekt', o, () => ({ ...o, data: json<ObjectData>(o.data, {}) }))
export const objects = (b: Books, reference?: string): LevyObject[] => readRows('Abgabenobjekt', b.db.all<Omit<LevyObject, 'data'> & { data: string }>('SELECT * FROM publicObjects WHERE clientId = ? AND (? IS NULL OR reference = ?) ORDER BY reference, id', [b.clientId, reference, reference]), row)
export const bases = (b: Books): Basis[] => b.db.all<Basis>('SELECT * FROM publicBases WHERE clientId = ? ORDER BY year', [b.clientId])
export const tariffs = (b: Books): Tariff[] => b.db.all<Tariff>('SELECT * FROM publicTariffs WHERE clientId = ? ORDER BY levy, key', [b.clientId])
export const rates = (b: Books): Rate[] => b.db.all<Rate>('SELECT * FROM publicRates WHERE clientId = ? ORDER BY key, validFrom DESC', [b.clientId])
export const tariffRate = (key: string): string => `tarif:${key}`

function requireObject(b: Books, id: number): LevyObject {
  const found = b.db.one<Omit<LevyObject, 'data'> & { data: string }>('SELECT * FROM publicObjects WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!found) throw new AppError('Dieses Objekt gibt es nicht.', undefined, 404)
  return row(found)
}
const referenceKind: Record<ObjectKind, keyof typeof references> = { land: 'land', fee: 'land', trade: 'trade', dog: 'dog' }
function newReference(b: Books, kind: ObjectKind): string {
  const start = references[referenceKind[kind]]
  const last = b.db.value<string>('SELECT MAX(reference) FROM publicObjects WHERE clientId = ? AND reference LIKE ?', [b.clientId, `${start}%`])
  return makeReference(referenceKind[kind], last ? Number(last.slice(2, 9)) + 1 : 1)
}

export const zObject = {
  kind: z.enum(['land', 'trade', 'dog', 'fee']), partnerId: zId.nullable().default(null), person: zOrder.person, reference: z.string().trim().nullable().default(null), name: z.string().trim().min(2, 'Die Bezeichnung fehlt').max(120), start: zDate, end: zDate.nullable().default(null), note: z.string().trim().max(1000).nullable().default(null),
  data: z.object({ type: z.enum(Object.keys(landTypes) as [LandType]).optional(), file: z.string().trim().max(40).optional(), yearly: z.boolean().optional(), detail: z.string().trim().max(120).optional(), items: z.array(z.object({ tariff: z.string(), quantity: z.number().min(0).max(1e9) })).max(30).optional() }),
}
export function saveObject(b: Books, i: z.output<z.ZodObject<typeof zObject>>, id?: number): number {
  if (i.end && i.end < i.start) throw new AppError('Das Ende liegt vor dem Anfang.', 'end')
  if (i.kind === 'land' && !i.data.type) throw new AppError('Bitte wählen Sie die Art der Grundsteuer.', 'type')
  if (i.kind === 'dog' || i.kind === 'fee') {
    const known = new Set(tariffs(b).filter((t) => (t.levy === 'hundesteuer') === (i.kind === 'dog')).map((t) => t.key))
    if (!i.data.items?.length) throw new AppError('Bitte wählen Sie mindestens einen Satz.', 'items')
    if (i.data.items.some((x) => !known.has(x.tariff))) throw new AppError('Diesen Satz gibt es hier nicht.', 'items')
  }
  const partnerId = personId(b, i.partnerId, i.person, 'customer')
  const before = id ? requireObject(b, id) : null
  if (before && before.partnerId !== partnerId && items(b, { reference: before.reference, all: true }).length) throw new AppError('Zu diesem Kassenzeichen gibt es schon Bescheide. Bei einem Wechsel beenden Sie dieses Objekt und legen es für die neue Person neu an.', 'partnerId')
  let reference = before?.reference ?? (i.reference ? plainReference(i.reference) : null)
  if (!before && reference) {
    const same = objects(b, reference)
    if (!same.length) throw new AppError('Dieses Kassenzeichen gibt es nicht.', 'reference')
    if (same.some((o) => o.partnerId !== partnerId || referenceKind[o.kind] !== referenceKind[i.kind])) throw new AppError('Dieses Kassenzeichen gehört zu einer anderen Person oder Abgabe.', 'reference')
  }
  reference ??= newReference(b, i.kind)
  const values = { kind: i.kind, partnerId, reference, name: i.name, data: JSON.stringify(i.data), start: i.start, end: i.end, note: i.note }
  if (id) b.db.update('publicObjects', id, values)
  else id = b.db.insert('publicObjects', { ...values, clientId: b.clientId })
  return id
}

const zBasis = { objectId: zId, kind: z.enum(['basis', 'advance', 'final', 'use']), year: z.number().int().min(2000).max(2100), amount: z.number().min(0).max(1e12), noticeDate: zDate.nullable().default(null), note: z.string().trim().max(200).nullable().default(null) }
export function saveBasis(b: Books, i: z.output<z.ZodObject<typeof zBasis>>): void {
  const o = requireObject(b, i.objectId)
  const fits = { land: ['basis'], trade: ['advance', 'final'], dog: [], fee: ['use'] }[o.kind] as string[]
  if (!fits.includes(i.kind)) throw new AppError('Diese Angabe passt nicht zu dem Objekt.', 'kind')
  b.db.run('INSERT INTO publicBases (clientId, objectId, kind, year, amount, noticeDate, note) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (objectId, kind, year) DO UPDATE SET amount = excluded.amount, noticeDate = excluded.noticeDate, note = excluded.note', [b.clientId, i.objectId, i.kind, i.year, i.amount, i.noticeDate, i.note])
}
export function saveRate(b: Books, i: { key: string; validFrom: string; value: number; law?: string | null }): void {
  if (!(i.key in multipliers) && !tariffs(b).some((t) => tariffRate(t.key) === i.key)) throw new AppError('Diesen Satz gibt es nicht.', 'key')
  if (i.key in multipliers && !i.validFrom.endsWith('-01-01')) throw new AppError('Hebesätze gelten ab dem 1. Januar (§ 25 Abs. 3 GrStG, § 16 Abs. 3 GewStG).', 'validFrom')
  if (i.key === 'gewerbesteuer' && i.value < 280) throw new AppError('Der Hebesatz der Gewerbesteuer beträgt mindestens 280 Prozent (§ 16 Abs. 4 GewStG).', 'value')
  b.db.run('INSERT INTO publicRates (clientId, key, validFrom, value, law) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value, law = excluded.law', [b.clientId, i.key, i.validFrom, i.value, i.law ?? null])
}
const zTariff = { key: z.string().trim().toLowerCase().regex(/^[a-z0-9.]{2,30}$/, 'Bitte nur Kleinbuchstaben, Ziffern und Punkte'), name: z.string().trim().min(2).max(80), levy: z.enum(Object.keys(chargeLevies) as [keyof typeof chargeLevies]), unit: z.string().trim().max(20).default(''), mode: z.enum(['yearly', 'use']).default('yearly'), due: z.string().regex(/^(quarter|\d\d-\d\d)$/).default('quarter'), product: z.string(), law: z.string().trim().max(200).nullable().default(null), vat: z.enum(['UST19', 'UST7', 'SF']).nullable().default(null) }
export function saveTariff(b: Books, i: z.input<z.ZodObject<typeof zTariff>>, id?: number): number {
  requireProduct(b, i.product)
  if (i.vat && !b.config.vat) throw new AppError('Bitte richten Sie zuerst unter Gemeinde, Umsatzsteuer die Umsatzsteuer der Gemeinde ein.', 'vat')
  if (i.vat && i.levy === 'hundesteuer') throw new AppError('Eine Steuer trägt keine Umsatzsteuer.', 'vat')
  if (b.db.value('SELECT id FROM publicTariffs WHERE clientId = ? AND key = ? AND id IS NOT ?', [b.clientId, i.key, id ?? null])) throw new AppError('Dieses Kürzel gibt es schon.', 'key')
  if (id) {
    if (b.db.value<string>('SELECT key FROM publicTariffs WHERE id = ? AND clientId = ?', [id, b.clientId]) !== i.key) throw new AppError('Das Kürzel steht schon bei Objekten und bleibt.', 'key')
    b.db.update('publicTariffs', id, i)
    return id
  }
  return b.db.insert('publicTariffs', { ...i, clientId: b.clientId })
}

export const leviesApi = {
  objects: body('steuern:read', { kind: z.enum(['all', 'land', 'trade', 'dog', 'fee']).default('all'), search: z.string().trim().default('') }, (c, i) => {
    const names = new Map(c.db.all<{ id: number; name: string }>('SELECT id, name FROM partners WHERE clientId = ?', [c.clientId]).map((p) => [p.id, p.name]))
    const known = new Map<number, Basis[]>()
    for (const x of bases(c)) known.set(x.objectId, [...(known.get(x.objectId) ?? []), x])
    const word = i.search.toLowerCase()
    return objects(c).filter((o) => i.kind === 'all' || o.kind === i.kind).map((o) => ({ ...o, person: names.get(o.partnerId) ?? '', bases: known.get(o.id) ?? [] })).filter((o) => !word || `${o.person} ${o.name} ${o.reference} ${o.data.file ?? ''}`.toLowerCase().includes(word)).slice(0, 3000)
  }),
  saveObject: body('steuern:write', { id: zId.optional(), ...zObject }, (c, i) => {
    const id = c.db.tx(() => saveObject(c, i, i.id))
    c.audit(i.id ? 'update' : 'create', 'publicObject', id, i)
    return { id }
  }),
  removeObject: body('steuern:write', { id: zId }, (c, i) => {
    const o = requireObject(c, i.id)
    if (c.db.value('SELECT 1 FROM publicItems WHERE objectId = ? LIMIT 1', [o.id])) throw new AppError('Zu diesem Objekt gibt es Bescheide. Bitte tragen Sie stattdessen das Ende ein.')
    c.db.remove('publicObjects', o.id)
    c.audit('delete', 'publicObject', o.id, o)
    return true
  }),
  saveBasis: body('steuern:write', zBasis, (c, i) => {
    saveBasis(c, i)
    c.audit('save', 'publicBasis', i.objectId, i)
    return true
  }),
  removeBasis: body('steuern:write', { id: zId }, (c, i) => {
    if (!c.db.run('DELETE FROM publicBases WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes) throw new AppError('Diese Angabe gibt es nicht.')
    c.audit('delete', 'publicBasis', i.id)
    return true
  }),
  rates: body('steuern:read', {}, (c) => {
    const all = rates(c)
    const now = today()
    return {
      multipliers: Object.entries(multipliers).map(([key, name]) => ({ key, name, rates: all.filter((r) => r.key === key), now: all.find((r) => r.key === key && r.validFrom <= now)?.value ?? null })),
      tariffs: tariffs(c).map((t) => ({ ...t, levyName: chargeLevies[t.levy], rates: all.filter((r) => r.key === tariffRate(t.key)), now: all.find((r) => r.key === tariffRate(t.key) && r.validFrom <= now)?.value ?? null })),
    }
  }),
  saveRate: body('steuern:write', { key: z.string(), validFrom: zDate, value: z.number().min(0).max(1e9), law: z.string().trim().max(200).nullable().default(null) }, (c, i) => {
    saveRate(c, i)
    c.audit('save', 'publicRate', null, i)
    return true
  }),
  removeRate: body('steuern:write', { id: zId }, (c, i) => {
    const r = c.db.one<Rate>('SELECT * FROM publicRates WHERE id = ? AND clientId = ?', [i.id, c.clientId])
    if (!r) throw new AppError('Diesen Satz gibt es nicht.')
    if (c.db.value("SELECT 1 FROM publicLevyRuns WHERE clientId = ? AND status = 'released' AND year >= ? LIMIT 1", [c.clientId, year(r.validFrom)])) throw new AppError(`Seit dem ${formatDate(r.validFrom)} gab es Bescheide. Bitte tragen Sie einen neuen Satz ein, statt den alten zu löschen.`)
    c.db.remove('publicRates', r.id)
    c.audit('delete', 'publicRate', r.id, r)
    return true
  }),
  saveTariff: body('steuern:write', { id: zId.optional(), ...zTariff }, (c, { id, ...i }) => {
    const { clientId: _, ...values } = i as typeof i & { clientId?: number }
    const saved = saveTariff(c, values, id)
    c.audit(id ? 'update' : 'create', 'publicTariff', saved, values)
    return { id: saved }
  }),
  /** Person behind an object with all claims, for the side sheet. */
  objectItems: body('steuern:read', { id: zId }, (c, i) => {
    const o = requireObject(c, i.id)
    return { person: requirePartner(c, o.partnerId), items: items(c, { reference: o.reference, all: true }).filter((x) => x.objectId === o.id || x.objectId === null) }
  }),
}
