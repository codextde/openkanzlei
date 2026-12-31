import { type CaseInputs, type CaseKind, caseKinds } from '../../../core/advisory/cases.ts'
import type { Db } from '../../db.ts'
import { AppError, client, type Client, zId } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { z } from 'zod'
import { bookYears, ratingOf, suggest, unusual } from './books.ts'
import { schemas, zKind } from './schema.ts'
import { today } from '../../../core/dates.ts'

interface CaseRow {
  id: number
  clientId: number
  kind: CaseKind
  title: string
  notes: string | null
  input: string
  version: number
  updatedAt: string
  updatedBy: number | null
}
export type AnyCase = { [K in CaseKind]: Omit<CaseRow, 'kind' | 'input'> & { kind: K; input: CaseInputs[K]; person: string | null } }[CaseKind]

export function getCase(db: Db, clientId: number, id: number): AnyCase {
  const row = db.one<CaseRow & { person: string | null }>('SELECT c.*, u.name AS person FROM advisoryCases c LEFT JOIN users u ON u.id = c.updatedBy WHERE c.id = ? AND c.clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Berechnung gibt es nicht.', undefined, 404)
  return readRow('Berechnung', row, (r) => ({ ...r, input: JSON.parse(r.input) }) as AnyCase)
}

function checked(kind: CaseKind, input: unknown): unknown {
  const result = schemas[kind].safeParse(input)
  if (result.success) return result.data
  const issue = result.error.issues[0]!
  throw new AppError(`Eine Eingabe passt nicht: ${issue.message} (${issue.path.join('.')}).`, String(issue.path.at(-1) ?? ''))
}

export function addCase(db: Db, c: { clientId: number; kind: CaseKind; title: string; input: unknown; notes?: string | null; userId: number | null }): number {
  const now = new Date().toISOString()
  return db.insert('advisoryCases', { clientId: c.clientId, kind: c.kind, title: c.title, notes: c.notes, input: JSON.stringify(checked(c.kind, c.input)), createdAt: now, createdBy: c.userId, updatedAt: now, updatedBy: c.userId })
}

/** "Rechtsformvergleich", "Rechtsformvergleich 2" */
function freeTitle(db: Db, client: Client, kind: CaseKind, wanted: string): string {
  const used = new Set(db.all<{ title: string }>('SELECT title FROM advisoryCases WHERE clientId = ? AND kind = ?', [client.id, kind]).map((r) => r.title))
  for (let n = 1; ; n++) {
    const title = n === 1 ? wanted : `${wanted} ${n}`
    if (!used.has(title)) return title
  }
}
const zTitle = z.string().trim().min(1, 'fehlt').max(120)

export const caseApi = {
  cases: client('beratung:read', { kind: zKind }, (c, i) => c.db.all<{ id: number; title: string; updatedAt: string; person: string | null }>(
    'SELECT c.id, c.title, c.updatedAt, u.name AS person FROM advisoryCases c LEFT JOIN users u ON u.id = c.updatedBy WHERE c.clientId = ? AND c.kind = ? ORDER BY c.updatedAt DESC, c.id DESC', [c.clientId, i.kind])),
  case: client('beratung:read', { id: zId }, (c, i) => getCase(c.db, c.clientId, i.id)),
  addCase: client('beratung:write', { kind: zKind, title: zTitle.optional(), /** Copy of this case. */ from: zId.optional() }, (c, i) => {
    const source = i.from ? getCase(c.db, c.clientId, i.from) : null
    if (source && source.kind !== i.kind) throw new AppError('Diese Berechnung ist von einer anderen Art.')
    const title = freeTitle(c.db, c.client, i.kind, i.title ?? source?.title ?? caseKinds[i.kind])
    const id = addCase(c.db, { clientId: c.clientId, kind: i.kind, title, notes: source?.notes, input: source?.input ?? suggest(c.db, c.client, i.kind), userId: c.user.id })
    c.audit('create', 'advisoryCase', id, { kind: i.kind, title })
    return { id }
  }),
  saveCase: client('beratung:write', { id: zId, version: z.number().int(), title: zTitle.optional(), notes: z.string().max(4000).nullable().optional(), input: z.unknown().optional() }, (c, i) => {
    const row = getCase(c.db, c.clientId, i.id)
    if (row.version !== i.version) throw new AppError(`${row.person ?? 'Jemand'} hat diese Berechnung inzwischen geändert. Bitte die Seite neu laden.`, undefined, 409)
    c.db.update('advisoryCases', i.id, { title: i.title, notes: i.notes, input: i.input === undefined ? undefined : JSON.stringify(checked(row.kind, i.input)), version: row.version + 1, updatedAt: new Date().toISOString(), updatedBy: c.user.id })
    return { version: row.version + 1 }
  }),
  removeCase: client('beratung:write', { id: zId }, (c, i) => {
    const row = getCase(c.db, c.clientId, i.id)
    c.db.remove('advisoryCases', i.id)
    c.audit('remove', 'advisoryCase', i.id, { kind: row.kind, title: row.title, input: row.input })
    return true
  }),

  bookFigures: client('beratung:read', {}, (c) => ({ years: bookYears(c.db, c.clientId, today()), unusual: unusual(c.db, c.clientId, today()), valuation: suggest(c.db, c.client, 'valuation') })),
  rating: client('beratung:read', {}, (c) => ratingOf(c.db, c.client)),
}
