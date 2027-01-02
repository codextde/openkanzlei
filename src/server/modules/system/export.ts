import { existsSync, readFileSync, statSync } from 'node:fs'
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import { formatDate, localDay, today, year } from '../../../core/dates.ts'
import { allowed, isChief, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Area, areas, type Client, type Ctx, type Level, type RouteCtx, type User } from '../../module.ts'
import { checkJson, jsonAt } from '../../rows.ts'
import { clientSetting } from '../clients/index.ts'
import { readableKinds, sightSql } from '../documents/access.ts'
import { type DocumentRow, isSha, limitedNote, openTo, readDocument, storedPath } from '../files/service.ts'
import { peopleOf } from '../portal/service.ts'
import { type Cell, csv } from './csv.ts'
import { moveView, papersSql } from './moves.ts'
import { outsideTables } from './outsideTables.ts'
import { clientTables, type ScopedTable, storedFiles } from './scope.ts'
import { type FirmProfile, getSetting } from './settings.ts'
import { checkNumber, extraName, manifestName, type TransferFile, transferFiles, transferFolder } from './transfer.ts'

/** Logins and keys never leave the house. */
const secretColumn = /(password|secret|token|credential|recovery)|^(pin|inviteHash)$/i
const sealed = /^v1\.[A-Za-z0-9+/=]{38,}$/
/** One archive holds at most this much, because plain ZIP files end at 4 GB and 65,535 files. */
const volumeSize = 1_500_000_000
const volumeFiles = 60_000

const readable = (db: Db, user: User, clientId: number): Area[] => (Object.keys(areas) as Area[]).filter((a) => allowed(db, user, `${a}:read`, clientId))

/** The tables of the client as somebody outside gets them: named tables, named fields, own rows. */
const outsideView = (all: ScopedTable[], areas: Area[]): ScopedTable[] =>
  all.flatMap((t) => {
    const open = outsideTables[t.table]
    if (!open || !areas.includes(open.area)) return []
    const columns = open.columns.split(' ')
    return [{ ...t, columns: t.columns.filter((c) => columns.includes(c)), where: open.rows ? `(${t.where}) AND ${open.rows}` : t.where }]
  })

interface Plan {
  tables: ScopedTable[]
  /** The part for another installation, when the client itself asks: more fields than the tables for people, but only what is the client's. */
  moves: ScopedTable[]
  areas: Area[]
  documents: DocumentRow[][]
  /** Files that only another installation needs, by part: old versions, documents in the bin, logos. */
  extras: { sha: string; size: number }[][]
  outside: boolean
  missing: Area[]
  /** Documents limited to others. */
  limited: number
  params: { clientId: number; areas: string; userId: number; documents: string }
}

export async function exportPlan(c: Ctx, client: Client): Promise<Plan> {
  const { db, user } = c
  const outside = !isChief(user)
  if (outside && user.kind !== 'client') throw new AppError('Den vollständigen Auszug bekommen die Kanzleileitung und der Mandant selbst.', undefined, 403)
  const mine = readable(db, user, client.id)
  if (!mine.includes('stammdaten')) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
  const all = await clientTables(db)
  // Papers limited to a few people stay out for everybody else, with everything written about them.
  const hidden = `SELECT d.id FROM documents d WHERE d.clientId = $clientId AND NOT ${openTo(user.id)}`
  const tables = (outside ? outsideView(all, mine) : all).map((t) => {
    if (t.table === 'documents') return { ...t, where: `(${t.where}) AND id NOT IN (${hidden})` }
    // The same for a mail somebody keeps to themselves.
    if (t.table === 'clientMails') return { ...t, where: `(${t.where}) AND (private = 0 OR userId = $userId) AND (documentId IS NULL OR documentId NOT IN (${hidden}))` }
    return t.table.startsWith('document') && t.columns.includes('documentId') ? { ...t, where: `(${t.where}) AND documentId NOT IN (${hidden})` } : t
  })
  const params = { clientId: client.id, areas: JSON.stringify(mine), userId: user.id }
  if (outside) checkJson(db, 'Dokument', 'documents', 'data', 'clientId = $clientId', { clientId: client.id })
  const documents = outside && !mine.includes('belege') ? [] : db.all<DocumentRow>(`SELECT * FROM documents d WHERE clientId = $clientId AND deletedAt IS NULL AND ${outside ? `(${sightSql(c, client.id)} OR ${ownPapers(c, client.id, all, mine)})` : openTo(user.id)} ORDER BY id`, params)
  const volumes: DocumentRow[][] = [[]]
  let size = 0
  for (const d of documents) {
    if ((size + d.size > volumeSize && volumes.at(-1)!.length) || volumes.at(-1)!.length >= volumeFiles) (volumes.push([]), (size = 0))
    volumes.at(-1)!.push(d)
    size += d.size
  }
  const extras: Plan['extras'] = volumes.map(() => [])
  // Other tables name the checksum of a limited document too; its bytes stay here all the same.
  const listed = new Set([...documents.map((d) => d.sha), ...db.all<{ sha: string }>(`SELECT sha FROM documents WHERE id IN (${hidden}) UNION SELECT sha FROM documentVersions WHERE documentId IN (${hidden})`, { clientId: client.id }).map((d) => d.sha)])
  const logo = outside && mine.includes('auftrag') ? clientSetting<{ logo?: { sha: string } | null }>(client, 'invoicing', {}).logo?.sha : undefined
  for (const sha of outside ? (logo && isSha(logo) ? [logo] : []) : storedFiles(db, tables, client.id)) {
    if (listed.has(sha) || !existsSync(storedPath(db, sha))) continue
    const file = { sha, size: statSync(storedPath(db, sha)).size }
    if (size + file.size > volumeSize || (volumes.at(-1)!.length + extras.at(-1)!.length) >= volumeFiles) (volumes.push([]), extras.push([]), (size = 0))
    extras.at(-1)!.push(file)
    size += file.size
  }
  const missing = outside ? [...new Set(Object.values(outsideTables).map((t) => t.area))].filter((a) => !mine.includes(a)) : []
  const limited = outside ? 0 : (db.value<number>(`SELECT COUNT(*) FROM documents WHERE deletedAt IS NULL AND id IN (${hidden})`, { clientId: client.id }) ?? 0)
  return { tables, moves: outside ? moveView(db, all, mine) : tables, areas: mine, documents: volumes, extras, outside, missing, limited, params: { ...params, documents: JSON.stringify(documents.map((d) => d.id)) } }
}

