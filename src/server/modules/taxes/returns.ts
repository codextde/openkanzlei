import { z } from 'zod'
import { isDate, today, year as yearOf } from '../../../core/dates.ts'
import { annualReturn } from '../../../core/tax/deadlines.ts'
import { incomeReturn } from '../../../core/tax/incomeReturn.ts'
import { allowed, getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, type ClientCtx, type RouteCtx, zId } from '../../module.ts'
import { namesFor, readDoc, sightSql } from '../documents/access.ts'
import { documentKinds, saveDocument } from '../files/service.ts'
import { approvalFor, requireStaff, withdrawApproval } from '../portal/service.ts'
import { placeOf } from '../practice/plan.ts'
import { dueInBook, setDeadline } from '../practice/service.ts'
import { formIn, taxedAs } from './formChange.ts'
import { estFigures, isEstYear } from './est.ts'
import { figuresOf } from './figures.ts'
import { formOf } from './forms/index.ts'
import { type Data, effective, type Field, findGroup, type FormDef, type Group, groupKey, inYear, isAutomatic, linkChoices, only, type Person, type Reader, splitPath, type Value } from './forms/types.ts'
import { type RequestKey, requests } from './forms/requests.ts'
import { hintsFor } from './hints.ts'
import { farmDeadline, homeOfficeOf, kindLabel, ownIncome, paysTradeTax, saveIncome } from './incomeKind.ts'
import { linesOf } from './lines.ts'
import { optimise } from './optimise.ts'
import { partnersFromAccounts } from './partnerItems.ts'
import { papersOf } from './papers.ts'
import { carryOver, flat, snapshot } from './snapshot.ts'
import { firstEntries } from './personalRequests.ts'
import { requestDue } from './requests.ts'
import { firstOwner, isSole, mayAssess, mustAssess, officeName, ownersElsewhere } from './soleFest.ts'
import { returnKinds, returnStates, type ReturnStatus } from './states.ts'
import { dataOf, findReturn, getReturn, isDone, logReturn, type ReturnRow } from './store.ts'

export const zKind = z.enum(Object.keys(returnKinds) as [keyof typeof returnKinds])
export const zTaxYear = z.number().int().min(2020).max(2100)
export const nameOf = (row: Pick<ReturnRow, 'kind' | 'year' | 'title'>) => `${row.kind === 'other' ? row.title : returnKinds[row.kind]} ${row.year}`

type AnnualKind = 'est' | 'kst' | 'gewst' | 'fest'
/** Returns a client has to file, by legal form and kind of income. */
export function kindsFor(db: Db, c: Client): AnnualKind[] {
  const own = incomeReturn(c.legalForm)
  return [...(own ? [own] : []), ...(paysTradeTax(db, c) ? (['gewst'] as const) : []), ...(mustAssess(db, c) ? (['fest'] as const) : [])]
}

/** The same for one year, after an option of § 1a KStG. */
export const kindsIn = (db: Db, c: Client, year: number) => kindsFor(db, taxedAs(db, c, year))
/** What a client may file beside that: the Feststellung of a sole owner. */
export const alsoFor = (db: Db, c: Client): AnnualKind[] => (mayAssess(db, c) && !mustAssess(db, c) ? ['fest'] : [])
export function refusal(db: Db, c: Client, kind: AnnualKind): string {
  const own = kind === 'gewst' ? ownIncome(db, c) : null
  return `Die Erklärung „${returnKinds[kind]}“ ${own && own.kind !== 'trade' ? `gibt es hier nicht. Die Einkünfte sind ${kindLabel(own.kind)}.` : 'gibt es bei dieser Rechtsform nicht.'}`
}

function firstData(db: Db, c: Client, year: number, kind: ReturnRow['kind']): Data {
  if (kind === 'fest') return isSole(c) ? firstOwner(c) : partnersFromAccounts(db, c, year)
  if (kind !== 'est') return {}
  const words = (c.contact ?? c.name).replace(/^Dr\.\s+/, '').split(/\s+/)
  const person = { firstName: words.slice(0, -1).join(' ') || null, lastName: words.at(-1) ?? null, taxId: c.taxId }
  const data: Data = { 'person:A': [{ id: only, values: person }] }
  const own = ownIncome(db, c)
  const annex = own && ({ trade: 'business', free: 'business', farm: 'farm', rent: 'otherRental', capital: 'bank' } as const)[own.kind]
  // Name and kind follow the books.
  for (const group of [annex, own?.farmBeside && 'farm']) if (group) data[`${group}:A`] = [{ id: 'own', values: { ...(group === 'business' ? { name: c.name } : {}), client: c.id } }]
  return data
}

