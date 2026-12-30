import { z } from 'zod'
import levels from '../../../data/steuer/grundsteuer-mietniveau.json'
import { makeDate, today, year as yearOf } from '../../../core/dates.ts'
import type { State } from '../../../core/tax/est.ts'
import { entryAid, missing } from '../../../core/tax/property/form.ts'
import { keyDate, noticeDue, REASONS } from '../../../core/tax/property/procedure.ts'
import { newValueNeeded } from '../../../core/tax/property/assess.ts'
import { FIRST_YEAR, KEY_YEAR } from '../../../core/tax/property/tables.ts'
import { type Facts, modelOf } from '../../../core/tax/property/types.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zDate, zId } from '../../module.ts'
import { requireStaff } from '../portal/service.ts'
import { finishDeadline, setDeadline } from '../practice/service.ts'
import { checkFacts, states, zFacts, zPlace } from './shapes.ts'
import { compare, deadlineRef, dues, getProperty, notices, type Property, properties, rates, remissions, statements, yearView } from './store.ts'

export const zTaxYear = z.number().int().min(FIRST_YEAR, `Die neue Grundsteuer gilt ab ${FIRST_YEAR}.`).max(2100)

interface RentLevel { key: string; name: string; level: number }
const parsed = new Map<string, RentLevel[]>()
/** MietNEinV; municipalities that are not listed have level 3. */
export function rentLevels(state: State, query: string): RentLevel[] {
  if (!parsed.has(state)) parsed.set(state, ((levels.orte as Record<string, string>)[state] ?? '').split(';').filter(Boolean).map((line) => { const [key, level, name] = line.split('|'); return { key: key!, level: Number(level), name: name! } }))
  const wanted = query.trim().toLocaleLowerCase('de')
  const found = parsed.get(state)!.filter((r) => r.name.toLocaleLowerCase('de').includes(wanted))
  const exact = (r: RentLevel) => { const name = r.name.toLocaleLowerCase('de'); return name === wanted || name.startsWith(`${wanted},`) ? 0 : name.startsWith(wanted) ? 1 : 2 }
  return found.sort((a, b) => exact(a) - exact(b)).slice(0, 12)
}

/** One line of the register for a tax year. */
export function registerRow(db: Db, p: Property, year: number) {
  const known = statements(db, p.id)
  const view = yearView(db, p, year, known)
  const kind = (view.statement ?? known[0])?.facts.kind ?? null
  const open = known.find((s) => s.due && !s.filedOn) ?? null
  const next = dues(db, p.id).find((d) => !d.paidOn) ?? null
  const differs = notices(db, p.id).filter((n) => n.status === 'open' && !compare(db, p, n, known).agrees).length
  return {
    id: p.id, name: p.name, address: [p.street, [p.zip, p.place].filter(Boolean).join(' ')].filter(Boolean).join(', '), state: p.state, model: modelOf(p.state), fileNumber: p.fileNumber, kind, usage: p.usage, soldOn: p.soldOn,
    value: view.assessment?.value ?? null, base: view.assessment?.base ?? null, rate: view.rate, tax: view.tax,
    declaration: open && { reason: REASONS[open.reason].label, due: open.due! }, next: next && { due: next.due, amount: next.amount }, differs,
  }
}

