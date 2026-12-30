import { createHash } from 'node:crypto'
import { z } from 'zod'
import pkg from '../../../../package.json'
import type { Db } from '../../db.ts'
import { type Area, areas, type Client } from '../../module.ts'
import { unseal } from '../../secrets.ts'
import { originsOf, zOrigins } from './importOrigin.ts'
import { encrypted, shared, taken } from './importRules.ts'
import type { Cell } from './importRows.ts'
import { moveTables } from './moveTables.ts'
import { cutValue } from './moves.ts'
import { migrationLevels, type ScopedTable } from './scope.ts'
import { type FirmProfile, getSetting } from './settings.ts'

/** The part of an export that another installation reads: exact rows, which a CSV cannot hold, and a list of everything with checksums. */
export const transferFolder = 'einlesen/'
export const manifestName = `${transferFolder}inhalt.json`
export const tableName = (table: string) => `${transferFolder}${table}.jsonl`
/** Files that are no document of their own: old versions, logos, handed-over packages. */
export const extraName = (sha: string) => `${transferFolder}dateien/${sha}`

const sha = z.string().regex(/^[0-9a-f]{64}$/)
const word = z.string().regex(/^[A-Za-z]\w{0,60}$/)
const count = z.number().int().min(0)
export const zManifest = z.object({
  format: z.literal('openkanzlei-client'),
  version: z.literal(1),
  /** OpenKanzlei that wrote it. */
  program: z.string().max(40),
  createdAt: z.string().max(40),
  firm: z.string().max(300),
  /** The client: only what is its own, see moveTables.ts. */
  by: z.enum(['firm', 'client']).default('firm'),
  /** Areas the person of the client had no right to read. */
  without: z.array(z.enum(Object.keys(areas) as [Area])).max(20).default([]),
  client: z.object({ id: z.number().int().positive(), number: z.number().int().positive(), name: z.string().max(500) }),
  /** Migration steps per module. */
  levels: z.record(word, count),
  tables: z.record(word, z.object({ rows: count, sha })),
  /** Rows that do not come along, by table. */
  left: z.record(word, count),
  /** Documents limited to people other than the one who made the export. */
  limited: count,
  parts: z.number().int().min(1).max(1000),
  files: z.array(z.object({ name: z.string().max(400), sha, size: count, part: z.number().int().min(1) })).max(5_000_000),
  /** Who is behind the numbers in createdBy and the like. */
  people: z.record(z.string().regex(/^\d+$/), z.string().max(300)),
  origins: zOrigins,
})
export type Manifest = z.output<typeof zManifest>
export type TransferFile = Manifest['files'][number]

/** Compares by phone: the first 16 digits of the checksum over the list of contents, which holds the checksums of everything else. */
export const checkNumber = (manifest: Uint8Array): string => createHash('sha256').update(manifest).digest('hex').slice(0, 16).toUpperCase().replace(/(.{4})(?=.)/g, '$1-')

const encoder = new TextEncoder()
const sealed = /^v1\.[A-Za-z0-9+/=]{38,}$/
const sealedInside = /"v1\.[A-Za-z0-9+/=]{38,}"/g
const withoutLogins = (v: Cell): Cell => (typeof v !== 'string' ? v : sealed.test(v) ? null : v.includes('"v1.') ? v.replace(sealedInside, 'null') : v)

/** Empty when the key is lost: one file nobody can open must not block the whole export. */
function opened(db: Db, value: string): string {
  try {
    return unseal(db, value)
  } catch {
    return ''
  }
}

interface TransferPlan {
  tables: ScopedTable[]
  files: TransferFile[]
  parts: number
  limited: number
  people: { id: number; name: string }[]
  params: Record<string, string | number>
  /** Set for the client itself: the areas it may read. */
  areas?: Area[]
  without: Area[]
}

/** Reads all tables in one go, so that they fit together. The list of contents comes last. */
export function* transferFiles(db: Db, client: Client, plan: TransferPlan, secret: RegExp): Generator<{ name: string; bytes: Uint8Array }> {
  const tables: Manifest['tables'] = {}
  const lines = (table: string, columns: string[], where: string, values: ScopedTable['values'] = {}): Uint8Array => {
    const rows = db.raw.query(`SELECT ${columns.map((c) => values[c] ?? `"${c}"`).join(', ')} FROM "${table}" WHERE ${where}`).values(plan.params as never) as Cell[][]
    const places = columns.map((c) => `${table}.${c}`)
    const open = (v: Cell, i: number) => (encrypted.has(places[i]!) && typeof v === 'string' ? opened(db, v) : withoutLogins(plan.areas ? cutValue(places[i]!, v, plan.areas) : v))
    const bytes = encoder.encode([columns, ...rows.map((r) => r.map(open))].map((r) => JSON.stringify(r)).join('\n'))
    tables[table] = { rows: rows.length, sha: createHash('sha256').update(bytes).digest('hex') }
    return bytes
  }
  const left: Manifest['left'] = {}
  for (const t of plan.tables) {
    if (taken.has(t.table) || t.table === 'auditLog') yield { name: tableName(t.table), bytes: lines(t.table, t.columns.filter((c) => !secret.test(c)), t.where, t.values) }
    else {
      const rows = db.value<number>(`SELECT COUNT(*) FROM "${t.table}" WHERE ${t.where}`, plan.params)!
      if (rows) left[t.table] = rows
    }
  }
  const columnsOf = (table: string) => {
    const all = db.all<{ name: string }>('SELECT name FROM pragma_table_info(?)', [table]).map((c) => c.name)
    const own = moveTables[table]
    return plan.areas ? all.filter((c) => own?.columns.includes(c) && plan.areas!.includes(own.area)) : all
  }
  for (const [table, { where, child }] of Object.entries(shared)) {
    const columns = columnsOf(table)
    if (!columns.length) continue
    yield { name: tableName(table), bytes: lines(table, columns, where) }
    if (child) yield { name: tableName(child.table), bytes: lines(child.table, columnsOf(child.table), `"${child.column}" IN (SELECT id FROM "${table}" WHERE ${where})`) }
  }
  const manifest: Manifest = {
    format: 'openkanzlei-client', version: 1, program: pkg.version, createdAt: new Date().toISOString(), firm: getSetting<FirmProfile>(db, 'firm', { name: '' }).name, by: plan.areas ? 'client' : 'firm', without: plan.without,
    client: { id: client.id, number: client.number, name: client.name }, levels: migrationLevels(db), tables, left, limited: plan.limited, parts: plan.parts, files: plan.files,
    people: Object.fromEntries(plan.people.map((p) => [p.id, p.name])), origins: originsOf(db, client.id),
  }
  yield { name: manifestName, bytes: encoder.encode(JSON.stringify(manifest)) }
}