const lasting = (last: Reader): Data => carryOver(last.form, snapshot(last))

/** The return of a year; a new one starts with the lasting entries of last year and gets its deadline. */
export function ensureReturn(db: Db, c: Client, year: number, kind: ReturnRow['kind'], options: { title?: string; due?: string; form?: RequestKey; userId?: number | null } = {}): number {
  const title = kind === 'other' ? (options.title ?? '') : ''
  const existing = db.value<number>('SELECT id FROM taxReturns WHERE clientId = ? AND year = ? AND kind = ? AND title = ?', [c.id, year, kind, title])
  if (existing) return existing
  const last = kind === 'other' ? null : findReturn(db, c.id, year - 1, kind)
  const data = last ? lasting(figuresOf(db, c, last).reader) : options.form ? firstEntries(db, c, options.form, year) : firstData(db, formIn(db, c, year), year, kind)
  const due = options.form ? null : (options.due ?? annualReturn(year, { advised: true, farming: farmDeadline(db, c) }, placeOf(db, c.id)).due)
  const now = new Date().toISOString()
  const id = db.insert('taxReturns', { clientId: c.id, year, kind, title, form: options.form, data: JSON.stringify(data), due, createdAt: now, createdBy: options.userId, updatedAt: now })
  if (due) setDeadline(db, { clientId: c.id, kind: 'return', title: `${kind === 'other' ? title : returnKinds[kind]} ${year}`, due, ref: deadlineRef({ id, clientId: c.id, kind, year }) })
  logReturn(db, id, 'created', options.userId ?? null, last ? `Angaben aus ${year - 1} übernommen` : null)
  refreshTotals(db, c, id)
  return id
}
export const deadlineRef = (row: Pick<ReturnRow, 'id' | 'clientId' | 'kind' | 'year'>) => (row.kind === 'other' ? `return:${row.clientId}:other:${row.id}` : `return:${row.clientId}:${row.kind}:${row.year}`)
/** From the deadline book: orders of the tax office and extensions move it there. */
export const dueOf = (db: Db, row: Pick<ReturnRow, 'id' | 'clientId' | 'kind' | 'year' | 'due'>): string | null => dueInBook(db, deadlineRef(row)) ?? row.due
export const approvalRef = (id: number) => `tax:${id}`

/** Keeps the figures of the overview in step. */
export function refreshTotals(db: Db, c: Client, id: number): void {
  const row = getReturn(db, c.id, id)
  const { reader, outcome } = figuresOf(db, c, row)
  db.run('UPDATE taxReturns SET total = ?, payable = ? WHERE id = ?', [outcome?.total ?? null, outcome?.payable ?? null, id])
  const due = row.form ? requestDue(db, c, row, reader) : null
  if (!due || due === row.due) return
  db.update('taxReturns', id, { due })
  setDeadline(db, { clientId: c.id, kind: 'return', title: nameOf(row), due, ref: deadlineRef(row) })
}

// ---------------------------------------------------------------------------------------------------------------------
// Editing

export function editable(row: ReturnRow): ReturnRow {
  if (isDone(row)) throw new AppError('Diese Erklärung ist abgegeben. Für Änderungen bitte eine berichtigte Erklärung anfangen.')
  return row
}

