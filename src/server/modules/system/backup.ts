import { Database } from 'bun:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import pkg from '../../../../package.json'
import { Db } from '../../db.ts'
import { AppError } from '../../module.ts'
import { unseal } from '../../secrets.ts'
import { verifyChain } from '../ledger/service.ts'
import { type ArchiveEntry, readArchive, writeArchive } from './archive.ts'
import { getSetting } from './settings.ts'

/** Setting "backup". The password is sealed; without it nobody opens an archive. */
export interface BackupSettings {
  enabled: boolean
  dir: string
  password: string
  /** Hour of the day from which the nightly backup runs. */
  hour: number
  /** How many daily and monthly archives are kept. */
  daily: number
  monthly: number
}
export interface BackupRow {
  id: number
  file: string
  at: string
  ms: number | null
  size: number | null
  documents: number | null
  mac: string | null
  error: string | null
  testedAt: string | null
  testResult: string | null
  removedAt: string | null
  userId: number | null
}
interface Manifest {
  app: 'OpenKanzlei'
  version: string
  at: string
  database: { size: number; sha256: string }
  tables: Record<string, number>
  files: number
  /** The server key came from the environment and is not inside. */
  keyFromEnvironment: boolean
}

export const backupSettings = (db: Db) => getSetting<BackupSettings | null>(db, 'backup', null)
const namePattern = /^openkanzlei-\d{4}-\d\d-\d\d-\d{6}\.tar\.gz\.enc$/

export const instructions = (file = 'openkanzlei-….tar.gz.enc') => `So kommen die Daten aus der Sicherung zurück
================================================

Sie brauchen: diese Datei, das Passwort der Sicherung und OpenKanzlei (oder nur openssl und tar).

Mit OpenKanzlei
1. OpenKanzlei auf dem neuen Rechner installieren, aber nicht starten.
2. bun src/server/modules/system/restore.ts ${file} ./data
   Das Programm fragt nach dem Passwort, packt alles aus und prüft jede Datei.
3. Mit DATA_DIR=./data starten und wie gewohnt anmelden.

Ohne OpenKanzlei
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -in ${file} | tar xz
Danach liegen da: openkanzlei.sqlite (Datenbank, mit jedem SQLite-Programm lesbar), files/ (alle Belege,
benannt nach ihrer SHA-256-Prüfsumme; die Tabelle documents nennt die richtigen Namen), secret.key
(Schlüssel für gespeicherte Passwörter) und manifest.json (Umfang und Prüfsummen).
`

function* filesBelow(dir: string): Generator<ArchiveEntry> {
  if (!existsSync(dir)) return
  for (const part of readdirSync(dir).sort()) {
    if (!/^[0-9a-f]{2}$/.test(part)) continue
    for (const name of readdirSync(join(dir, part)).sort()) if (/^[0-9a-f]{64}$/.test(name)) yield { name: `files/${part}/${name}`, from: join(dir, part, name) }
  }
}

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

function countTables(raw: Database): Record<string, number> {
  const names = raw.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]
  return Object.fromEntries(names.map(({ name }) => [name, (raw.query(`SELECT COUNT(*) AS n FROM "${name}"`).get() as { n: number }).n]))
}

/** "2026-12-28 23:59:59" in Germany. */
export const localTime = (iso: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(iso))

let running = false

