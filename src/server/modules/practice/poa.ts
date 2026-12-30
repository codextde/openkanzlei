import { join } from 'node:path'
import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import { isTaxId } from '../../../core/payroll/checks.ts'
import { grantorName, importFile, type ImportRow, type Mark, marksOf, missingFor, type PoaLimit, poaLimits, type PoaValues, scopeOf } from '../../../core/practice/poa.ts'
import { getClient, visibleClients } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, type Ctx, fileResponse, firm, type RouteCtx, zDate, zId } from '../../module.ts'
import { saveDocument } from '../files/service.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { taxPersons } from '../taxes/service.ts'
import type { PaperRow } from './crm.ts'
import { inOffice, mustSee } from './rights.ts'

const template = join(import.meta.dir, '../../../data/steuer/vollmacht/vollmacht-2025-03-27.pdf')

async function write(form: Uint8Array, page: number, marks: Mark[]): Promise<Uint8Array> {
  const { getDocument, VerbosityLevel } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({ data: form, verbosity: VerbosityLevel.ERRORS })
  const doc = await task.promise
  try {
    const height = (await doc.getPage(page)).view[3]!
    marks.forEach((m, n) => {
      const y = height - m.top
      // Type 3 is FreeText (AnnotationEditorType.FREETEXT).
      doc.annotationStorage.setValue(`pdfjs_internal_editor_${n}`, { annotationType: 3, color: [0, 0, 0], fontSize: m.size, value: m.text, pageIndex: page - 1, rect: [m.x, y - m.size * 1.4, m.x + m.width, y], rotation: 0 })
    })
    return await doc.saveDocument()
  } finally {
    await task.destroy()
  }
}
/** Writes on the official form; it stays the form of the authority, the entries lie on it as text. pdf.js fails with new text on two pages at once. */
async function fill(marks: Mark[]): Promise<Uint8Array> {
  let form: Uint8Array = new Uint8Array(await Bun.file(template).arrayBuffer())
  for (const [page, own] of Map.groupBy(marks, (m) => m.page)) form = await write(form, page, own)
  return form
}

const usual = { without: [], sub: true, notices: true, reminders: true, from: null, only: null, keepOthers: false, data: 'limited' } as const
/** Who gives the power of attorney, as far as the program knows: both of a joint return, or the company. */
export function grantors(db: Db, c: Client): PoaValues[] {
  const base = { ...usual, without: [], place: c.city ?? '', title: '', name: '', birthDate: null, taxId: null }
  if (!['privat', 'einzelunternehmen', 'freiberufler'].includes(c.legalForm)) return [{ ...base, who: 'A', person: 'legal', name: c.name, lastName: '', firstName: '' }]
  const birthdays = db.all<{ name: string; birthday: string }>('SELECT name, birthday FROM clientContacts WHERE clientId = ? AND birthday IS NOT NULL', [c.id])
  const born = (first: string, last: string) => birthdays.find((b) => b.name.endsWith(`${first} ${last}`))?.birthday ?? null
  const known = taxPersons(db, c.id)
  if (known.length) return known.map((p, i) => ({ ...base, who: i ? 'B' : 'A', person: 'natural', ...p, birthDate: p.birthDate ?? born(p.firstName, p.lastName), taxId: p.taxId ?? (i ? null : c.taxId) }))
  const words = (c.contact ?? c.name).split(' ').filter((word) => !/^(Dr|Prof|Dipl)\b/.test(word))
  const [last, first] = !c.contact && c.name.includes(',') ? c.name.split(',').map((part) => part.trim()) as [string, string] : [words.at(-1)!, words.slice(0, -1).join(' ')]
  return [{ ...base, who: 'A', person: 'natural', lastName: last, firstName: first, birthDate: born(first, last), taxId: c.taxId }]
}

