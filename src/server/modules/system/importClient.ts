import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { Db } from '../../db.ts'
import { admin, AppError, type RouteCtx } from '../../module.ts'
import { requireAdmin } from './firm.ts'
import { type Archive, openArchive } from './importArchive.ts'
import { type ImportResult, readClient, reasons } from './importRun.ts'

const megabyte = 1024 * 1024
/** One piece of a file. Exports are far larger than what a single request may carry. */
const pieceLimit = 32 * megabyte
const zUpload = z.uuid()

interface Upload {
  userId: number
  files: { name: string; size: number }[]
}
const folder = (db: Db) => join(db.dir, 'einlesen')
const partOf = (dir: string, n: number) => join(dir, `teil-${n}.zip`)

function uploadOf(db: Db, id: string, userId: number): Upload & { dir: string } {
  const dir = join(folder(db), id)
  if (!zUpload.safeParse(id).success || !existsSync(join(dir, 'liste.json'))) throw new AppError('Diese Dateien gibt es nicht mehr. Bitte noch einmal auswählen.', undefined, 404)
  const upload = JSON.parse(readFileSync(join(dir, 'liste.json'), 'utf8')) as Upload
  if (upload.userId !== userId) throw new AppError('Diese Dateien hat jemand anders hochgeladen.', undefined, 403)
  return { ...upload, dir }
}

/** Uploaded exports hold everything about a client, so they do not stay longer than a day. */
export function clearUploads(db: Db, age = 86_400_000): void {
  if (!existsSync(folder(db))) return
  for (const name of readdirSync(folder(db))) if (Date.now() - statSync(join(folder(db), name)).mtimeMs >= age) rmSync(join(folder(db), name), { recursive: true, force: true })
}

const busy = new WeakSet<Db>()
/** Opens the uploaded parts without loading them, and lets only one import run at a time. */
async function withArchive<T>(db: Db, upload: Upload & { dir: string }, run: (archive: Archive) => Promise<T>): Promise<T> {
  for (const [n, f] of upload.files.entries()) if (!existsSync(partOf(upload.dir, n)) || statSync(partOf(upload.dir, n)).size !== f.size) throw new AppError(`„${f.name}“ ist nicht vollständig angekommen. Bitte noch einmal hochladen.`, 'file')
  if (busy.has(db)) throw new AppError('Es wird gerade schon ein Mandant eingelesen. Bitte einen Moment warten.', undefined, 409)
  busy.add(db)
  try {
    return await run(openArchive(upload.files.map((_, n) => Bun.mmap(partOf(upload.dir, n), { shared: false }))))
  } finally {
    busy.delete(db)
  }
}

const freeNumber = (db: Db, wanted: number) => (db.value('SELECT 1 FROM clients WHERE number = ?', [wanted]) ? (db.value<number>('SELECT MAX(number) FROM clients') ?? 10_000) + 1 : wanted)

export const importApi = {
  /** Step 1: what will be uploaded. */
  importStart: admin({ files: z.array(z.object({ name: z.string().max(300), size: z.number().int().min(1).max(4096 * megabyte) })).min(1, 'Bitte eine Datei auswählen.').max(100) }, (c, i) => {
    clearUploads(c.db)
    const id = randomUUID()
    const dir = join(folder(c.db), id)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFileSync(join(dir, 'liste.json'), JSON.stringify({ userId: c.user.id, files: i.files } satisfies Upload), { mode: 0o600 })
    return { id, piece: pieceLimit }
  }),
  /** Step 3: rehearses the import and says what it brings. Changes nothing. */
  importPreview: admin({ id: zUpload, number: z.number().int().positive().max(999_999_999).nullable().default(null) }, async (c, i) => {
    await null
    return withArchive(c.db, uploadOf(c.db, i.id, c.user.id), async (archive) => {
      const { manifest: m } = archive
      const number = i.number ?? freeNumber(c.db, m.client.number)
      const result: ImportResult = await readClient(c.db, archive, { number, userId: c.user.id, rehearse: true })
      return {
        ...result, check: archive.check, by: m.by, firm: m.firm, program: m.program, createdAt: m.createdAt, before: m.client.number, missingParts: archive.missingParts, parts: m.parts,
        size: m.files.reduce((n, f) => n + f.size, 0), left: reasons(m),
      }
    })
  }),
  /** Step 4: all or nothing. */
  importClient: admin({ id: zUpload, number: z.number().int().positive().max(999_999_999) }, async (c, i) => {
    await null
    const upload = uploadOf(c.db, i.id, c.user.id)
    const result = await withArchive(c.db, upload, async (archive) => {
      if (archive.missingParts.length) throw new AppError(`Es ${archive.missingParts.length === 1 ? 'fehlt Teil' : 'fehlen die Teile'} ${archive.missingParts.join(', ')} von ${archive.manifest.parts}. Bitte alle Teile des Auszugs hochladen.`, 'file')
      return { ...(await readClient(c.db, archive, { number: i.number, userId: c.user.id, rehearse: false })), by: archive.manifest.by }
    })
    rmSync(upload.dir, { recursive: true, force: true })
    return { id: result.id, name: result.name, number: result.number, by: result.by }
  }),
  importCancel: admin({ id: zUpload }, (c, i) => {
    rmSync(uploadOf(c.db, i.id, c.user.id).dir, { recursive: true, force: true })
    return true
  }),
}

/** Step 2: POST /system/import/:id/:file?at=0 with the bytes from there on. A piece that was already written is refused, so a repeated one cannot damage the file. */
export async function importPiece(c: RouteCtx): Promise<Response> {
  requireAdmin(c)
  const upload = uploadOf(c.db, c.params.id!, c.user.id)
  const n = Number(c.params.file)
  const file = upload.files[n]
  if (!Number.isInteger(n) || !file) throw new AppError('Diese Datei wurde nicht angekündigt.', undefined, 404)
  if (Number(c.req.headers.get('content-length') ?? 0) > pieceLimit) throw new AppError('Dieses Stück ist zu groß.', undefined, 413)
  const bytes = new Uint8Array(await c.req.arrayBuffer())
  const path = partOf(upload.dir, n)
  const at = existsSync(path) ? statSync(path).size : 0
  if (bytes.length > pieceLimit || at + bytes.length > file.size) throw new AppError('Es kam mehr an als angekündigt.', undefined, 413)
  if (Number(c.url.searchParams.get('at')) !== at) throw new AppError(`Die Übertragung ist durcheinander geraten. Bitte noch einmal hochladen.`, undefined, 409)
  appendFileSync(path, bytes, { mode: 0o600 })
  return Response.json({ at: at + bytes.length })
}