/** SQL: assessments, filings and contracts of the client that the firm has filed without sharing them. */
const ownPapers = (c: Ctx, clientId: number, all: ScopedTable[], mine: Area[]): string =>
  `(d.internal = 0 AND ${jsonAt('d.data', '$.confidential', '1')} IS NOT 1 AND d.kind IN (${readableKinds(c, clientId).map((k) => `'${k}'`).join(',') || "''"}) AND ${openTo(c.user.id)} AND (d.kind = 'assessment' OR d.id IN (${papersSql(all, mine)})))`

const safeName = (name: string) => name.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(-120)
const documentPath = (d: DocumentRow) => `belege/${year(d.date ?? localDay(d.createdAt))}/${d.id}-${safeName(d.name)}`

function tableCsv(db: Db, t: ScopedTable, plan: Plan): { text: string; rows: number } {
  const columns = t.columns.filter((c) => !secretColumn.test(c))
  const rows = db.all<Record<string, Cell>>(`SELECT ${columns.map((c) => `"${c}"`).join(', ')} FROM "${t.table}" WHERE ${t.where}`, plan.params)
  const files = t.table === 'documents' ? new Map(plan.documents.flat().map((d) => [d.id, documentPath(d)])) : null
  const kept = files && plan.outside ? rows.filter((r) => files.has(r.id as number)) : rows
  const value = (v: Cell) => (typeof v === 'string' && sealed.test(v) ? '(verschlüsselt)' : v)
  return { text: csv(files ? [...columns, 'datei'] : columns, kept.map((r) => [...columns.map((c) => value(r[c])), ...(files ? [files.get(r.id as number) ?? ''] : [])])), rows: kept.length }
}

const readme = (db: Db, client: Client, plan: Plan, part: number, list: string[]) => `Datenauszug ${client.name} (Mandant ${client.number})
Stand ${formatDate(today())}, erstellt mit OpenKanzlei für ${getSetting<FirmProfile>(db, 'firm', { name: '' }).name}
Teil ${part} von ${plan.documents.length}

Der Auszug braucht kein besonderes Programm:
- daten/*.csv     Tabellen, Trennzeichen Semikolon, UTF-8. Beträge stehen in Cent, Daten als JJJJ-MM-TT.
- belege/         alle Dateien im Original, nach Jahr. Die Tabelle documents nennt zu jeder den Pfad und die SHA-256-Prüfsumme.
- felder.csv      alle Tabellen mit ihren Feldern.
- ${transferFolder}       ${plan.outside ? 'Ihre Daten' : 'dieselben Daten'} so, dass eine andere ${plan.outside ? 'Kanzlei mit OpenKanzlei Sie damit übernehmen' : 'Installation von OpenKanzlei den Mandanten übernehmen'} kann (Verwaltung, Datenschutz, „Einlesen“).
Verknüpft sind die Tabellen über ihre Nummern: entries.id mit postings.entryId, entries.documentId mit documents.id.
Buchungen im DATEV-Format gibt es zusätzlich in OpenKanzlei unter „DATEV-Austausch“.
Passwörter und Zugangsschlüssel sind nicht enthalten.
${plan.outside ? 'Internes der Kanzlei (Notizen, Zeiten, Arbeitspapiere, Planungen, Entwürfe) ist nicht enthalten.\n' : 'Achtung: Dieser Auszug ist vollständig und enthält auch Internes der Kanzlei. Zur Weitergabe an den Mandanten ist sein eigener Auszug aus dem Portal gedacht.\n'}${plan.missing.length ? `Ohne Leserecht und deshalb nicht enthalten: ${plan.missing.map((a) => areas[a]).join(', ')}.\n` : ''}${plan.limited ? `${limitedNote(plan.limited)}\n` : ''}
Tabellen in diesem Auszug:
${list.join('\n')}
`

