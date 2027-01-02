import { z } from 'zod'
import { isDate, localDay, makeDate, year } from '../../../core/dates.ts'
import { type Db, json } from '../../db.ts'
import { AppError, client, type Ctx, firm, self, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { type DocumentKind, keepUntil, longVouchers } from '../files/service.ts'
import { readDoc, requireStaff } from './access.ts'
import { autoRun } from './flows.ts'
import { short, zKind } from './shapes.ts'
import { dataOf, type Doc } from './store.ts'
import { requireOpenVersion, requireUnlocked } from './versions.ts'

/** Types of the firm's own, each with the fields it wants to find papers by. */
export const fieldKinds = { text: 'Text', date: 'Datum', number: 'Zahl', money: 'Betrag', choice: 'Auswahl' } as const
export interface TypeField {
  key: string
  label: string
  type: keyof typeof fieldKinds
  required: boolean
  options: string[]
}
export interface DocumentType {
  id: number
  name: string
  kind: DocumentKind
  folder: string | null
  /** Years to keep, from the end of the year; null for the period of the law. */
  keepYears: number | null
  fields: TypeField[]
}
const read = (row: Omit<DocumentType, 'fields'> & { fields: string }): DocumentType => ({ id: row.id, name: row.name, kind: row.kind, folder: row.folder, keepYears: row.keepYears, fields: json(row.fields, []) })
export const typeOfDoc = (db: Db, id: number | null): DocumentType | null => {
  const row = id ? db.one<Omit<DocumentType, 'fields'> & { fields: string }>('SELECT * FROM documentTypes WHERE id = ?', [id]) : null
  return row && read(row)
}
export const valuesOf = (db: Db, documentId: number): Record<string, string> => Object.fromEntries(db.all<{ field: string; value: string }>('SELECT field, value FROM documentValues WHERE documentId = ?', [documentId]).map((v) => [v.field, v.value]))

const legalYears = (kind: DocumentKind) => year(keepUntil(kind, '2000-06-01')) - 2000
/** The period of the law, or the longer one of the own type. */
export function retentionFor(db: Db, d: Pick<Doc, 'clientId' | 'kind' | 'typeId' | 'date' | 'createdAt'>): string {
  const day = d.date ?? localDay(d.createdAt)
  const legal = keepUntil(d.kind, day, longVouchers(db, d.clientId))
  const years = typeOfDoc(db, d.typeId)?.keepYears
  const own = years ? makeDate(year(day) + years, 12, 31) : ''
  return own > legal ? own : legal
}

/** "31.12.2030" -> "2030-12-31", "1.850,00" -> "1850.00": stored so that they sort. */
function tidy(field: TypeField, raw: string): string {
  const text = raw.trim()
  if (field.type === 'date') {
    const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text)
    const date = german ? `${german[3]}-${german[2]!.padStart(2, '0')}-${german[1]!.padStart(2, '0')}` : text
    if (!isDate(date)) throw new AppError(`„${field.label}“: ${text} ist kein Datum.`, field.key)
    return date
  }
  if (field.type === 'number' || field.type === 'money') {
    const plain = text.includes(',') ? text.replace(/\./g, '').replace(',', '.') : text
    if (!/^-?\d{1,12}(\.\d{1,6})?$/.test(plain)) throw new AppError(`„${field.label}“: ${text} ist ${field.type === 'money' ? 'kein Betrag' : 'keine Zahl'}.`, field.key)
    return field.type === 'money' ? Number(plain).toFixed(2) : plain
  }
  if (field.type === 'choice' && !field.options.includes(text)) throw new AppError(`„${field.label}“: ${text} steht nicht zur Auswahl.`, field.key)
  return text.slice(0, 300)
}

/** Gives a document its type; kind, folder and period follow. */
export function setType(db: Db, doc: Doc, typeId: number | null): void {
  const type = typeOfDoc(db, typeId)
  const fixed = doc.finalAt !== null || ['booked', 'approval', 'approved'].includes(doc.status)
  const kind = type && !fixed ? type.kind : doc.kind
  if (type && type.kind !== kind) throw new AppError(`„${type.name}“ ist für eine andere Art von Dokument gedacht.`, 'typeId')
  db.update('documents', doc.id, { typeId, kind, folder: doc.folder ?? type?.folder ?? undefined, keepUntil: retentionFor(db, { ...doc, kind, typeId }), data: type ? JSON.stringify({ ...dataOf(doc), autoKind: false }) : undefined })
}

function setValues(db: Db, doc: Doc, type: DocumentType | null, values: Record<string, string>): void {
  const rows = (type?.fields ?? []).flatMap((f) => {
    const raw = values[f.key]?.trim() ?? ''
    if (!raw && f.required) throw new AppError(`„${f.label}“ fehlt.`, f.key)
    return raw ? [[f.key, tidy(f, raw)] as const] : []
  })
  db.run('DELETE FROM documentValues WHERE documentId = ?', [doc.id])
  for (const [field, value] of rows) db.insert('documentValues', { documentId: doc.id, field, value })
}

