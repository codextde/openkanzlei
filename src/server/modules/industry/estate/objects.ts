import { z } from 'zod'
import { addDays, today } from '../../../../core/dates.ts'
import { estateRate } from '../../../../core/industry/estate/rates.ts'
import type { Terms } from '../../../../core/industry/estate/lease.ts'
import type { Db } from '../../../db.ts'
import { AppError, client, zCents, zDate, zId } from '../../../module.ts'
import { getChart } from '../../ledger/chart.ts'
import { getPartner } from '../../invoicing/docs.ts'
import { requirePack } from '../store.ts'

export interface EstateObject {
  id: number
  clientId: number
  /** house: we let it. weg: we manage it for an owners' association. */
  kind: 'house' | 'weg'
  name: string
  street: string | null
  zip: string | null
  city: string | null
  /** Cost centre of the object in the books. */
  cost1: string
  /** Bank account of its own. */
  bank: string | null
  /** 0: the bookkeeping is done elsewhere, amounts are typed. */
  books: number
  heatShare: number
  basis: 'degree' | 'time'
  shop: number
  limits: 0 | 1 | 2
  /** Bought or taken over on this day. The one before settles the periods that ended earlier. */
  since: string | null
  note: string | null
}
export interface Unit { id: number; objectId: number; nr: string; name: string | null; area: number; mea: number }
export interface LeaseTerms extends Terms { id: number }
export interface Lease {
  id: number
  unitId: number
  partnerId: number
  partner: string
  account: string
  start: string
  end: string | null
  persons: number
  dueDay: number
  collect: number
  deposit: number
  note: string | null
  terms: LeaseTerms[]
}
export interface MeterRow { id: number; unitId: number; kind: 'heat' | 'hotWater' | 'water'; nr: string; readings: { id: number; date: string; value: number }[] }

export const pack = 'estate' as const
export function getObject(db: Db, clientId: number, id: number): EstateObject {
  const row = db.one<EstateObject>('SELECT * FROM estateObjects WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Dieses Objekt gibt es nicht.', undefined, 404)
  return row
}
export const objects = (db: Db, clientId: number): EstateObject[] => db.all('SELECT * FROM estateObjects WHERE clientId = ? ORDER BY kind, name', [clientId])
export const unitsOf = (db: Db, clientId: number, objectId: number): Unit[] => db.all('SELECT * FROM estateUnits WHERE clientId = ? AND objectId = ? ORDER BY id', [clientId, objectId])
export function leasesOf(db: Db, clientId: number, objectId: number): Lease[] {
  const terms = Map.groupBy(db.all<LeaseTerms & { leaseId: number }>('SELECT * FROM estateTerms WHERE clientId = ? ORDER BY "from"', [clientId]), (t) => t.leaseId)
  return db.all<Omit<Lease, 'terms'>>(
    'SELECT l.*, p.name AS partner, p.account FROM estateLeases l JOIN estateUnits u ON u.id = l.unitId JOIN partners p ON p.id = l.partnerId WHERE l.clientId = ? AND u.objectId = ? ORDER BY u.id, l.start', [clientId, objectId]).map((l) => ({ ...l, terms: terms.get(l.id) ?? [] }))
}
export function metersOf(db: Db, clientId: number, objectId: number): MeterRow[] {
  const readings = Map.groupBy(db.all<{ id: number; meterId: number; date: string; value: number }>('SELECT * FROM estateReadings WHERE clientId = ? ORDER BY date', [clientId]), (r) => r.meterId)
  return db.all<Omit<MeterRow, 'readings'>>('SELECT m.* FROM estateMeters m JOIN estateUnits u ON u.id = m.unitId WHERE m.clientId = ? AND u.objectId = ? ORDER BY u.id, m.kind, m.id', [clientId, objectId]).map((m) => ({ ...m, readings: readings.get(m.id) ?? [] }))
}
const own = (db: Db, table: string, clientId: number, id: number, text: string): void => {
  if (!db.value(`SELECT id FROM ${table} WHERE id = ? AND clientId = ?`, [id, clientId])) throw new AppError(text, undefined, 404)
}
const billed = (db: Db, leaseId: number): boolean => db.value('SELECT id FROM estateDues WHERE leaseId = ? LIMIT 1', [leaseId]) !== null

