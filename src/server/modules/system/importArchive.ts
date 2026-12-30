import { createHash } from 'node:crypto'
import { openZip, type ZipFile, zipBudget, ZipError } from '../../../core/zip.ts'
import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'
import { taken } from './importRules.ts'
import { type Column, columnsOf, type Row } from './importRows.ts'
import { migrationLevels, owners } from './scope.ts'
import { checkNumber, type Manifest, manifestName, tableName, transferFolder, type TransferFile, zManifest } from './transfer.ts'

const mb = 1024 * 1024
const wrong = (text: string) => new AppError(text, 'file')
const tampered = (name: string) => wrong(`Der Auszug wurde nach dem Erstellen verändert oder ist beschädigt: „${name}“ passt nicht zur Prüfsumme. Es wird nichts eingelesen.`)
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export interface Archive {
  manifest: Manifest
  check: string
  /** Parts of the export that were not uploaded. */
  missingParts: number[]
  /** Rows of a table, checked against the checksum and the columns of this installation. */
  rows(table: string, columns: Column[]): Row[]
  /** Bytes of a file, checked. */
  file(f: TransferFile): Uint8Array
}

/** Opens the uploaded parts of one export. Nothing in them is trusted: only names from the checked list of contents are unpacked. */
export function openArchive(parts: Uint8Array[]): Archive {
  const files = new Map<string, ZipFile>()
  const budget = zipBudget(20_000, 1_000_000)
  try {
    for (const bytes of parts) {
      for (const f of openZip(bytes, { budget, perFile: (name) => (name === manifestName ? 200 * mb : name.startsWith(transferFolder) ? 2000 * mb : 400 * mb) })) {
        if (!f.name.startsWith(transferFolder) && !f.name.startsWith('belege/')) continue
        if (files.has(f.name)) throw wrong(`Die Datei „${f.name.slice(-80)}“ ist doppelt enthalten. Bitte jeden Teil nur einmal auswählen, und nur Teile desselben Auszugs.`)
        files.set(f.name, f)
      }
    }
    const inside = files.get(manifestName)
    if (!inside) throw wrong('Darin fehlt der Teil zum Einlesen. Gebraucht wird der Datenauszug mit Teil 1: der vollständige der anderen Kanzlei oder der eigene, den der Mandant dort im Portal herunterlädt. Auszüge aus älteren Versionen reichen nicht.')
    const list = inside.bytes()
    const manifest = readManifest(list)
    const readable = (name: string): Uint8Array => {
      const f = files.get(name)
      if (!f) throw wrong(`Im Auszug fehlt „${name.slice(-80)}“.`)
      return unpacked(() => f.bytes())
    }
    const have = new Set(manifest.files.filter((f) => files.has(f.name)).map((f) => f.part)).add(1)
    return {
      manifest,
      check: checkNumber(list),
      missingParts: Array.from({ length: manifest.parts }, (_, i) => i + 1).filter((n) => !have.has(n) && manifest.files.some((f) => f.part === n)),
      rows: (table, columns) => {
        const entry = manifest.tables[table]
        if (!entry) return []
        const bytes = readable(tableName(table))
        if (digest(bytes) !== entry.sha) throw tampered(tableName(table))
        return parseRows(table, bytes, columns, entry.rows)
      },
      file: (f) => {
        const bytes = readable(f.name)
        if (digest(bytes) !== f.sha) throw tampered(f.name)
        return bytes
      },
    }
  } catch (error) {
    throw error instanceof ZipError ? wrong(error.message) : error
  }
}
function unpacked<T>(run: () => T): T {
  try {
    return run()
  } catch (error) {
    throw error instanceof ZipError ? wrong(error.message) : error
  }
}

function readManifest(bytes: Uint8Array): Manifest {
  let content: unknown
  try {
    content = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw wrong('Die Inhaltsliste des Auszugs ist beschädigt.')
  }
  if ((content as { version?: unknown } | null)?.version !== 1) throw wrong('Dieser Auszug hat eine Form, die diese Version von OpenKanzlei nicht kennt. Bitte zuerst diese Installation aktualisieren.')
  const result = zManifest.safeParse(content)
  if (!result.success) throw wrong(`Die Inhaltsliste des Auszugs stimmt nicht (${result.error.issues[0]?.path.join('.')}).`)
  return result.data
}

/** Exact values only: what a column cannot hold is refused before it reaches the database. */
function parseRows(table: string, bytes: Uint8Array, columns: Column[], count: number): Row[] {
  const bad = (why: string) => wrong(`Die Tabelle „${table}“ im Auszug stimmt nicht: ${why}. Es wird nichts eingelesen.`)
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const known = new Map(columns.map((c) => [c.name, c]))
  let head: Column[] | null = null
  const rows: Row[] = []
  for (let start = 0; start < bytes.length; ) {
    const end = bytes.indexOf(10, start)
    const line = bytes.subarray(start, end < 0 ? bytes.length : end)
    start = end < 0 ? bytes.length : end + 1
    let cells: unknown
    try {
      cells = JSON.parse(decoder.decode(line))
    } catch {
      throw bad('eine Zeile ist unlesbar')
    }
    if (!Array.isArray(cells)) throw bad('eine Zeile ist unlesbar')
    if (!head) {
      head = cells.map((name) => known.get(String(name)) ?? null).filter((c) => c !== null)
      if (head.length !== cells.length || new Set(head).size !== head.length) throw bad('sie hat unbekannte Spalten')
      continue
    }
    if (cells.length !== head.length) throw bad('eine Zeile hat zu viele oder zu wenige Werte')
    const row: Row = {}
    for (const [i, c] of head.entries()) {
      const v: unknown = cells[i]
      if (v !== null && (c.type === 'TEXT' ? typeof v !== 'string' : c.type === 'INTEGER' ? !Number.isSafeInteger(v) : !Number.isFinite(v))) throw bad(`„${c.name}“ enthält etwas anderes als erwartet`)
      row[c.name] = v as Row[string]
    }
    rows.push(row)
  }
  if (rows.length !== count) throw bad(`${count} Zeilen erwartet, ${rows.length} gefunden`)
  return rows
}

/** Both installations must have the same tables. Says which side is behind, and by how much. */
export async function checkLevels(db: Db, manifest: Manifest, program: string): Promise<void> {
  const here = migrationLevels(db)
  const module = await owners()
  const relevant = [...new Set([...taken].flatMap((t) => module.get(t) ?? []))]
  const apart = relevant.filter((m) => (manifest.levels[m] ?? 0) !== (here[m] ?? 0))
  if (apart.length === 0) return
  const steps = apart.slice(0, 4).map((m) => `${m}: Auszug ${manifest.levels[m] ?? 0}, hier ${here[m] ?? 0}`).join('; ')
  const newer = apart.some((m) => (manifest.levels[m] ?? 0) > (here[m] ?? 0))
  throw wrong(
    newer
      ? `Der Auszug kommt aus einer neueren Version von OpenKanzlei (${manifest.program}, hier läuft ${program}). Bitte zuerst diese Installation auf ${manifest.program} oder neuer bringen. Stand der Tabellen: ${steps}.`
      : `Der Auszug kommt aus einer älteren Version von OpenKanzlei (${manifest.program}). Bitte die andere Installation auf den Stand dieser hier (${program}) bringen und den Auszug neu erstellen. Stand der Tabellen: ${steps}.`,
  )
}

export const infoOf = (db: Db, tables: Iterable<string>): Map<string, Column[]> => new Map([...tables].map((t) => [t, columnsOf(db, t)] as const).filter(([, c]) => c.length > 0))
