import { z } from 'zod'
import type { Value } from '../../db.ts'
import { type ClientCtx, type Ctx, self, zId } from '../../module.ts'
import { berlinDay, jsonAt } from '../../rows.ts'
import type { DocumentKind } from '../files/service.ts'
import { sightAllSql, sightSql } from './access.ts'
import { short, zKind } from './shapes.ts'
import { type Doc, inboxStates, voucherKinds } from './store.ts'

export { sightSql }

export const tabs = ['inbox', 'approval', 'booked', 'vouchers', 'all', 'bin'] as const
export interface DocQuery {
  tab?: (typeof tabs)[number]
  search?: string
  kinds?: DocumentKind[]
  /** '' for documents without a folder. */
  folder?: string
  tag?: string
  year?: number
  partnerId?: number
  typeId?: number
  engagementId?: number
  /** A field of the own type between two values; dates and amounts sort as they should. */
  field?: string
  from?: string
  to?: string
  limit?: number
  offset?: number
}
export type DocItem = Pick<Doc, 'id' | 'name' | 'title' | 'mime' | 'kind' | 'folder' | 'status' | 'number' | 'date' | 'dueDate' | 'partnerId' | 'partnerName' | 'amount' | 'currency' | 'fxAmount' | 'source' | 'size' | 'createdAt' | 'readState' | 'internal' | 'version' | 'duplicateOf' | 'keepUntil' | 'bookedAt' | 'deletedAt' | 'deleteReason' | 'typeId' | 'lockedBy' | 'finalAt' | 'limited' | 'hold'> & {
  tags: string | null
  by: string | null
  /** When the client was done with the data. */
  clientDone: string | null
  /** The firm has worked on the data. */
  touched: number | null
  /** Fields of the own type as JSON. */
  fields: string | null
  typeName: string | null
  /** Name of the open round trip. */
  run: string | null
  /** Open questions, by who has to answer. */
  asked: number
  toFirm: number
}
const columns = ['id', 'name', 'title', 'mime', 'kind', 'folder', 'status', 'number', 'date', 'dueDate', 'partnerId', 'partnerName', 'amount', 'currency', 'fxAmount', 'source', 'size', 'createdAt', 'readState', 'internal', 'version', 'duplicateOf', 'keepUntil', 'bookedAt', 'deletedAt', 'deleteReason', 'typeId', 'lockedBy', 'finalAt', 'limited', 'hold'].map((name) => `d.${name}`).join(', ')

const quoted = (list: string[]) => list.map((k) => `'${k}'`).join(',')
export const inboxSql = `d.status IN (${quoted(inboxStates)})`
const tabSql: Record<(typeof tabs)[number], string> = {
  inbox: inboxSql, approval: "d.status = 'approval'", booked: "d.status = 'booked'", vouchers: `(d.kind IN (${quoted(voucherKinds)}) OR ${inboxSql}) AND NOT (d.source = 'invoicing' AND d.mime = 'application/xml')`, all: '1', bin: '1',
}

function searchSql(text: string, params: Record<string, Value>): string {
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '1'
  const long = words.filter((w) => w.length > 2)
  const short = words.filter((w) => w.length <= 2)
  const parts: string[] = []
  if (long.length > 0) {
    params.match = long.map((w) => `"${w.replaceAll('"', '""')}"`).join(' ')
    parts.push('d.id IN (SELECT rowid FROM documentText WHERE documentText MATCH $match)')
  }
  for (const [i, word] of short.entries()) {
    params[`word${i}`] = `%${word}%`
    parts.push(`(d.name LIKE $word${i} OR d.title LIKE $word${i} OR d.number LIKE $word${i} OR d.partnerName LIKE $word${i})`)
  }
  // Fields of own types: the whole phrase inside one value.
  params.phrase = `%${text.trim().replace(/[\\%_]/g, '\\$&')}%`
  const inFields = "d.id IN (SELECT documentId FROM documentValues WHERE value LIKE $phrase ESCAPE '\\')"
  const amount = /^-?[\d.]+(,\d{1,2})?$/.test(text.trim()) ? Number(text.trim().replace(/\./g, '').replace(',', '.')) : Number.NaN
  if (!Number.isFinite(amount)) return `(${parts.join(' AND ')} OR ${inFields})`
  params.cents = Math.round(Math.abs(amount) * 100)
  return `(${parts.join(' AND ')} OR ${inFields} OR abs(d.amount) = $cents OR abs(d.fxAmount) = $cents)`
}

