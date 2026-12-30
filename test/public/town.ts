import type { World } from '../helpers.ts'
import { today } from '../../src/core/dates.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { testClient } from '../helpers.ts'
import { type Actor, person } from '../admin/actors.ts'

export interface Town {
  clientId: number
  /** Determines and prepares. */
  clerk: Actor
  /** Orders. */
  chief: Actor
  cashA: Actor
  cashB: Actor
}
const perms = { stammdaten: 'read', rewe: 'commit', bank: 'commit', steuern: 'write', abschluss: 'commit', belege: 'write' }
const people = new WeakMap<World, Promise<Actor[]>>()
const roles = ['clerk', 'chief', 'casha', 'cashb']
/** Municipality with chart, products, opening balance and people who keep orders and cash apart. */
export async function town(w: World, options: { opening?: Record<string, number>; start?: string; state?: string; /** Loads a chart of its own instead. */ setUp?: (clientId: number) => Promise<unknown> } = {}): Promise<Town> {
  const c = testClient(w.db, { name: 'Gemeinde Musterau', legalForm: 'kommune', vatMethod: 'none', vatPeriod: 'none', state: options.state ?? 'NW', street: 'Marktplatz 1', zip: '59999', city: 'Musterau', iban: 'DE02120300000000202051', creditorId: 'DE98ZZZ09999999999', fiscalYearStart: options.start ?? '2026-01-01' })
  const clientId = c.id
  await (options.setUp?.(clientId) ?? w.call('public.setUp', { clientId, state: options.state ?? 'NW' }))
  // Passwords take their time, so every town of a test file has the same people.
  if (!people.has(w)) people.set(w, Promise.all(roles.map((role) => person(w, { email: `${role}@test.example` }))))
  const [clerk, chief, cashA, cashB] = (await people.get(w)!) as [Actor, Actor, Actor, Actor]
  for (const a of [clerk, chief, cashA, cashB]) w.db.insert('clientAccess', { userId: a.id, clientId, perms: JSON.stringify(perms) })
  await w.call('public.saveOfficer', { clientId, userId: chief.id, role: 'order' })
  for (const a of [cashA, cashB]) await w.call('public.saveOfficer', { clientId, userId: a.id, role: 'cash' })
  for (const [nr, name] of [['111', 'Verwaltung'], ['211', 'Grundschule'], ['538', 'Abwasser'], ['541', 'Gemeindestraßen'], ['611', 'Steuern']]) await w.call('public.saveProduct', { clientId, nr: productIn(options.state ?? 'NW', nr!), name })
  if (options.opening) await w.call('public.saveOpening', { clientId, year: Number((options.start ?? '2026').slice(0, 4)), balances: Object.entries(options.opening).map(([account, amount]) => ({ account, amount })) })
  return { clientId, clerk, chief, cashA, cashB }
}
/** The books reach today, for what the program dates itself. */
export async function upToToday(w: World, { clientId, clerk }: Town): Promise<void> {
  while (!fiscalYearAt(w.db, clientId, today())) await clerk.call('clients.addYear', { clientId })
}
export const anna = { name: 'Anna Beispiel', street: 'Am Bach 3', zip: '59999', city: 'Musterau', iban: 'DE75512108001245126199', email: null }

const hesse: Record<string, string> = { 111: '01.01', 211: '03.01', 538: '11.08', 541: '12.01', 611: '16.01' }
/** The product group in the numbering of the state: 541 is 54.10 in Baden-Württemberg. */
export const productIn = (state: string, nr: string) => (state === 'HE' ? hesse[nr]! : state === 'BW' ? `${nr.slice(0, 2)}.${nr[2]}0` : nr)
/** An order from draft to the item, by the right people. */
export async function order(t: Town, input: { direction: 'in' | 'out'; date: string; due?: string; amount: number; product: string; account: string; text?: string; measure?: string; reservationId?: number | null; partnerId?: number; person?: Partial<typeof anna> & { name: string } }): Promise<number> {
  const { id } = await t.clerk.call('public.saveOrder', { clientId: t.clientId, person: anna, text: 'Zahlung', due: input.due ?? input.date, ...input })
  await t.clerk.call('public.determineOrder', { clientId: t.clientId, id })
  await t.chief.call('public.approveOrder', { clientId: t.clientId, id })
  return id
}