function check(c: ClientCtx, form: FormDef, data: Data, group: Group, person: Person | null, field: Field, value: Value): Value {
  if (value === null || value === '') return null
  const wrong = () => new AppError(`${field.label}: Dieser Wert passt hier nicht.`)
  switch (field.type) {
    case 'money':
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || Math.abs(value) > 1e13) throw wrong()
      return value
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e6) throw wrong()
      return value
    case 'date':
      if (typeof value !== 'string' || !isDate(value)) throw wrong()
      return value
    case 'switch':
      if (typeof value !== 'boolean') throw wrong()
      return value || null
    case 'select':
      if (typeof value !== 'string' || !field.options?.[value]) throw wrong()
      return value
    case 'entry':
      if (typeof value !== 'string' || !linkChoices(form, field, data, person).includes(value)) throw wrong()
      return value
    case 'client':
      // The figures of the other client show up here, so the person needs the right there as well.
      if (typeof value !== 'number' || !allowed(c.db, c.user, 'steuern:read', value)) throw new AppError('Für diesen Mandanten fehlt Ihnen das Recht.', undefined, 403)
      return value
    default:
      if (typeof value !== 'string' || value.length > 2000) throw wrong()
      return group.id === 'person' && field.id === 'taxId' ? value.replace(/\s/g, '') : value.trim()
  }
}

/** Applies changes to the entries and keeps status, approval and totals right. */
export function change(c: ClientCtx, row: ReturnRow, edit: (data: Data) => void, note: unknown): void {
  // The automatic entries take part, so that a typed value finds its place.
  const data = editable(row).kind === 'fest' || row.form ? structuredClone(figuresOf(c.db, c.client, row).reader.data) : dataOf(row)
  edit(data)
  const status: ReturnStatus = row.status === 'review' ? 'review' : 'working'
  if (row.status === 'client') {
    withdrawApproval(c.db, approvalRef(row.id))
    logReturn(c.db, row.id, 'withdrawn', c.user.id, 'Freigabe zurückgezogen, weil sich etwas geändert hat')
  }
  c.db.update('taxReturns', row.id, { data: JSON.stringify(data), status, updatedAt: new Date().toISOString(), updatedBy: c.user.id })
  refreshTotals(c.db, c.client, row.id)
  c.audit('update', 'taxReturn', row.id, note)
}

/** "job:A/3f2a/gross", or "paper:<key>" for the document list. */
const zPath = z.string().regex(/^[\w:./-]{1,120}$/)
const zValue = z.union([z.string(), z.number(), z.boolean(), z.null()])
const zKey = z.string().regex(/^[a-zA-Z0-9]+(:[AB])?$/)

function groupOf(row: ReturnRow, key: string): Group {
  const [id = '', person] = key.split(':')
  const group = findGroup(formOf(row), id)
  if (!group || Boolean(group.perPerson) !== Boolean(person) || !inYear(group, row.year)) throw new AppError('Diesen Abschnitt gibt es in der Erklärung nicht.')
  return group
}

export function setValues(c: ClientCtx, row: ReturnRow, changes: { path: string; value: Value }[]): void {
  change(c, row, (data) => {
    for (const { path, value } of changes) {
      const at = splitPath(path)
      const group = groupOf(row, at.key)
      const field = group.fields.find((f) => f.id === at.field)
      if (!field) throw new AppError('Dieses Feld gibt es in der Erklärung nicht.')
      const items = (data[at.key] ??= [])
      let item = items.find((i) => i.id === at.item)
      if (!item) {
        if (group.list || at.item !== only) throw new AppError('Diesen Eintrag gibt es nicht mehr.')
        items.push((item = { id: only, values: {} }))
      }
      const checked = check(c, formOf(row), data, group, at.person, field, value)
      if (checked === null) delete item.values[at.field]
      else item.values[at.field] = checked
    }
  }, changes)
}

/** Copies what is still empty from last year: one field, one entry, one topic or everything. */
function takeOver(c: ClientCtx, row: ReturnRow, wanted: (path: string, topic: string) => boolean): number {
  const last = row.kind === 'other' ? null : findReturn(c.db, c.clientId, row.year - 1, row.kind)
  if (!last) throw new AppError(`Für ${row.year - 1} gibt es hier keine Erklärung.`)
  const form = formOf(row)
  const before = snapshot(figuresOf(c.db, c.client, last).reader)
  const { reader } = figuresOf(c.db, c.client, row)
  let taken = 0
  change(c, row, (data) => {
    for (const topic of form.topics) {
      for (const group of topic.groups) {
        for (const key of group.perPerson ? [groupKey(group, 'A'), groupKey(group, 'B')] : [group.id]) {
          for (const old of (before[key] ?? []).filter((i) => !isAutomatic(i.id))) {
            for (const [field, value] of Object.entries(old.values)) {
              const path = `${key}/${old.id}/${field}`
              if (!wanted(path, topic.id) || effective(data, reader.suggestions, path) !== null) continue
              const items = (data[key] ??= [])
              let item = items.find((i) => i.id === old.id)
              if (!item) items.push((item = { id: old.id, values: {} }))
              item.values[field] = value
              taken++
            }
          }
        }
      }
    }
  }, { takenFrom: row.year - 1 })
  return taken
}