export function saveFacts(db: Db, property: Property, i: { id?: number; reason: keyof typeof REASONS; date?: string | null; changedOn: string | null; facts: Facts; changes: string[]; text: string; due?: string | null }, userId: number | null): number {
  checkFacts(property.state, i.facts)
  if (i.reason !== 'main' && !i.changedOn) throw new AppError('Bitte angeben, wann sich etwas geändert hat.', 'changedOn')
  const known = i.id ? statements(db, property.id).find((s) => s.id === i.id) : null
  if (i.id && !known) throw new AppError('Diese Feststellung gibt es nicht.', undefined, 404)
  if (known?.filedOn) throw new AppError('Diese Erklärung ist schon abgegeben. Bitte eine neue Änderung anlegen.')
  const date = i.reason === 'main' ? makeDate(KEY_YEAR, 1, 1) : keyDate(i.changedOn!)
  if (i.changedOn && i.changedOn < makeDate(KEY_YEAR, 1, 1)) throw new AppError('Änderungen vor 2022 gehören in die Hauptfeststellung auf den 1. Januar 2022.', 'changedOn')
  const clash = db.value<number>('SELECT id FROM landFacts WHERE propertyId = ? AND date = ? AND id IS NOT ?', [property.id, date, i.id ?? null])
  if (clash) throw new AppError(`Zum 1. Januar ${date.slice(0, 4)} gibt es schon eine Feststellung. Alle Änderungen eines Jahres gehören in eine Anzeige.`, 'changedOn')
  // § 228 Abs. 2 BewG: a new owner is only reported for a building on land of somebody else (line 42 of the notice).
  const quiet = i.reason === 'main' || (i.reason === 'owner' && !i.changes.includes('42'))
  const due = i.due ?? (quiet ? null : noticeDue(i.changedOn!, property.state).due)
  const values = { date, reason: i.reason, changedOn: i.reason === 'main' ? null : i.changedOn, facts: JSON.stringify(i.facts), changes: JSON.stringify(i.changes), text: i.text, due }
  const id = i.id ?? db.insert('landFacts', { propertyId: property.id, ...values, createdAt: new Date().toISOString(), createdBy: userId })
  if (i.id) db.update('landFacts', i.id, values)
  if (due) setDeadline(db, { clientId: property.clientId, kind: 'return', title: `Grundsteuer, ${REASONS[i.reason].label} ${date.slice(0, 4)}: ${property.name}`, due, ref: deadlineRef.statement(id) })
  else finishDeadline(db, deadlineRef.statement(id), userId)
  return id
}

function fileFacts(db: Db, property: Property, id: number, date: string, ticket: string | null, userId: number | null): void {
  const row = statements(db, property.id).find((s) => s.id === id)
  if (!row) throw new AppError('Diese Feststellung gibt es nicht.', undefined, 404)
  if (row.filedOn) throw new AppError('Diese Erklärung ist schon abgegeben.')
  db.update('landFacts', id, { filedOn: date, ticket })
  finishDeadline(db, deadlineRef.statement(id), userId)
}

const detail = (db: Db, owner: Client, id: number, year: number) => {
  const property = getProperty(db, owner.id, id)
  const known = statements(db, id)
  const view = yearView(db, property, year, known)
  return {
    property, view, rates: rates(db, id), dues: dues(db, id), remissions: remissions(db, id),
    statements: known.map((s) => {
      const before = known.find((o) => o.date < s.date) ?? null
      const at = Math.max(FIRST_YEAR, yearOf(s.date))
      const own = yearView(db, { ...property, soldOn: null }, at, [s]).assessment
      const old = before && yearView(db, { ...property, soldOn: null }, at, [before]).assessment
      return { ...s, missing: missing(property.state, property, s.facts), form: entryAid(property.state, property, s.facts, s), value: own?.value ?? null, base: own?.base ?? null, needed: own && old ? newValueNeeded(old, own) : null, before: old && { value: old.value, base: old.base } }
    }),
    notices: notices(db, id).map((n) => ({ ...n, ...compare(db, property, n, known) })),
  }
}

