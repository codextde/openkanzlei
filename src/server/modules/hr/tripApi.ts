import { z } from 'zod'
import { countries } from '../../../core/hr/travel.ts'
import { driveKinds } from '../../../core/hr/logbook.ts'
import { AppError, client, type ClientCtx, zCents, zDate, zId, zMonth } from '../../module.ts'
import { employees } from '../payroll/service.ts'
import { addDrive, currentDrives, logbook, saveVehicle, vehicles } from './drives.ts'
import { fullName, person } from './people.ts'
import { hrSettings } from './settings.ts'
import { zTime } from './timeApi.ts'
import { approveTrip, expenseKinds, getTrip, listExpenses, listTrips, nextPayMonth, rejectTrip, removeExpense, removeTrip, saveExpense, saveTrip, shownResult, submitTrip, tripEntries } from './trips.ts'

const text = (max: number) => z.string().trim().max(max).nullable().default(null)
export const zTrip = {
  purpose: z.string().trim().min(3, 'Anlass fehlt').max(120), site: text(80), start: zTime, end: zTime, overnight: z.boolean().default(true), km: z.number().int().min(0).max(20_000).default(0), vehicle: z.enum(['car', 'other']).default('car'), route: text(200), cost: text(36),
  days: z.array(z.object({
    date: zDate, country: z.string().max(60), place: z.string().max(80).optional(), breakfast: z.boolean().optional(), lunch: z.boolean().optional(), dinner: z.boolean().optional(), night: z.enum(['receipt', 'flat', 'free']).optional(),
    paidForMeals: z.object({ breakfast: zCents.nonnegative().optional(), lunch: zCents.nonnegative().optional(), dinner: zCents.nonnegative().optional() }).optional(),
  })).max(367).default([]),
}
export const zExpense = {
  kind: z.enum(Object.keys(expenseKinds) as [keyof typeof expenseKinds]), day: zDate, text: text(120), amount: zCents.positive(), rates: z.array(z.object({ rate: z.union([z.literal(7), z.literal(19)]), gross: zCents.nonnegative() })).max(2).default([]),
  currency: z.string().length(3).default('EUR'), fxAmount: zCents.positive().nullable().default(null), abroad: z.boolean().default(false), paidBy: z.enum(['employee', 'company']).default('employee'), documentId: zId.nullable().default(null),
  guests: text(500), occasion: text(200), place: text(120), tip: zCents.nonnegative().default(0),
}
export const zDrive = { day: zDate, startKm: z.number().int().min(0).max(5_000_000), endKm: z.number().int().min(0).max(5_000_000), kind: z.enum(Object.keys(driveKinds) as [keyof typeof driveKinds]), origin: text(120), destination: text(120), purpose: text(200), partner: text(120), detour: text(200) }
export const expenseLabels = Object.fromEntries(Object.entries(expenseKinds).map(([k, v]) => [k, { label: v.label, rates: [...v.rates] }])) as Record<keyof typeof expenseKinds, { label: string; rates: number[] }>

/** The employer changes only trips the employer has entered. */
const tripPerson = (c: ClientCtx, id: number) => {
  const trip = getTrip(c.db, c.clientId, id)
  const p = person(c.db, c.client, trip.employeeId)
  if (trip.createdBy === p.e.userId) throw new AppError('Diese Reise hat der Mitarbeiter eingetragen. Geben Sie sie mit einem Hinweis zurück, dann ändert er sie.')
  return p
}