const fieldDocuments = (db: Db, clientId: number, returnId: number) =>
  db.all<{ path: string; id: number; name: string; title: string | null; mime: string; origin: string | null; taken: string | number | null }>('SELECT f.path, d.id, d.name, d.title, d.mime, f.origin, f.taken FROM taxFieldDocuments f JOIN documents d ON d.id = f.documentId WHERE f.returnId = ? AND d.clientId = ? AND d.deletedAt IS NULL ORDER BY d.id', [returnId, clientId])

export const returnApi = {
  /** Every return of the client, newest year first. */
  returns: client('steuern:read', {}, (c) => {
    const rows = c.db.all<ReturnRow & { userName: string | null; assessmentId: number | null }>(
      'SELECT r.*, u.name AS userName, (SELECT id FROM taxAssessments a WHERE a.returnId = r.id ORDER BY a.id DESC LIMIT 1) AS assessmentId FROM taxReturns r LEFT JOIN users u ON u.id = r.userId WHERE r.clientId = ? ORDER BY r.year DESC, r.kind', [c.clientId])
    return {
      kinds: [...new Set([...kindsFor(c.db, c.client), ...[0, 1, 2].flatMap((ago) => kindsIn(c.db, c.client, yearOf(today()) - ago))])],
      also: alsoFor(c.db, c.client),
      rows: rows.map((r) => ({ id: r.id, year: r.year, kind: r.kind, title: nameOf(r), status: r.status, due: dueOf(c.db, r), userName: r.userName, total: r.total, payable: r.payable, corrected: Boolean(r.corrected), filedAt: r.filedAt, assessmentId: r.assessmentId, approval: r.status === 'client' ? (approvalFor(c.db, approvalRef(r.id))?.status ?? null) : null })),
    }
  }),
  /** Kind of income of a sole owner or a partnership, and the tax offices of business and home; null for those who pay corporation tax and private people. */
  income: client('steuern:read', {}, (c) => {
    const own = ownIncome(c.db, c.client)
    if (!own) return null
    const sole = isSole(c.client)
    const usual = own.chosen ? ownIncome(c.db, { ...c.client, settings: '{}' })! : own
    return {
      kind: own.kind, label: kindLabel(own.kind), source: own.source, chosen: own.chosen, usual: kindLabel(usual.kind), farmBeside: own.farmBeside,
      offers: own.offers.length > 1 ? own.offers.map((value) => ({ value, label: kindLabel(value) })) : [],
      trade: paysTradeTax(c.db, c.client), noRate: own.kind === 'trade' && c.client.tradeTaxRate === null, separate: mustAssess(c.db, c.client),
      office: { nr: c.client.taxOffice, name: officeName(c.client.taxOffice) }, home: sole ? { nr: homeOfficeOf(c.client), name: officeName(homeOfficeOf(c.client)) } : null,
      owners: ownersElsewhere(c.db, c.client).filter((o) => c.can('steuern:read', o.id)).map((o) => ({ ...o, office: officeName(o.taxOffice) })),
    }
  }),
  saveIncome: client('steuern:write', { kind: z.enum(['trade', 'free', 'farm', 'rent', 'capital']).nullable(), homeOffice: z.string().regex(/^\d{4}$/, 'Finanzamt mit vier Ziffern').nullable() }, (c, i) => {
    requireStaff(c.user)
    saveIncome(c.db, c.client, i)
    c.audit('save', 'client', c.clientId, i)
    const now = getClient(c.db, c.clientId)
    for (const r of c.db.all<{ id: number }>("SELECT id FROM taxReturns WHERE clientId = ? AND kind <> 'other' AND status NOT IN ('filed','assessed')", [c.clientId])) refreshTotals(c.db, now, r.id)
    return true
  }),
  open: client('steuern:write', { year: zTaxYear, kind: zKind, title: z.string().trim().min(2, 'Bitte benennen').max(120).optional(), due: z.string().refine(isDate, 'Datum fehlt').optional() }, (c, i) => {
    if (i.kind === 'other' && !i.title) throw new AppError('Bitte die Erklärung benennen.', 'title')
    if (i.kind !== 'other' && ![...kindsIn(c.db, c.client, i.year), ...alsoFor(c.db, formIn(c.db, c.client, i.year))].includes(i.kind)) throw new AppError(refusal(c.db, c.client, i.kind), 'kind')
    if (i.kind === 'est' && !isEstYear(i.year)) throw new AppError('Einkommensteuer rechnet das Programm für 2024 bis 2027.', 'year')
    const id = ensureReturn(c.db, c.client, i.year, i.kind, { title: i.title, due: i.due, userId: c.user.id })
    c.audit('create', 'taxReturn', id, i)
    return { id }
  }),
  /** Starts a form beside the annual returns, or opens the one that is still being worked on. */
  openRequest: client('steuern:write', { form: z.enum(Object.keys(requests) as [RequestKey]), year: zTaxYear }, (c, i) => {
    requireStaff(c.user)
    const { title, legalForms } = requests[i.form]
    if (!legalForms.includes(c.client.legalForm)) throw new AppError(`„${title}“ gibt es bei dieser Rechtsform nicht.`)
    const same = c.db.all<{ id: number; form: string | null; status: ReturnStatus }>("SELECT id, form, status FROM taxReturns WHERE clientId = ? AND year = ? AND kind = 'other' AND (title = ? OR title LIKE ?)", [c.clientId, i.year, title, `${title} (%`])
    const going = same.find((r) => r.form === i.form && !isDone(r))
    if (going) return { id: going.id }
    const id = ensureReturn(c.db, c.client, i.year, 'other', { title: same.length ? `${title} (${same.length + 1})` : title, form: i.form, userId: c.user.id })
    c.audit('create', 'taxReturn', id, i)
    return { id }
  }),
  return: client('steuern:read', { id: zId }, (c, i) => {
    const row = getReturn(c.db, c.clientId, i.id)
    const { reader, outcome } = figuresOf(c.db, c.client, row)
    const lastRow = row.kind === 'other' ? null : findReturn(c.db, c.clientId, row.year - 1, row.kind)
    const last = lastRow && figuresOf(c.db, c.client, lastRow)
    const previous = last && flat(snapshot(last.reader))
    const staff = c.user.kind === 'staff'
    const named = namesFor(c, c.clientId)
    return {
      id: row.id, year: row.year, kind: row.kind, form: row.form as RequestKey | null, name: nameOf(row), title: row.title, status: row.status, due: dueOf(c.db, row), userId: row.userId, corrected: Boolean(row.corrected), filedAt: row.filedAt, filingId: row.filingId, collectedAt: row.collectedAt, updatedAt: row.updatedAt,
      note: staff ? row.note : null, approval: approvalFor(c.db, approvalRef(row.id)),
      data: reader.data, suggestions: reader.suggestions, lines: linesOf(reader, row.year), outcome, previous,
      previousOutcome: last?.outcome ? { year: row.year - 1, total: last.outcome.total, payable: last.outcome.payable, steps: last.outcome.steps, headline: last.outcome.headline } : null,
      hints: isDone(row) ? [] : hintsFor(c.db, row, c.client, reader, previous, outcome),
      documents: fieldDocuments(c.db, c.clientId, row.id).map((d) => ({ ...d, name: named(d.id, d.name), title: named(d.id, d.title) })),
      papers: papersOf(c.db, c.client, row, reader, c),
      assessmentId: c.db.value<number>('SELECT id FROM taxAssessments WHERE returnId = ? ORDER BY id DESC LIMIT 1', [row.id]),
      log: staff ? c.db.all<{ id: number; at: string; action: string; detail: string | null; name: string | null }>('SELECT l.id, l.at, l.action, l.detail, u.name FROM taxReturnLog l LEFT JOIN users u ON u.id = l.userId WHERE l.returnId = ? ORDER BY l.id DESC', [row.id]) : [],
    }
  }),
  save: client('steuern:write', { id: zId, changes: z.array(z.object({ path: z.string().max(120), value: zValue })).min(1).max(500) }, (c, i) => {
    setValues(c, getReturn(c.db, c.clientId, i.id), i.changes)
    return true
  }),
  addEntry: client('steuern:write', { id: zId, key: zKey }, (c, i) => {
    const row = getReturn(c.db, c.clientId, i.id)
    if (!groupOf(row, i.key).list) throw new AppError('Hier gibt es nur einen Eintrag.')
    const item = crypto.randomUUID().slice(0, 8)
    change(c, row, (data) => void (data[i.key] ??= []).push({ id: item, values: {} }), { added: i.key })
    return { item }
  }),
  removeEntry: client('steuern:write', { id: zId, key: zKey, item: z.string().max(40) }, (c, i) => {
    const row = getReturn(c.db, c.clientId, i.id)
    groupOf(row, i.key)
    if (isAutomatic(i.item)) throw new AppError('Dieser Eintrag folgt dem Jahresabschluss. Bitte dort ändern oder hier den Betrag überschreiben.')
    change(c, row, (data) => void (data[i.key] = (data[i.key] ?? []).filter((x) => x.id !== i.item)), { removed: dataOf(row)[i.key]?.find((x) => x.id === i.item) })
    c.db.run('DELETE FROM taxFieldDocuments WHERE returnId = ? AND path LIKE ?', [row.id, `${i.key}/${i.item}/%`])
    return true
  }),
  takeOver: client('steuern:write', { id: zId, topic: z.string().max(40).optional(), path: z.string().max(120).optional() }, (c, i) => ({
    taken: takeOver(c, getReturn(c.db, c.clientId, i.id), (path, topic) => (i.path ? path === i.path || path.startsWith(`${i.path}/`) : !i.topic || topic === i.topic)),
  })),
  optimise: client('steuern:read', { id: zId }, (c, i) => {
    const row = getReturn(c.db, c.clientId, i.id)
    if (row.kind !== 'est' || !isEstYear(row.year)) return []
    const { reader, outcome } = estFigures(c.db, c.client, row.year, row)
    return optimise(reader, c.client, row.year, outcome, today())
  }),

  setStatus: client('steuern:write', { id: zId, status: z.enum(['open', 'requested', 'complete', 'working', 'review']) }, (c, i) => {
    requireStaff(c.user)
    const row = editable(getReturn(c.db, c.clientId, i.id))
    if (row.status === 'client') withdrawApproval(c.db, approvalRef(row.id))
    c.db.update('taxReturns', row.id, { status: i.status })
    logReturn(c.db, row.id, 'status', c.user.id, returnStates[i.status])
    return true
  }),
  assign: client('steuern:write', { id: zId, userId: zId.nullable(), note: z.string().max(4000).nullable() }, (c, i) => {
    requireStaff(c.user)
    const row = getReturn(c.db, c.clientId, i.id)
    if (i.userId && !c.db.value("SELECT id FROM users WHERE id = ? AND kind = 'staff'", [i.userId])) throw new AppError('Diese Person arbeitet nicht in der Kanzlei.', 'userId')
    c.db.update('taxReturns', row.id, { userId: i.userId, note: i.note })
    return true
  }),
  /** Starts a corrected return (§ 153 AO); the filed figures stay in the log and with the assessment. */
  correct: client('steuern:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    const row = getReturn(c.db, c.clientId, i.id)
    if (!isDone(row)) throw new AppError('Diese Erklärung ist noch nicht abgegeben. Sie lässt sich einfach ändern.')
    c.db.update('taxReturns', row.id, { status: 'working', corrected: 1 })
    logReturn(c.db, row.id, 'corrected', c.user.id, 'Berichtigte Erklärung angefangen')
    refreshTotals(c.db, c.client, row.id)
    c.audit('correct', 'taxReturn', row.id)
    return true
  }),
  remove: client('steuern:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    const row = editable(getReturn(c.db, c.clientId, i.id))
    if (row.filedAt) throw new AppError('Eine abgegebene Erklärung bleibt erhalten.')
    withdrawApproval(c.db, approvalRef(row.id))
    c.audit('delete', 'taxReturn', row.id, row)
    c.db.remove('taxReturns', row.id)
    return true
  }),

  attach: client('steuern:write', { id: zId, path: zPath, documentId: zId, on: z.boolean() }, (c, i) => {
    const row = getReturn(c.db, c.clientId, i.id)
    if (i.on) c.db.run('INSERT OR IGNORE INTO taxFieldDocuments (returnId, path, documentId) VALUES (?, ?, ?)', [row.id, i.path, readDoc(c, i.documentId).id])
    else c.db.run('DELETE FROM taxFieldDocuments WHERE returnId = ? AND path = ? AND documentId = ?', [row.id, i.path, i.documentId])
    return true
  }),
  /** Documents of the client that may prove a figure. */
  documents: client('steuern:read', { search: z.string().trim().max(80).optional() }, (c, i) =>
    c.db
      .all<{ id: number; name: string; title: string | null; kind: keyof typeof documentKinds; date: string | null; mime: string; createdAt: string }>(
        `SELECT id, name, title, kind, date, mime, createdAt FROM documents d WHERE ${sightSql(c)} AND d.deletedAt IS NULL AND ($all = 1 OR kind IN ('tax','assessment'))
         AND ($search IS NULL OR name LIKE $search OR title LIKE $search OR partnerName LIKE $search) ORDER BY kind IN ('tax','assessment') DESC, id DESC LIMIT 40`,
        { clientId: c.clientId, search: i.search ? `%${i.search}%` : null, all: c.can('belege:read') })
      .map((d) => ({ ...d, kindName: documentKinds[d.kind] })),
  ),
}