/** Numbers by their size, everything else (dates are ISO) as text. */
const between = "CASE WHEN v.value GLOB '[0-9-]*' AND v.value NOT GLOB '*-*-*' AND COALESCE($from, $to) NOT GLOB '*-*-*' THEN ($from IS NULL OR CAST(v.value AS REAL) >= CAST($from AS REAL)) AND ($to IS NULL OR CAST(v.value AS REAL) <= CAST($to AS REAL)) ELSE ($from IS NULL OR v.value >= $from) AND ($to IS NULL OR v.value <= $to) END"

export function searchDocuments(c: ClientCtx, q: DocQuery): { rows: DocItem[]; count: number; total: number } {
  const params: Record<string, Value> = { clientId: c.clientId, folder: q.folder, tag: q.tag, year: q.year === undefined ? null : String(q.year), partnerId: q.partnerId, typeId: q.typeId, engagementId: q.engagementId, field: q.field, from: q.from || null, to: q.to || null }
  const where = `${sightSql(c)} AND d.deletedAt IS ${q.tab === 'bin' ? 'NOT NULL' : 'NULL'} AND ${tabSql[q.tab ?? 'all']} AND ${searchSql(q.search ?? '', params)}
    ${q.kinds?.length ? `AND d.kind IN (${quoted(q.kinds)})` : ''} AND ($folder IS NULL OR COALESCE(d.folder, '') = $folder) AND ($tag IS NULL OR EXISTS (SELECT 1 FROM documentTags t WHERE t.documentId = d.id AND t.tag = $tag))
    AND ($year IS NULL OR substr(COALESCE(d.date, ${berlinDay('d.createdAt')}), 1, 4) = $year) AND ($partnerId IS NULL OR d.partnerId = $partnerId) AND ($typeId IS NULL OR d.typeId = $typeId) AND ($engagementId IS NULL OR d.engagementId = $engagementId)
    AND ($field IS NULL OR EXISTS (SELECT 1 FROM documentValues v WHERE v.documentId = d.id AND v.field = $field AND ${between}))`
  const sums = c.db.one<{ count: number; total: number }>(`SELECT COUNT(*) AS count, COALESCE(SUM(CASE d.kind WHEN 'invoice_in' THEN d.amount WHEN 'receipt' THEN d.amount ELSE 0 END), 0) AS total FROM documents d WHERE ${where}`, params)!
  const order = q.tab === 'bin' ? 'd.deletedAt DESC' : q.tab === 'inbox' ? 'd.createdAt DESC, d.id DESC' : 'COALESCE(d.date, substr(d.createdAt, 1, 10)) DESC, d.id DESC'
  const rows = c.db.all<DocItem>(
    `SELECT ${columns}, u.name AS by, (SELECT group_concat(tag, '|') FROM documentTags t WHERE t.documentId = d.id) AS tags, ${jsonAt('d.data', '$.handedOver.at')} AS clientDone, ${jsonAt('d.data', '$.touched')} AS touched,
       (SELECT json_group_object(field, value) FROM documentValues v WHERE v.documentId = d.id) AS fields, (SELECT name FROM documentTypes t WHERE t.id = d.typeId) AS typeName, (SELECT name FROM documentRuns r WHERE r.documentId = d.id AND r.status = 'open') AS run,
       (SELECT COUNT(*) FROM documentMessages m JOIN users a ON a.id = m.userId WHERE m.documentId = d.id AND m.open = 1 AND a.kind = 'staff') AS asked,
       (SELECT COUNT(*) FROM documentMessages m JOIN users a ON a.id = m.userId WHERE m.documentId = d.id AND m.open = 1 AND a.kind <> 'staff') AS toFirm
     FROM documents d LEFT JOIN users u ON u.id = d.createdBy WHERE ${where} ORDER BY ${order} LIMIT $limit OFFSET $offset`,
    { ...params, limit: q.limit ?? 200, offset: q.offset ?? 0 },
  )
  return { rows, ...sums }
}