const zPapers = z.object({
  vin: text(17), body: text(60), fuel: text(8), firstDate: zDate.nullable(), handedDate: zDate.nullable(), bought: z.enum(['0', '1', '2', '3']).nullable(), listPrice: z.number().int().min(0).nullable(), price: z.number().int().min(0).nullable(),
  holder: text(80), battery: text(12), range: z.number().int().min(0).max(5000).nullable(), co2: z.number().int().min(0).max(2000).nullable(),
})
export const tripApi = {
  trips: client('lohn:read', { from: zDate.optional(), to: zDate.optional() }, (c, i) => {
    const staff = new Map(employees(c.db, c.clientId, { who: 'all' }).map((e) => [e.id, e]))
    // What employees have not sent in yet is their own business.
    return listTrips(c.db, c.clientId, i).filter((t) => t.status !== 'draft' || t.createdBy !== staff.get(t.employeeId)?.userId).map(({ days: _, ...t }) => ({ ...t, name: fullName(staff.get(t.employeeId)!) }))
  }),
  trip: client('lohn:read', { id: zId }, (c, i) => {
    const trip = getTrip(c.db, c.clientId, i.id)
    const p = person(c.db, c.client, trip.employeeId)
    const expenses = listExpenses(c.db, i.id)
    const result = shownResult(c.db, c.clientId, trip)
    const payout = trip.payout ?? hrSettings(c.client).payTrips
    return { trip, name: p.name, own: trip.createdBy !== p.e.userId, hasIban: Boolean(p.e.iban), expenses, result, payout, payMonth: trip.payMonth ?? nextPayMonth(c.db, c.clientId), entries: tripEntries(c.db, c.client, p.name, trip, expenses, result, payout).map((e) => ({ amount: e.amount, account: e.account, contra: e.contra, taxKey: e.taxKey ?? null, text: e.text ?? '' })) }
  }),
  /** On paper instead of through the self-service: the employer enters the trip. */
  saveTrip: client('lohn:write', { employeeId: zId, id: zId.optional(), ...zTrip }, (c, { employeeId, id, ...i }) => ({ id: saveTrip(c.db, person(c.db, c.client, employeeId), i, { id, userId: c.user.id }) })),
  removeTrip: client('lohn:write', { id: zId }, (c, i) => {
    removeTrip(c.db, tripPerson(c, i.id), i.id)
    c.audit('remove', 'trip', i.id)
    return true
  }),
  saveExpense: client('lohn:write', { tripId: zId, id: zId.optional(), ...zExpense }, (c, { tripId, id, ...e }) => {
    if (e.documentId && !c.db.value("SELECT id FROM documents WHERE id = ? AND clientId = ? AND source IN ('hr', 'self') AND kind = 'receipt'", [e.documentId, c.clientId])) throw new AppError('Diesen Beleg gibt es nicht.', 'documentId')
    return { id: saveExpense(c.db, tripPerson(c, tripId), tripId, e, id) }
  }),
  removeExpense: client('lohn:write', { tripId: zId, id: zId }, (c, i) => {
    removeExpense(c.db, tripPerson(c, i.tripId), i.tripId, i.id)
    return true
  }),
  submitTrip: client('lohn:write', { id: zId }, (c, i) => {
    submitTrip(c.db, tripPerson(c, i.id), i.id, c.user.id)
    return true
  }),
  approveTrip: client('lohn:write', { id: zId, payout: z.enum(['payroll', 'bank']), payMonth: zMonth }, async (c, { id, ...i }) => approveTrip(c.db, c.client, id, { ...i, userId: c.user.id })),
  rejectTrip: client('lohn:write', { id: zId, reason: z.string().trim().max(500) }, (c, i) => {
    rejectTrip(c.db, c.client, i.id, i.reason, c.user.id)
    return true
  }),
  travelRates: client('lohn:read', { year: z.number().int().min(2020).max(2100) }, (_, i) => countries(i.year)),

  vehicles: client('lohn:read', {}, (c) => vehicles(c.db, c.clientId).map((v) => ({ ...v, driver: v.employeeId ? person(c.db, c.client, v.employeeId).name : null, drives: currentDrives(c.db, v.id).length }))),
  saveVehicle: client('lohn:write', { id: zId.optional(), plate: z.string().trim().min(3).max(15), name: text(80), employeeId: zId.nullable(), startKm: z.number().int().min(0), startDate: zDate, archived: z.boolean().default(false), papers: zPapers.nullable().optional() }, (c, { id, ...i }) => {
    const saved = saveVehicle(c.db, c.clientId, i, id)
    c.audit('save', 'vehicle', saved, i)
    return { id: saved }
  }),
  logbook: client('lohn:read', { vehicleId: zId, from: zDate, to: zDate }, (c, i) => logbook(c.db, c.clientId, i.vehicleId, i.from, i.to)),
  addDrive: client('lohn:write', { vehicleId: zId, corrects: zId.nullable().default(null), reason: text(200), cancelled: z.boolean().default(false), ...zDrive }, (c, { vehicleId, corrects, reason, cancelled, ...d }) => ({ id: addDrive(c.db, c.clientId, vehicleId, d, { user: c.user, corrects, reason, cancelled }) })),
}