const filesOf = async (form: FormData) => {
  const files = form.getAll('file').filter((f): f is File => typeof f !== 'string')
  if (!files.length) throw new AppError('Es ist keine Datei angekommen.')
  return Promise.all(files.map(async (f) => ({ name: f.name || 'Beleg', mime: f.type || 'application/octet-stream', bytes: new Uint8Array(await f.arrayBuffer()) })))
}
/** POST /taxes/:clientId/assessment-file: the scan of an assessment, to be read next. */
export async function uploadAssessment(c: RouteCtx): Promise<Response> {
  const owner = c.requireClient(Number(c.params.clientId), 'steuern:write')
  const [file] = await filesOf(await c.req.formData())
  return Response.json({ id: saveDocument(c.db, { clientId: owner.id, ...file!, kind: 'assessment', status: 'filed', date: today(), source: 'upload', userId: c.user.id }) })
}

/** POST /taxes/:clientId/:id/upload with files, and either a field (path) or an entry of the document list (paper). */
export async function uploadToReturn(c: RouteCtx): Promise<Response> {
  const owner = c.requireClient(Number(c.params.clientId), 'steuern:write')
  const row = getReturn(c.db, owner.id, Number(c.params.id))
  const form = await c.req.formData()
  const path = zPath.or(z.literal('')).parse(String(form.get('path') ?? ''))
  const title = String(form.get('title') ?? '').slice(0, 200) || null
  const stored = await filesOf(form)
  const ids = c.db.tx(() =>
    stored.map((f) => {
      const id = saveDocument(c.db, { clientId: owner.id, ...f, kind: 'tax', status: 'filed', title, date: today(), source: 'upload', data: { taxReturn: row.id, year: row.year }, userId: c.user.id })
      if (path) c.db.run('INSERT OR IGNORE INTO taxFieldDocuments (returnId, path, documentId) VALUES (?, ?, ?)', [row.id, path, id])
      return id
    }),
  )
  c.db.tx(() => {
    if (path.startsWith('paper:')) c.db.run("INSERT INTO taxItems (returnId, key, title, state, doneAt) VALUES ($id, $key, $title, 'received', $at) ON CONFLICT DO UPDATE SET state = 'received', doneAt = excluded.doneAt", { id: row.id, key: path.slice(6), title: title ?? 'Unterlage', at: new Date().toISOString() })
  })
  return Response.json({ ids })
}