const zField = z.object({ key: z.string().regex(/^[a-z0-9_]{1,40}$/i), label: z.string().trim().min(1, 'Name des Felds fehlt').max(60), type: z.enum(Object.keys(fieldKinds) as [TypeField['type'], ...TypeField['type'][]]), required: z.boolean(), options: z.array(z.string().trim().min(1).max(80)).max(50) })
const types = (c: Ctx) => readRows('Belegart', c.db.all<Omit<DocumentType, 'fields'> & { fields: string }>('SELECT * FROM documentTypes WHERE archived = 0 ORDER BY name COLLATE NOCASE'), read)

export const typeApi = {
  documentTypes: self({}, (c) => (c.user.kind === 'staff' ? types(c) : [])),
  saveDocumentType: firm('kanzlei:write', { id: zId.nullable().default(null), name: z.string().trim().min(2, 'Name fehlt').max(80), kind: zKind, folder: short(80).nullable(), keepYears: z.number().int().min(1).max(100).nullable(), fields: z.array(zField).max(30) }, (c, { id, ...i }) => {
    if (c.db.value('SELECT 1 FROM documentTypes WHERE lower(name) = lower(?) AND id IS NOT ?', [i.name, id])) throw new AppError('Eine Art mit diesem Namen gibt es schon.', 'name')
    if (i.keepYears !== null && i.keepYears < legalYears(i.kind)) throw new AppError(`Dokumente dieser Art sind mindestens ${legalYears(i.kind)} Jahre aufzubewahren (§ 147 AO).`, 'keepYears')
    if (new Set(i.fields.map((f) => f.key)).size < i.fields.length || new Set(i.fields.map((f) => f.label.toLowerCase())).size < i.fields.length) throw new AppError('Zwei Felder heißen gleich.', 'fields')
    for (const f of i.fields) if (f.type === 'choice' && f.options.length < 2) throw new AppError(`„${f.label}“ braucht mindestens zwei Werte zur Auswahl.`, 'fields')
    const row = { ...i, folder: i.folder || null, fields: JSON.stringify(i.fields) }
    const saved = id ? (c.db.update('documentTypes', id, row), id) : c.db.insert('documentTypes', { ...row, createdAt: new Date().toISOString(), createdBy: c.user.id })
    c.audit('save', 'documentType', saved, i)
    return saved
  }),
  /** Documents keep their type and their values; new ones no longer get it. */
  removeDocumentType: firm('kanzlei:write', { id: zId }, (c, i) => {
    c.audit('delete', 'documentType', i.id)
    return c.db.value('SELECT 1 FROM documents WHERE typeId = ? LIMIT 1', [i.id]) ? c.db.update('documentTypes', i.id, { archived: 1 }) > 0 : c.db.remove('documentTypes', i.id) > 0
  }),
  /** Type and fields of one document. */
  indexDocument: client('belege:write', { id: zId, typeId: zId.nullable(), values: z.record(z.string(), z.string().max(400)) }, (c, i) => {
    requireStaff(c)
    const doc = readDoc(c, i.id)
    requireUnlocked(c.db, doc, c.user.id)
    const type = typeOfDoc(c.db, i.typeId)
    if (i.typeId !== doc.typeId) {
      requireOpenVersion(doc)
      if (i.typeId && !types(c).some((t) => t.id === i.typeId)) throw new AppError('Diese Art gibt es nicht mehr.', 'typeId')
      setType(c.db, doc, i.typeId)
    }
    setValues(c.db, doc, type, i.values)
    c.audit('index', 'document', doc.id, { type: type?.name ?? null, values: i.values })
    if (i.typeId !== doc.typeId) autoRun(c.db, doc.id)
    return true
  }),

  /** Orders of the practice module this paper can belong to. */
  engagementsFor: client('belege:read', {}, (c) => (c.user.kind === 'staff' ? c.db.all<{ id: number; title: string; year: number }>('SELECT id, title, year FROM engagements WHERE clientId = ? ORDER BY year DESC, title', [c.clientId]) : [])),
  linkEngagement: client('belege:write', { ids: z.array(zId).min(1).max(500), engagementId: zId.nullable() }, (c, i) => {
    requireStaff(c)
    if (i.engagementId && !c.db.value('SELECT 1 FROM engagements WHERE id = ? AND clientId = ?', [i.engagementId, c.clientId])) throw new AppError('Diesen Auftrag gibt es nicht.', 'engagementId')
    for (const id of i.ids) {
      readDoc(c, id)
      c.db.update('documents', id, { engagementId: i.engagementId })
      c.audit('engagement', 'document', id, { engagementId: i.engagementId })
    }
    return i.ids.length
  }),
}