const firmLine = (db: Db): string => {
  const f = getSetting<FirmProfile>(db, 'firm', { name: '' })
  return [f.name, f.street, [f.zip, f.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
}

/** The filled form as a draft in the client's file. */
export async function draftPoa(db: Db, clientId: number, values: PoaValues, userId: number | null): Promise<number> {
  const firmName = firmLine(db)
  if (!firmName) throw new AppError('Der Name der Kanzlei fehlt. Bitte in der Verwaltung eintragen.')
  const bytes = await fill(marksOf(values, firmName))
  const title = `Vollmacht in Steuersachen, ${grantorName(values)}`
  return db.tx(() => {
    const documentId = saveDocument(db, { clientId, name: `${title.replace(/[/\\:]/g, ' ')}.pdf`, mime: 'application/pdf', bytes, kind: 'contract', status: 'filed', title, date: today(), userId })
    return db.insert('clientPapers', { clientId, kind: 'poa', title, status: 'draft', scope: scopeOf(values), poa: JSON.stringify(values), documentId, createdAt: new Date().toISOString(), createdBy: userId })
  })
}

const text = (max: number) => z.string().trim().max(max)
const zPoa = {
  who: z.enum(['A', 'B']), person: z.enum(['natural', 'legal']), name: text(160), title: text(15), lastName: text(80), firstName: text(80), birthDate: zDate.nullable(), taxId: text(20).nullable(),
  without: z.array(z.enum(Object.keys(poaLimits) as [PoaLimit, ...PoaLimit[]])), sub: z.boolean(), notices: z.boolean(), reminders: z.boolean(), from: text(16).nullable(), only: text(24).nullable(), keepOthers: z.boolean(),
  data: z.enum(['limited', 'none', 'full']), place: text(40),
}

type SignedPoa = PaperRow & { poa: string | null }
/** Signed, valid and not in the database yet; the newest of each person. */
function waiting(c: Ctx): (ImportRow & { paperId: number; clientId: number; client: string })[] {
  const visible = new Set(visibleClients(c.db, c.user, 'kanzlei:read'))
  const rows = c.db.all<SignedPoa>("SELECT p.* FROM clientPapers p JOIN clients c ON c.id = p.clientId WHERE p.kind = 'poa' AND p.status = 'signed' AND p.database = 0 AND c.archived = 0 AND (p.validUntil IS NULL OR p.validUntil >= ?) ORDER BY c.number, p.id DESC", [today()])
  const all = rows.filter((p) => visible.has(p.clientId)).map((p) => {
    const client = getClient(c.db, p.clientId)
    const values = json<PoaValues | null>(p.poa, null) ?? grantors(c.db, client)[0]!
    return { paperId: p.id, clientId: client.id, client: client.name, id: `${client.id}-${values.who}`, number: client.number, values, office: client.taxOffice ?? '', taxNumber: client.taxNumber ?? '', vatId: client.vatId }
  })
  return [...new Map(all.toReversed().map((r) => [r.id, r])).values()]
}

export const poaApi = {
  poaForm: firm('kanzlei:read', { clientId: zId }, (c, i) => {
    mustSee(c, i.clientId, 'read')
    return { people: grantors(c.db, getClient(c.db, i.clientId)), firm: firmLine(c.db) }
  }),
  createPoa: firm('kanzlei:write', { clientId: zId, ...zPoa }, async (c, { clientId, ...i }) => {
    mustSee(c, clientId)
    if (!grantorName(i)) throw new AppError('Wer erteilt die Vollmacht?', i.person === 'legal' ? 'name' : 'lastName')
    const values: PoaValues = { ...i, taxId: i.taxId?.replace(/\s/g, '') || null }
    if (values.person === 'natural' && values.taxId && !isTaxId(values.taxId)) throw new AppError('Diese Identifikationsnummer stimmt nicht. Bitte die 11 Ziffern prüfen.', 'taxId')
    if (values.birthDate && values.birthDate > today()) throw new AppError('Das Geburtsdatum liegt in der Zukunft.', 'birthDate')
    const id = await draftPoa(c.db, clientId, values, c.user.id)
    c.audit('create', 'paper', id, { kind: 'poa', scope: scopeOf(values) })
    return { id }
  }),
  /** Signed powers of attorney for the import into the chambers' database, and what some of them lack. */
  poaImport: firm('kanzlei:read', {}, (c) => {
    const rows = waiting(c).map((r) => ({ id: r.paperId, clientId: r.clientId, client: r.client, name: grantorName(r.values), fields: missingFor(r) }))
    return { ready: rows.filter((r) => !r.fields.length), missing: rows.filter((r) => r.fields.length) }
  }),
  markPoa: firm('kanzlei:write', { ids: z.array(zId).min(1).max(5000) }, (c, i) => {
    for (const r of waiting(c).filter((x) => i.ids.includes(x.paperId))) {
      mustSee(c, r.clientId)
      c.db.update('clientPapers', r.paperId, { database: 1 })
      c.audit('save', 'paper', r.paperId, { database: true })
    }
    return true
  }),
}

function importText(c: RouteCtx): Response {
  inOffice(c)
  const rows = waiting(c).filter((r) => !missingFor(r).length)
  if (!rows.length) throw new AppError('Es gibt keine vollständige Vollmacht für den Import.', undefined, 404)
  c.audit('export', 'paper', null, { poa: rows.map((r) => r.paperId) })
  return fileResponse(importFile(rows), `Vollmachtsdatenbank ${today()}.txt`, 'text/plain; charset=windows-1252')
}
export const poaRoutes = { 'GET /practice/poa-import.txt': importText }

/** Who signed, for the import into the chambers' database. */
export const poaSchema = 'ALTER TABLE clientPapers ADD COLUMN poa TEXT;'