export const registerApi = {
  list: client('steuern:read', { year: zTaxYear }, (c, i) => ({ rows: properties(c.db, c.clientId).map((p) => registerRow(c.db, p, i.year)) })),
  get: client('steuern:read', { id: zId, year: zTaxYear }, (c, i) => detail(c.db, c.client, i.id, i.year)),
  places: client('steuern:read', { state: z.enum(states), query: z.string().trim().max(80) }, (_, i) => (i.query.length < 2 ? [] : rentLevels(i.state, i.query))),
  save: client('steuern:write', { id: zId.optional(), ...zPlace, kind: z.enum(['main', 'new']).default('main'), startedOn: zDate.nullable().default(null), facts: zFacts.optional(), rate: z.number().int().min(0).max(1_000_000).nullable().default(null) }, (c, i) => {
    requireStaff(c.user)
    return c.db.tx(() => {
      const { id: known, kind, startedOn, facts, rate, ...place } = i
      const values = { ...place, parcels: JSON.stringify(place.parcels), owners: JSON.stringify(place.owners) }
      if (known) {
        const before = getProperty(c.db, c.clientId, known)
        if (before.state !== i.state && statements(c.db, known).length) throw new AppError('Das Land lässt sich nicht mehr ändern, weil die Berechnung davon abhängt.', 'state')
      }
      const id = known ?? c.db.insert('landProperties', { ...values, clientId: c.clientId, createdAt: new Date().toISOString(), createdBy: c.user.id })
      if (known) c.db.update('landProperties', known, values)
      else {
        if (!facts) throw new AppError('Angaben zum Grundstück fehlen.', 'facts')
        saveFacts(c.db, getProperty(c.db, c.clientId, id), { reason: kind, changedOn: kind === 'main' ? null : startedOn, facts, changes: [], text: '' }, c.user.id)
        if (rate !== null) c.db.insert('landRates', { propertyId: id, fromYear: FIRST_YEAR, rate })
      }
      c.audit(known ? 'update' : 'create', 'landProperty', id, { name: i.name, place: i.place })
      return { id }
    })
  }),
  remove: client('steuern:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    const p = getProperty(c.db, c.clientId, i.id)
    if (dues(c.db, p.id).some((d) => d.paidOn)) throw new AppError('Dazu sind Zahlungen eingetragen. Bitte tragen Sie stattdessen ein, wann das Grundstück verkauft wurde.')
    return c.db.tx(() => {
      for (const s of statements(c.db, p.id)) finishDeadline(c.db, deadlineRef.statement(s.id), c.user.id)
      for (const n of notices(c.db, p.id)) finishDeadline(c.db, deadlineRef.notice(n.id), c.user.id)
      for (const d of dues(c.db, p.id)) finishDeadline(c.db, deadlineRef.due(d.id), c.user.id)
      for (const r of remissions(c.db, p.id)) finishDeadline(c.db, deadlineRef.remission(r.id), c.user.id)
      c.audit('delete', 'landProperty', p.id, { name: p.name, place: p.place, fileNumber: p.fileNumber })
      c.db.remove('landProperties', p.id)
      return true
    })
  }),
  saveStatement: client('steuern:write', { propertyId: zId, id: zId.optional(), reason: z.enum(['main', 'new', 'value', 'kind', 'both', 'owner', 'end']), changedOn: zDate.nullable(), facts: zFacts, changes: z.array(z.string().max(3)).max(30), text: z.string().trim().max(4000), due: zDate.nullable() }, (c, i) => {
    requireStaff(c.user)
    return c.db.tx(() => {
      const id = saveFacts(c.db, getProperty(c.db, c.clientId, i.propertyId), i, c.user.id)
      c.audit(i.id ? 'update' : 'create', 'landStatement', id, { reason: i.reason, changedOn: i.changedOn, due: i.due })
      return { id }
    })
  }),
  fileStatement: client('steuern:commit', { propertyId: zId, id: zId, date: zDate, ticket: z.string().trim().max(60).nullable() }, (c, i) => {
    requireStaff(c.user)
    if (i.date > today()) throw new AppError('Der Tag liegt in der Zukunft.', 'date')
    fileFacts(c.db, getProperty(c.db, c.clientId, i.propertyId), i.id, i.date, i.ticket, c.user.id)
    c.audit('file', 'landStatement', i.id, i)
    return true
  }),
  removeStatement: client('steuern:write', { propertyId: zId, id: zId }, (c, i) => {
    requireStaff(c.user)
    const all = statements(c.db, getProperty(c.db, c.clientId, i.propertyId).id)
    const row = all.find((s) => s.id === i.id)
    if (!row) throw new AppError('Diese Feststellung gibt es nicht.', undefined, 404)
    if (row.filedOn) throw new AppError('Diese Erklärung ist schon abgegeben.')
    if (all.length === 1) throw new AppError('Das ist die einzige Feststellung. Löschen Sie stattdessen das Grundstück.')
    c.db.remove('landFacts', row.id)
    finishDeadline(c.db, deadlineRef.statement(row.id), c.user.id)
    c.audit('delete', 'landStatement', row.id, { date: row.date, reason: row.reason })
    return true
  }),
}
