import { z } from 'zod'
import { addMonths, endOfMonth, today } from '../../../core/dates.ts'
import type { PlannedService } from '../../../core/practice/fee.ts'
import type { Db } from '../../db.ts'
import { AppError, firm, zCents, zId } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { type Billing, billingKinds, type EngagementKind, engagementKinds, monthlyKinds } from './kinds.ts'
import { procedure } from './procedures.ts'
import { mustLeadFirm } from './rights.ts'
import { startProcedure } from './tasks.ts'

export const orderTypeSchema = `
  CREATE TABLE engagementTypes (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, dueMonths INTEGER NOT NULL DEFAULT 0, budgetMinutes INTEGER NOT NULL DEFAULT 0, billing TEXT NOT NULL DEFAULT 'hours', fee INTEGER, hourlyRate INTEGER, services TEXT NOT NULL DEFAULT '[]',
    procedureKey TEXT, renews INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, changedAt TEXT NOT NULL, changedBy INTEGER);
  ALTER TABLE engagements ADD COLUMN parentId INTEGER REFERENCES engagements(id);
  ALTER TABLE engagements ADD COLUMN orderTypeId INTEGER REFERENCES engagementTypes(id);
  ALTER TABLE engagements ADD COLUMN renews INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE engagements ADD COLUMN renewedFrom INTEGER REFERENCES engagements(id) ON DELETE SET NULL;
  CREATE INDEX engagementsByParent ON engagements(parentId);`

export interface OrderType {
  id: number
  name: string
  /** Column of the board it stands in; also decides the usual fees. */
  kind: EngagementKind
  /** Months after the end of the year until it has to be finished; 0 for work within the year. */
  dueMonths: number
  budgetMinutes: number
  billing: Billing
  fee: number | null
  hourlyRate: number | null
  services: PlannedService[]
  /** Procedure of the manual that starts with the order. */
  procedureKey: string | null
  renews: boolean
  archived: boolean
}
const view = (r: Omit<OrderType, 'services' | 'renews' | 'archived'> & { services: string; renews: number; archived: number }): OrderType => ({ ...r, services: readRow('Auftragsart', r, (r) => JSON.parse(r.services)), renews: Boolean(r.renews), archived: Boolean(r.archived) })
export const orderTypes = (db: Db): OrderType[] => readRows('Auftragsart', db.all<Parameters<typeof view>[0]>('SELECT * FROM engagementTypes ORDER BY archived, name'), view)
export function orderType(db: Db, id: number): OrderType {
  const row = db.one<Parameters<typeof view>[0]>('SELECT * FROM engagementTypes WHERE id = ?', [id])
  if (!row) throw new AppError('Diese Auftragsart gibt es nicht.', 'orderTypeId')
  return view(row)
}

/** What a new order of this type starts with. */
export const typeDefaults = (t: OrderType, year: number) => ({
  title: `${t.name} ${year}`, kind: t.kind, orderTypeId: t.id, start: t.dueMonths ? `${year + 1}-01-01` : `${year}-01-01`, due: endOfMonth(addMonths(`${year}-12-01`, t.dueMonths)),
  budgetMinutes: t.budgetMinutes, billing: t.billing, fee: t.fee, hourlyRate: t.hourlyRate, services: JSON.stringify(t.services), renews: Number(t.renews),
})

/** The steps of an order come from the manual, so that they have versions and leave a proof. */
export function startTypeProcedure(db: Db, e: { id: number; clientId: number; orderTypeId?: number | null; year: number; kind: EngagementKind; userId?: number | null; due?: string | null }, createdBy: number | null): number | null {
  const key = e.orderTypeId ? orderType(db, e.orderTypeId).procedureKey : null
  if (!key) return null
  const monthly = monthlyKinds.includes(e.kind)
  const now = today()
  const month = now.startsWith(String(e.year)) ? now.slice(0, 7) : `${e.year}-01`
  return startProcedure(db, key, { clientId: e.clientId, engagementId: e.id, userId: e.userId ?? null, due: monthly ? endOfMonth(`${month}-01`) : (e.due ?? null), period: monthly ? month : String(e.year), repeat: monthly ? 'month' : null, createdBy })
}

export const zServices = z.array(z.object({ service: z.string().max(12), value: zCents.nonnegative().nullable(), rate: z.number().nonnegative().nullable(), quantity: z.number().positive().max(10_000), hectares: z.number().positive().max(1_000_000).nullable().optional() })).max(30).default([])

export const orderTypeApi = {
  orderTypes: firm('kanzlei:read', {}, (c) => orderTypes(c.db)),
  saveOrderType: firm('kanzlei:write', {
    id: zId.optional(), name: z.string().trim().min(3, 'Bitte benennen').max(80), kind: z.enum(Object.keys(engagementKinds) as [EngagementKind]), dueMonths: z.number().int().min(0).max(24), budgetMinutes: z.number().int().min(0).max(1_000_000), billing: z.enum(Object.keys(billingKinds) as [Billing]),
    fee: zCents.nonnegative().nullable(), hourlyRate: zCents.nonnegative().nullable(), services: zServices, procedureKey: z.string().max(60).nullable(), renews: z.boolean(), archived: z.boolean().default(false),
  }, (c, { id, services, ...i }) => {
    mustLeadFirm(c)
    if (i.procedureKey) procedure(c.db, i.procedureKey)
    if ((i.billing === 'flat' || i.billing === 'monthly') && !i.fee) throw new AppError('Bitte die Pauschale eintragen.', 'fee')
    if (c.db.value('SELECT id FROM engagementTypes WHERE name = ? AND id IS NOT ?', [i.name, id ?? null])) throw new AppError('Diese Auftragsart gibt es schon.', 'name')
    const row = { ...i, services: JSON.stringify(services), changedAt: new Date().toISOString(), changedBy: c.user.id }
    if (id) c.db.update('engagementTypes', orderType(c.db, id).id, row)
    else id = c.db.insert('engagementTypes', row)
    c.audit('save', 'orderType', id, i)
    return { id }
  }),
}