/** Snapshot of the database, all documents and the server key as one encrypted file. Returns the id of the backup. */
export async function createBackup(db: Db, userId: number | null = null): Promise<number> {
  const settings = backupSettings(db)
  if (!settings) throw new AppError('Bitte zuerst Ordner und Passwort der Sicherung festlegen.')
  if (running) throw new AppError('Es läuft schon eine Sicherung.')
  running = true
  await null // Outside of the transaction of the call: SQLite refuses VACUUM inside one.
  const start = Date.now()
  const at = new Date(start).toISOString()
  const file = `openkanzlei-${localTime(at).replace(' ', '-').replaceAll(':', '')}.tar.gz.enc`
  const id = db.insert('backups', { file, at, userId })
  mkdirSync(db.dir, { recursive: true, mode: 0o700 })
  const snapshot = join(db.dir, `snapshot-${randomUUID()}.sqlite`)
  const target = join(settings.dir, file)
  try {
    mkdirSync(settings.dir, { recursive: true, mode: 0o700 })
    db.raw.query('VACUUM INTO ?').run(snapshot)
    const files = [...filesBelow(join(db.dir, 'files'))]
    const copy = new Database(snapshot)
    // Whoever works on with this copy, brought back by the program or by hand, sees where it came from: files sent since then are not in it.
    copy.query("INSERT INTO settings (key, value) VALUES ('system.restoredFrom', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(at))
    const tables = countTables(copy)
    copy.close()
    const key = join(db.dir, 'secret.key')
    const manifest: Manifest = { app: 'OpenKanzlei', version: pkg.version, at, database: { size: statSync(snapshot).size, sha256: await sha256(snapshot) }, tables, files: files.length, keyFromEnvironment: Boolean(process.env.OPENKANZLEI_KEY) }
    const { size, mac } = await writeArchive(`${target}.part`, unseal(db, settings.password), [
      { name: 'LIESMICH.txt', from: Buffer.from(instructions(file)) },
      { name: 'manifest.json', from: Buffer.from(JSON.stringify(manifest, null, 2)) },
      { name: 'openkanzlei.sqlite', from: snapshot },
      ...(existsSync(key) ? [{ name: 'secret.key', from: key }] : []),
      ...files,
    ])
    renameSync(`${target}.part`, target)
    writeFileSync(`${target}.mac`, `${mac}\n`, { mode: 0o600 })
    db.update('backups', id, { ms: Date.now() - start, size, documents: files.length, mac })
    prune(db, settings)
    return id
  } catch (error) {
    rmSync(`${target}.part`, { force: true })
    const text = error instanceof Error ? error.message : String(error)
    db.update('backups', id, { ms: Date.now() - start, error: text })
    throw new AppError(`Die Sicherung ist fehlgeschlagen: ${text}`)
  } finally {
    rmSync(snapshot, { force: true })
    running = false
  }
}

/** Keeps the newest of each of the last days and months, and always the newest one. */
export function keep(files: { id: number; at: string }[], daily: number, monthly: number): Set<number> {
  const newest = [...files].sort((a, b) => b.at.localeCompare(a.at))
  const kept = new Set<number>(newest.slice(0, 1).map((f) => f.id))
  for (const [length, count] of [[10, daily], [7, monthly]] as const) {
    const seen = new Set<string>()
    for (const f of newest) {
      const period = f.at.slice(0, length)
      if (seen.has(period)) continue
      if (seen.size >= count) break
      seen.add(period)
      kept.add(f.id)
    }
  }
  return kept
}

function prune(db: Db, settings: BackupSettings): void {
  const rows = db.all<BackupRow>('SELECT * FROM backups WHERE error IS NULL AND mac IS NOT NULL AND removedAt IS NULL')
  const kept = keep(rows, settings.daily, settings.monthly)
  for (const row of rows) {
    if (kept.has(row.id) || !namePattern.test(row.file)) continue
    rmSync(join(settings.dir, row.file), { force: true })
    rmSync(join(settings.dir, `${row.file}.mac`), { force: true })
    db.update('backups', row.id, { removedAt: new Date().toISOString() })
  }
}

export function backupFile(db: Db, id: number): { row: BackupRow; path: string } {
  const row = db.one<BackupRow>('SELECT * FROM backups WHERE id = ? AND error IS NULL AND mac IS NOT NULL', [id])
  const settings = backupSettings(db)
  if (!row || !settings || !namePattern.test(row.file)) throw new AppError('Diese Sicherung gibt es nicht.', undefined, 404)
  const path = join(settings.dir, row.file)
  if (!existsSync(path)) throw new AppError('Die Datei liegt nicht mehr im Sicherungsordner.', undefined, 404)
  return { row, path }
}

export interface RestoreReport {
  ok: boolean
  at: string
  documents: number
  tables: number
  rows: number
  problems: string[]
}

/** Unpacks an archive into an empty folder and checks everything in it: checksums, database, row counts, documents, ledger chains. */
export async function restore(archive: string, password: string, dir: string, mac?: string): Promise<RestoreReport> {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (readdirSync(dir).length) throw new AppError('Der Zielordner ist nicht leer.')
  const problems: string[] = []
  const shas = new Set<string>()
  let manifest: Manifest | null = null
  let databaseSha = ''
  await readArchive(archive, password, async (name, _size, data) => {
    const sha = name.match(/^files\/([0-9a-f]{2})\/([0-9a-f]{64})$/)?.[2]
    if (!sha && !['manifest.json', 'LIESMICH.txt', 'openkanzlei.sqlite', 'secret.key'].includes(name)) return void problems.push(`Unbekannte Datei ${name}`)
    const path = join(dir, name)
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    const out = createWriteStream(path, { mode: 0o600 })
    const hash = createHash('sha256')
    for await (const chunk of data) {
      hash.update(chunk)
      if (!out.write(chunk)) await once(out, 'drain')
    }
    out.end()
    await once(out, 'close')
    const found = hash.digest('hex')
    if (sha) (shas.add(sha), sha !== found && problems.push(`Beleg ${sha.slice(0, 12)} ist beschädigt`))
    if (name === 'openkanzlei.sqlite') databaseSha = found
    if (name === 'manifest.json') manifest = JSON.parse(readFileSync(path, 'utf8')) as Manifest
  }, mac)
  const m = manifest as Manifest | null
  if (!m || !databaseSha) throw new Error('In der Sicherung fehlen Datenbank oder Inhaltsliste.')
  if (databaseSha !== m.database.sha256) problems.push('Die Datenbank passt nicht zur Prüfsumme')
  if (shas.size !== m.files) problems.push(`${m.files} Belege erwartet, ${shas.size} gefunden`)

  const db = new Db(dir)
  try {
    const integrity = db.all<{ integrity_check: string }>('PRAGMA integrity_check').map((r) => r.integrity_check)
    if (integrity[0] !== 'ok') problems.push(...integrity.slice(0, 5))
    const counts = countTables(db.raw)
    for (const [table, count] of Object.entries(m.tables)) if (counts[table] !== count) problems.push(`Tabelle ${table}: ${count} Zeilen erwartet, ${counts[table] ?? 0} gefunden`)
    const missing = db.all<{ sha: string }>('SELECT DISTINCT sha FROM documents WHERE deletedAt IS NULL').filter((d) => !shas.has(d.sha)).length
    if (missing) problems.push(`${missing} Belege fehlen im Archiv`)
    for (const fy of db.all<{ id: number; clientId: number; name: string }>('SELECT id, clientId, name FROM fiscalYears')) {
      const { brokenAt } = verifyChain(db, fy.clientId, fy.id)
      if (brokenAt) problems.push(`Journal ${fy.name} (Mandant ${fy.clientId}) ist ab Nummer ${brokenAt} verändert`)
    }
    return { ok: problems.length === 0, at: m.at, documents: shas.size, tables: Object.keys(m.tables).length, rows: Object.values(m.tables).reduce((a, b) => a + b, 0), problems }
  } finally {
    db.close()
  }
}

/** Restores a backup into a throwaway folder and notes the result. */
export async function testBackup(db: Db, id: number): Promise<RestoreReport> {
  const { row, path } = backupFile(db, id)
  const dir = join(db.dir, `restore-${randomUUID()}`)
  let report: RestoreReport
  try {
    report = await restore(path, unseal(db, backupSettings(db)!.password), dir, row.mac ?? undefined)
  } catch (error) {
    report = { ok: false, at: row.at, documents: 0, tables: 0, rows: 0, problems: [error instanceof Error ? error.message : String(error)] }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  db.update('backups', id, { testedAt: new Date().toISOString(), testResult: JSON.stringify(report) })
  return report
}

/** Once a day after the chosen hour; every seventh day the new archive is restored for a test. */
export async function nightlyBackup(db: Db): Promise<void> {
  const settings = backupSettings(db)
  const now = localTime(new Date().toISOString())
  if (!settings?.enabled || Number(now.slice(11, 13)) < settings.hour) return
  const last = db.value<string>("SELECT at FROM backups WHERE error IS NULL AND mac IS NOT NULL ORDER BY id DESC LIMIT 1")
  if (last && localTime(last).slice(0, 10) >= now.slice(0, 10)) return
  const id = await createBackup(db)
  const tested = db.value<string>('SELECT MAX(testedAt) FROM backups')
  if (tested && Date.now() - Date.parse(tested) < 7 * 86_400_000) return
  const report = await testBackup(db, id)
  if (!report.ok) throw new Error(`Die Sicherung lässt sich nicht zurückspielen: ${report.problems.join(', ')}`)
}

/** Refuses folders we cannot write to; says whether the folder lies on the same disk as the data. */
export function checkFolder(db: Db, dir: string): { sameDisk: boolean } {
  if (!isAbsolute(dir)) throw new AppError('Bitte den vollständigen Pfad angeben, zum Beispiel /sicherung/openkanzlei.', 'dir')
  const path = resolve(dir)
  if (path === resolve(db.dir) || path.startsWith(`${resolve(db.dir)}/files`)) throw new AppError('Die Sicherung braucht einen eigenen Ordner außerhalb der Daten.', 'dir')
  try {
    mkdirSync(path, { recursive: true, mode: 0o700 })
    const probe = join(path, `.probe-${randomUUID()}`)
    writeFileSync(probe, '')
    rmSync(probe)
    mkdirSync(db.dir, { recursive: true, mode: 0o700 })
    return { sameDisk: statSync(path).dev === statSync(db.dir).dev }
  } catch {
    throw new AppError('In diesen Ordner darf OpenKanzlei nicht schreiben.', 'dir')
  }
}