export interface Shelf {
  kinds: { kind: DocumentKind; count: number }[]
  folders: { folder: string; count: number }[]
  years: { year: string; count: number }[]
  tags: { tag: string; count: number }[]
  types: { id: number; name: string; count: number }[]
  bin: number
}
/** Counts for the left side of the archive. */
export function shelf(c: ClientCtx): Shelf {
  const sight = `${sightSql(c)} AND d.deletedAt IS NULL`
  const p = { clientId: c.clientId }
  return {
    kinds: c.db.all(`SELECT d.kind, COUNT(*) AS count FROM documents d WHERE ${sight} GROUP BY d.kind`, p),
    folders: c.db.all(`SELECT d.folder, COUNT(*) AS count FROM documents d WHERE ${sight} AND d.folder IS NOT NULL AND d.folder <> '' GROUP BY d.folder ORDER BY d.folder`, p),
    years: c.db.all(`SELECT substr(COALESCE(d.date, ${berlinDay('d.createdAt')}), 1, 4) AS year, COUNT(*) AS count FROM documents d WHERE ${sight} GROUP BY year ORDER BY year DESC`, p),
    types: c.db.all(`SELECT t.id, t.name, COUNT(*) AS count FROM documents d JOIN documentTypes t ON t.id = d.typeId WHERE ${sight} GROUP BY t.id ORDER BY t.name COLLATE NOCASE`, p),
    tags: c.db.all(`SELECT t.tag, COUNT(*) AS count FROM documentTags t JOIN documents d ON d.id = t.documentId WHERE ${sight} GROUP BY t.tag ORDER BY t.tag`, p),
    bin: c.db.value<number>(`SELECT COUNT(*) FROM documents d WHERE ${sightSql(c)} AND d.deletedAt IS NOT NULL`, p) ?? 0,
  }
}

export type FirmHit = Pick<Doc, 'id' | 'name' | 'title' | 'mime' | 'kind' | 'folder' | 'status' | 'number' | 'date' | 'partnerName' | 'amount' | 'currency' | 'fxAmount' | 'createdAt'> & { clientId: number; clientName: string; clientNumber: number; snippet: string | null }
/** Finds documents of all clients a person may see. Rights are part of the query, so counts give nothing away either. */
function searchAll(c: Ctx, q: { search: string; kinds?: DocumentKind[]; year?: number; clientId?: number; limit: number }): { rows: FirmHit[]; count: number; clients: { id: number; name: string; count: number }[] } {
  const sight = q.search.trim() ? sightAllSql(c) : null
  if (!sight) return { rows: [], count: 0, clients: [] }
  const words = q.search.trim().split(/\s+/)
  const params: Record<string, Value> = { year: q.year === undefined ? null : String(q.year), only: q.clientId }
  const where = `${sight} AND d.deletedAt IS NULL AND ${searchSql(q.search, params)} ${q.kinds?.length ? `AND d.kind IN (${quoted(q.kinds)})` : ''} AND ($year IS NULL OR substr(COALESCE(d.date, ${berlinDay('d.createdAt')}), 1, 4) = $year)`
  const { only, ...rest } = params
  const clients = c.db.all<{ id: number; name: string; count: number }>(`SELECT m.id, m.name, COUNT(*) AS count FROM documents d JOIN clients m ON m.id = d.clientId WHERE ${where} GROUP BY m.id ORDER BY m.name COLLATE NOCASE`, rest)
  const longest = words.reduce((a, b) => (b.length > a.length ? b : a))
  const rows = c.db.all<FirmHit>(
    `SELECT d.id, d.name, d.title, d.mime, d.kind, d.folder, d.status, d.number, d.date, d.partnerName, d.amount, d.currency, d.fxAmount, d.createdAt, m.id AS clientId, m.name AS clientName, m.number AS clientNumber,
       CASE WHEN instr(lower(d.text), lower($word)) > 0 THEN replace(substr(d.text, max(1, instr(lower(d.text), lower($word)) - 50), 150), char(10), ' ') END AS snippet
     FROM documents d JOIN clients m ON m.id = d.clientId WHERE ${where} AND ($only IS NULL OR d.clientId = $only) ORDER BY COALESCE(d.date, substr(d.createdAt, 1, 10)) DESC, d.id DESC LIMIT $limit`,
    { ...rest, only, word: longest, limit: q.limit },
  )
  return { rows, count: clients.filter((m) => !q.clientId || m.id === q.clientId).reduce((n, m) => n + m.count, 0), clients }
}

export const searchApi = {
  searchAll: self({ search: short(200), kinds: z.array(zKind).optional(), year: z.number().int().optional(), clientId: zId.optional(), limit: z.number().int().min(1).max(500).default(100) }, (c, i) => searchAll(c, i)),
}
