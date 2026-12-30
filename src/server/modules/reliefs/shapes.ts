import { z } from 'zod'
import { activities, type Cbcr, entityRoles, reportingRoles } from '../../../core/tax/reliefs/cbcr.ts'
import { type Dac6, dutyRoles, hallmarks, reasons, userGrounds } from '../../../core/tax/reliefs/dac6.ts'
import type { IntrastatLine, IntrastatSetup } from '../../../core/tax/reliefs/intrastat.ts'
import { type Matrix, methods, subjects } from '../../../core/tax/reliefs/matrix.ts'
import { headReasons, type MinimumTax } from '../../../core/tax/reliefs/minimumTax.ts'
import { zCents, zDate } from '../../module.ts'

const keys = <K extends string>(map: Record<K, unknown>) => Object.keys(map) as [K, ...K[]]
const text = z.string().trim().max(200)
const long = z.string().trim().max(4000)
const id = z.string().min(1).max(40)
const day = zDate.nullable()
const state = z.string().regex(/^([A-Z][A-Z0-9])?$/, 'Kürzel mit zwei Buchstaben')
const address = { street: text, zip: text, city: text }
const cents = zCents.min(-1e17).max(1e17)
const plus = cents.min(0, 'darf nicht negativ sein')

export const zCbcr = z.object({
  start: zDate, end: zDate, bzNumber: text, group: text, sender: text, entity: z.object({ name: text, taxNumber: text, ...address }), role: z.enum(keys(reportingRoles)), info: long,
  countries: z.array(z.object({
    id, country: state, unrelated: cents, related: cents, profit: cents, taxPaid: cents, taxAccrued: cents, capital: cents, earnings: cents, employees: z.number().min(0).max(1e8), assets: cents,
    entities: z.array(z.object({ id, name: text, tin: text, ...address, incorporated: state, role: z.enum(keys(entityRoles)), activities: z.array(z.enum(keys(activities))).max(13), other: long })).max(500),
  })).max(250),
}).refine((r) => r.start <= r.end, { path: ['end'], message: 'Das Ende liegt vor dem Beginn' }) satisfies z.ZodType<Cbcr>

const party = z.object({ id, kind: z.enum(['person', 'organisation']), name: text, first: text, birthDate: day, birthPlace: text, tin: text, ...address, country: state })
export const zDac6 = z.object({
  account: text, arrangementId: text, disclosureId: text, discloser: party, role: z.enum(keys(dutyRoles)), ground: z.enum(keys(userGrounds)), marketable: z.boolean(),
  users: z.array(z.object({ party, implementedOn: day })).max(200), helpers: z.array(party).max(100), name: z.string().trim().max(400), summary: long, provisions: long, implementedOn: day, reason: z.enum(keys(reasons)),
  hallmarks: z.array(z.enum(keys(hallmarks))).max(40), otherText: long, mainBenefit: z.boolean(), amount: plus.nullable(), states: z.array(state).max(27),
}) satisfies z.ZodType<Dac6>

export const zMatrix = z.object({
  ordered: day,
  rows: z.array(z.object({
    id, partnerId: z.number().int().positive().nullable(), account: z.string().max(20), subject: z.enum(keys(subjects)), detail: text, partner: text, state, side: z.enum(['renders', 'receives']), volume: plus.nullable(), price: cents,
    contract: text, method: z.enum(['', ...keys(methods)]), special: z.boolean(), specialNote: text,
  })).max(1000),
}) satisfies z.ZodType<Matrix>

const head = z.object({ name: text, ...address, country: state, taxNumber: text, otherNumber: text })
export const zMinimumTax = z.object({
  reason: z.enum(keys(headReasons)), filer: z.enum(['self', 'agent']), head, parent: head, contact: z.object({ name: text, phone: text, email: text }), since: zDate,
  states: z.array(z.object({ id, country: state, revenue: plus, profit: cents, tax: cents, payroll: plus, assets: plus })).max(250),
}) satisfies z.ZodType<MinimumTax>

export const zMonthKey = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, 'Monat fehlt')
const both = z.object({ A: z.boolean(), D: z.boolean() })
export const zIntrastat = z.object({
  state: z.string().length(2), taxNumber: text, branch: z.string().regex(/^\d{0,3}$/, 'höchstens drei Ziffern'), phone: text, email: text, statistical: both, agentId: text, transport: z.string().max(1), nature: z.string().max(2), region: z.string().max(2), origin: state,
  /** Day of the report by month. */
  filed: z.record(zMonthKey, zDate),
}) satisfies z.ZodType<IntrastatSetup & { filed: Record<string, string> }>
const amount = z.number().min(0).max(1e12).nullable()
export const zIntrastatLine = z.object({
  flow: z.enum(['A', 'D']), code: z.string().trim().regex(/^\d{0,8}$/, 'nur Ziffern, höchstens acht'), description: text, state, origin: state, region: z.string().max(2), mass: amount, units: amount, nature: z.string().max(2), transport: z.string().max(1),
  invoiced: plus.nullable(), statistical: plus.nullable(), vatId: z.string().trim().max(20),
}) satisfies z.ZodType<IntrastatLine>