const zTerms = { rent: zCents.min(0), costs: zCents.min(0), heating: zCents.min(0), parking: zCents.min(0), reserve: zCents.min(0) }
export const objectApi = {
  estateObject: client('rewe:read', { id: zId }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    return { ...getObject(c.db, c.clientId, i.id), units: unitsOf(c.db, c.clientId, i.id), leases: leasesOf(c.db, c.clientId, i.id), meters: metersOf(c.db, c.clientId, i.id) }
  }),
  estateSaveObject: client('rewe:write', {
    id: zId.optional(), kind: z.enum(['house', 'weg']), name: z.string().trim().min(1).max(80), street: z.string().trim().max(80).nullable(), zip: z.string().trim().max(10).nullable(), city: z.string().trim().max(60).nullable(),
    cost1: z.string().trim().min(1).max(36), bank: z.string().trim().max(9).nullable(), books: z.boolean(), heatShare: z.number(), basis: z.enum(['degree', 'time']), shop: z.boolean(), limits: z.union([z.literal(0), z.literal(1), z.literal(2)]), since: zDate.nullable(), note: z.string().max(2000).nullable(),
  }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const [min, max] = [estateRate('heatMin', today()), estateRate('heatMax', today())]
    if (i.heatShare < min || i.heatShare > max) throw new AppError(`Nach Verbrauch müssen es ${min} bis ${max} % sein (§ 7 Abs. 1 HeizkostenV).`, 'heatShare')
    const { kind, name, street, zip, city, cost1, books, heatShare, basis, shop, limits, since, note } = i
    const chart = getChart(c.db, c.client)
    if (i.bank && !chart.get(i.bank)?.bank) throw new AppError('Bitte ein Bankkonto wählen.', 'bank')
    const row = { kind, name, street, zip, city, cost1, bank: i.bank || null, books, heatShare, basis, shop, limits, since, note }
    if (i.id) getObject(c.db, c.clientId, i.id)
    if (c.db.value('SELECT id FROM estateObjects WHERE clientId = ? AND cost1 = ? AND id <> ?', [c.clientId, cost1, i.id ?? 0])) throw new AppError(`Die Kostenstelle ${cost1} gehört schon zu einem anderen Objekt.`, 'cost1')
    return c.db.tx(() => {
      c.db.run('INSERT INTO costCenters (clientId, dimension, nr, name) VALUES (?, 1, ?, ?) ON CONFLICT DO NOTHING', [c.clientId, cost1, name])
      const id = i.id ?? c.db.insert('estateObjects', { clientId: c.clientId, ...row })
      if (i.id) c.db.update('estateObjects', id, row)
      c.audit('save', 'estateObject', id, i)
      return { id }
    })
  }),
  estateRemoveObject: client('rewe:write', { id: zId }, (c, i) => {
    getObject(c.db, c.clientId, i.id)
    if (c.db.value('SELECT d.id FROM estateDues d JOIN estateLeases l ON l.id = d.leaseId JOIN estateUnits u ON u.id = l.unitId WHERE u.objectId = ? LIMIT 1', [i.id])) throw new AppError('Für dieses Objekt sind schon Mieten gebucht. Es bleibt deshalb stehen.')
    c.db.remove('estateObjects', i.id)
    c.audit('delete', 'estateObject', i.id)
  }),
  estateSaveUnit: client('rewe:write', { id: zId.optional(), objectId: zId, nr: z.string().trim().min(1).max(12), name: z.string().trim().max(60).nullable(), area: z.number().min(0).max(1e6), mea: z.number().min(0).max(1e6) }, (c, i) => {
    getObject(c.db, c.clientId, i.objectId)
    if (i.id) own(c.db, 'estateUnits', c.clientId, i.id, 'Diese Einheit gibt es nicht.')
    if (c.db.value('SELECT id FROM estateUnits WHERE objectId = ? AND nr = ? AND id <> ?', [i.objectId, i.nr, i.id ?? 0])) throw new AppError(`Die Einheit ${i.nr} gibt es schon.`, 'nr')
    const row = { nr: i.nr, name: i.name, area: i.area, mea: i.mea }
    const id = i.id ?? c.db.insert('estateUnits', { clientId: c.clientId, objectId: i.objectId, ...row })
    if (i.id) c.db.update('estateUnits', id, row)
    c.audit('save', 'estateUnit', id, i)
    return { id }
  }),
  estateRemoveUnit: client('rewe:write', { id: zId }, (c, i) => {
    own(c.db, 'estateUnits', c.clientId, i.id, 'Diese Einheit gibt es nicht.')
    if (c.db.value('SELECT id FROM estateLeases WHERE unitId = ? LIMIT 1', [i.id])) throw new AppError('Zu dieser Einheit gibt es Verträge. Bitte zuerst die Verträge löschen.')
    c.db.remove('estateUnits', i.id)
    c.audit('delete', 'estateUnit', i.id)
  }),
  estateSaveLease: client('rewe:write', {
    id: zId.optional(), unitId: zId, partnerId: zId, start: zDate, end: zDate.nullable(), persons: z.number().min(0).max(50), dueDay: z.number().int().min(1).max(28), collect: z.boolean(), deposit: zCents.min(0), note: z.string().max(1000).nullable(),
    /** First terms; later changes go through estateSaveTerms. */
    terms: z.object(zTerms).optional(),
  }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    own(c.db, 'estateUnits', c.clientId, i.unitId, 'Diese Einheit gibt es nicht.')
    if (getPartner(c.db, c.clientId, i.partnerId).kind !== 'customer') throw new AppError('Mieter und Eigentümer führen Sie als Kunden.', 'partnerId')
    if (i.id) own(c.db, 'estateLeases', c.clientId, i.id, 'Diesen Vertrag gibt es nicht.')
    if (i.end && i.end < i.start) throw new AppError('Das Ende liegt vor dem Beginn.', 'end')
    const other = c.db.one<{ name: string; start: string }>(
      `SELECT p.name, l.start FROM estateLeases l JOIN partners p ON p.id = l.partnerId WHERE l.unitId = $unitId AND l.id <> $id AND l.start <= COALESCE($end, '9999-12-31') AND COALESCE(l."end", '9999-12-31') >= $start`, { unitId: i.unitId, id: i.id ?? 0, start: i.start, end: i.end })
    if (other) throw new AppError(`In dieser Zeit läuft schon der Vertrag mit ${other.name}. Bitte zuerst dessen Ende eintragen.`, 'start')
    const row = { unitId: i.unitId, partnerId: i.partnerId, start: i.start, end: i.end, persons: i.persons, dueDay: i.dueDay, collect: i.collect, deposit: i.deposit, note: i.note }
    return c.db.tx(() => {
      const id = i.id ?? c.db.insert('estateLeases', { clientId: c.clientId, ...row })
      if (i.id) c.db.update('estateLeases', id, row)
      if (i.terms && !i.id) c.db.insert('estateTerms', { clientId: c.clientId, leaseId: id, from: i.start, ...i.terms })
      c.audit('save', 'estateLease', id, i)
      return { id }
    })
  }),
  estateRemoveLease: client('rewe:write', { id: zId }, (c, i) => {
    own(c.db, 'estateLeases', c.clientId, i.id, 'Diesen Vertrag gibt es nicht.')
    if (billed(c.db, i.id)) throw new AppError('Zu diesem Vertrag sind schon Mieten gebucht. Tragen Sie stattdessen das Ende ein.')
    c.db.remove('estateLeases', i.id)
    c.audit('delete', 'estateLease', i.id)
  }),
  /** New amounts from a day on. Months already booked stay as they are. */
  estateSaveTerms: client('rewe:write', { leaseId: zId, from: zDate, ...zTerms }, (c, i) => {
    own(c.db, 'estateLeases', c.clientId, i.leaseId, 'Diesen Vertrag gibt es nicht.')
    const { leaseId, from, rent, costs, heating, parking, reserve } = i
    if (c.db.value('SELECT id FROM estateDues WHERE leaseId = ? AND month >= ? LIMIT 1', [leaseId, from.slice(0, 7)])) throw new AppError('Ab diesem Monat sind schon Beträge gebucht. Bitte die Buchung des Monats zuerst zurücknehmen.', 'from')
    c.db.run(`INSERT INTO estateTerms (clientId, leaseId, "from", rent, costs, heating, parking, reserve) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (leaseId, "from") DO UPDATE SET rent = excluded.rent, costs = excluded.costs, heating = excluded.heating, parking = excluded.parking, reserve = excluded.reserve`, [c.clientId, leaseId, from, rent, costs, heating, parking, reserve])
    c.audit('save', 'estateTerms', leaseId, i)
  }),
  estateRemoveTerms: client('rewe:write', { id: zId }, (c, i) => {
    own(c.db, 'estateTerms', c.clientId, i.id, 'Diese Miete gibt es nicht.')
    const row = c.db.one<{ leaseId: number; from: string }>('SELECT leaseId, "from" FROM estateTerms WHERE id = ?', [i.id])!
    if (c.db.value('SELECT id FROM estateDues WHERE leaseId = ? AND month >= ? LIMIT 1', [row.leaseId, row.from.slice(0, 7)])) throw new AppError('Mit diesen Beträgen ist schon gebucht.')
    c.db.remove('estateTerms', i.id)
    c.audit('delete', 'estateTerms', row.leaseId, row)
  }),
  estateSaveMeter: client('rewe:write', { unitId: zId, kind: z.enum(['heat', 'hotWater', 'water']), nr: z.string().trim().min(1).max(40) }, (c, i) => {
    own(c.db, 'estateUnits', c.clientId, i.unitId, 'Diese Einheit gibt es nicht.')
    const id = c.db.insert('estateMeters', { clientId: c.clientId, unitId: i.unitId, kind: i.kind, nr: i.nr })
    c.audit('save', 'estateMeter', id, i)
    return { id }
  }),
  estateRemoveMeter: client('rewe:write', { id: zId }, (c, i) => {
    own(c.db, 'estateMeters', c.clientId, i.id, 'Diesen Zähler gibt es nicht.')
    c.db.remove('estateMeters', i.id)
    c.audit('delete', 'estateMeter', i.id)
  }),
  /** Readings of one day for several meters; an empty value takes the reading of that day out. */
  estateSaveReadings: client('rewe:write', { date: zDate, values: z.array(z.object({ meterId: zId, value: z.number().min(0).nullable() })).min(1).max(500) }, (c, i) => {
    if (i.date > addDays(today(), 1)) throw new AppError('Eine Ablesung in der Zukunft geht nicht.', 'date')
    c.db.tx(() => {
      for (const v of i.values) {
        own(c.db, 'estateMeters', c.clientId, v.meterId, 'Diesen Zähler gibt es nicht.')
        if (v.value === null) c.db.run('DELETE FROM estateReadings WHERE meterId = ? AND date = ?', [v.meterId, i.date])
        else c.db.run('INSERT INTO estateReadings (clientId, meterId, date, value) VALUES (?, ?, ?, ?) ON CONFLICT (meterId, date) DO UPDATE SET value = excluded.value', [c.clientId, v.meterId, i.date, v.value])
      }
      c.audit('save', 'estateReadings', null, i)
    })
  }),
}
