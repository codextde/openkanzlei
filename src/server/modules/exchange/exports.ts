import { zipStream } from '../../../core/exchange/zip.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, fileResponse, type RouteCtx } from '../../module.ts'
import { readBytes } from '../files/service.ts'
import { packagePart } from './exportDocuments.ts'
import { auditEntries } from './taxAudit.ts'
import type { Note } from './exportDatev.ts'
import { isPayrollFile } from './wageTax.ts'

export type ExportKind = 'datev' | 'documents' | 'z3'
export interface ExportFile {
  name: string
  title?: string
  about?: string
  rows: number
  total?: number
  bytes?: number
  category?: number
}
interface Row {
  id: number
  kind: ExportKind
  name: string
  options: string
  files: string
  notes: string
  count: number
  total: number
  sha: string | null
  cancelledAt: string | null
  createdAt: string
  by: string | null
  year: string | null
}

export const listExports = (db: Db, clientId: number, kinds: ExportKind[]) =>
  db
    .all<Row>(
      `SELECT x.id, x.kind, x.name, x.options, x.files, x.notes, x.count, x.total, x.cancelledAt, x.createdAt, u.name AS "by", y.name AS year FROM exchangeExports x LEFT JOIN users u ON u.id = x.createdBy LEFT JOIN fiscalYears y ON y.id = x.fiscalYearId
       WHERE x.clientId = ? AND x.kind IN (SELECT value FROM json_each(?)) ORDER BY x.id DESC LIMIT 200`, [clientId, JSON.stringify(kinds)])
    .map(({ options, files, notes, sha: _, ...x }) => ({
      ...x, ...json<{ from: string; to: string; onlyNew?: boolean }>(options, { from: '', to: '' }),
      files: json<(ExportFile & { ids?: number[] })[]>(files, []).map(({ ids: _ids, ...f }) => f), notes: json<Note[]>(notes, []),
    }))

/** The other side never got it: its rows count as not handed over again. */
export function cancelExport(db: Db, clientId: number, id: number): void {
  const changed = db.run("UPDATE exchangeExports SET cancelledAt = ? WHERE id = ? AND clientId = ? AND kind IN ('datev','documents') AND cancelledAt IS NULL", [new Date().toISOString(), id, clientId]).changes
  if (!changed) throw new AppError('Diese Übergabe gibt es nicht mehr.', undefined, 404)
}

const stream = (body: ReadableStream<Uint8Array>, name: string): Response =>
  new Response(body, { headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } })

export function downloadExport(c: RouteCtx): Response {
  const client = c.requireClient(Number(c.params.clientId), 'rewe:read')
  return exportFile(c.db, client, Number(c.params.id), Number(c.url.searchParams.get('part') ?? 0), c.can('lohn:read', client.id))
}

export function exportFile(db: Db, client: Client, id: number, part: number, payroll: boolean): Response {
  const row = db.one<{ kind: ExportKind; name: string; sha: string | null; files: string }>('SELECT kind, name, sha, files FROM exchangeExports WHERE id = ? AND clientId = ?', [id, client.id])
  if (!row) throw new AppError('Diese Übergabe gibt es nicht.', undefined, 404)
  if (row.kind === 'documents') {
    const { name, entries } = packagePart(db, client, id, part)
    return stream(zipStream(entries), name)
  }
  const files = json<{ name: string; ids?: number[] }[]>(row.files, [])
  if (files.some((f) => isPayrollFile(f.name)) && !payroll) throw new AppError('In diesem Paket sind Lohndaten. Dafür fehlt das Recht.', undefined, 403)
  const ids = files.flatMap((f) => f.ids ?? [])
  return ids.length ? stream(zipStream(auditEntries(db, client.id, row.sha!, ids)), row.name) : fileResponse(readBytes(db, row.sha!), row.name, 'application/zip')
}