/** Streams the ZIP: tables first (part 1), then the documents, one at a time. */
async function* zipParts(db: Db, client: Client, plan: Plan, part: number): AsyncGenerator<Uint8Array> {
  let ready: Uint8Array[] = []
  const zip = new Zip((error, chunk) => {
    if (error) throw error
    ready.push(chunk)
  })
  const add = (name: string, bytes: Uint8Array, pack: boolean) => {
    const file = pack ? new ZipDeflate(name, { level: 6 }) : new ZipPassThrough(name)
    zip.add(file)
    file.push(bytes, true)
  }
  const flush = function* () {
    yield* ready
    ready = []
  }
  const text = (name: string, content: string) => add(name, new TextEncoder().encode(content), true)
  const list: string[] = []
  if (part === 1) {
    for (const t of plan.tables) {
      const { text: content, rows } = tableCsv(db, t, plan)
      if (!rows) continue
      list.push(`  ${t.table}: ${rows}`)
      text(`daten/${t.table}.csv`, content)
      yield* flush()
    }
    const people = db.all<{ id: number; name: string }>("SELECT id, name FROM users u WHERE (kind = 'staff' AND $all) OR id IN (SELECT value FROM json_each($team)) OR EXISTS (SELECT 1 FROM clientAccess a WHERE a.userId = u.id AND a.clientId = $clientId) ORDER BY id", { all: !plan.outside, team: JSON.stringify(peopleOf(db, client.id)), clientId: client.id })
    text('daten/personen.csv', csv(['id', 'name'], people.map((p) => [p.id, p.name])))
    list.push(`  personen: ${people.length} (Namen zu userId, createdBy und ähnlichen Feldern)`)
    addTransfer(db, client, plan, people, (name, bytes) => add(name, bytes, true))
    text('felder.csv', csv(['Tabelle', 'Bereich', 'Feld'], plan.tables.flatMap((t) => t.columns.filter((c) => !secretColumn.test(c)).map((c) => [t.table, t.module, c]))))
  }
  text('LIESMICH.txt', readme(db, client, plan, part, list))
  yield* flush()
  for (const d of plan.documents[part - 1] ?? []) {
    add(documentPath(d), readDocument(db, d), false)
    yield* flush()
    await null
  }
  for (const f of plan.extras[part - 1] ?? []) {
    add(extraName(f.sha), readFileSync(storedPath(db, f.sha)), false)
    yield* flush()
    await null
  }
  zip.end()
  yield* flush()
}

function addTransfer(db: Db, client: Client, plan: Plan, people: { id: number; name: string }[], add: (name: string, bytes: Uint8Array) => void): void {
  const files = plan.documents.flatMap((volume, i): TransferFile[] => [...volume.map((d) => ({ name: documentPath(d), sha: d.sha, size: d.size, part: i + 1 })), ...plan.extras[i]!.map((f) => ({ name: extraName(f.sha), sha: f.sha, size: f.size, part: i + 1 }))])
  for (const f of transferFiles(db, client, { tables: plan.moves, files, parts: plan.documents.length, limited: plan.limited, people, params: plan.params, areas: plan.outside ? plan.areas : undefined, without: plan.missing }, secretColumn)) {
    add(f.name, f.bytes)
    if (f.name === manifestName) writeAudit(db, plan.params.userId, client.id, 'seal', 'clientArchive', client.id, { check: checkNumber(f.bytes), files: files.length })
  }
}

function exportStream(db: Db, client: Client, plan: Plan, part: number): ReadableStream<Uint8Array> {
  const parts = zipParts(db, client, plan, part)
  return new ReadableStream({
    async pull(controller) {
      const next = await parts.next()
      if (next.done) controller.close()
      else controller.enqueue(next.value)
    },
  })
}

/** GET /system/export/:clientId?part=1 */
export async function exportRoute(c: RouteCtx): Promise<Response> {
  const client = c.requireClient(Number(c.params.clientId), 'stammdaten:read' satisfies `${Area}:${Level}`)
  const plan = await exportPlan(c, client)
  const part = Number(c.url.searchParams.get('part') ?? 1)
  if (!Number.isInteger(part) || part < 1 || part > plan.documents.length) throw new AppError('Diesen Teil gibt es nicht.', undefined, 404)
  writeAudit(c.db, c.user.id, client.id, 'export', 'client', client.id, { part, tables: plan.tables.length, documents: plan.documents[part - 1]!.length })
  const name = `Datenauszug-${client.number}-${today()}${plan.documents.length > 1 ? `-Teil-${part}` : ''}.zip`
  return new Response(exportStream(c.db, client, plan, part), {
    headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' },
  })
}
