import { createHash } from 'node:crypto'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { formatDate, makeDate, today, year } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import { AppError, type Client, type RouteCtx, fileResponse } from '../../module.ts'
import { ink, plainTable, renderPdf } from '../../pdf.ts'
import { clientSetting } from '../clients/index.ts'
import { hasAccess } from './admission.ts'
import { backupSettings } from './backup.ts'
import { requireAdmin } from './firm.ts'
import { clientTables } from './scope.ts'
import { type FirmProfile, getSetting } from './settings.ts'

export interface Retention {
  /** Last day on which something must be kept; null when nothing was ever kept. */
  until: string | null
  /** What keeps the data longest. */
  because: string
  /** Why deletion is refused now; empty when it is allowed. */
  reasons: string[]
  basis: string
}

/** § 147 Abs. 3 AO (books ten years, vouchers eight), § 66 StBerG (files of the firm ten years after the mandate). */
export function retention(db: Db, client: Client): Retention {
  const used = db.value('SELECT 1 FROM entries WHERE clientId = $id UNION ALL SELECT 1 FROM documents WHERE clientId = $id UNION ALL SELECT 1 FROM portalMessages WHERE clientId = $id LIMIT 1', { id: client.id }) !== null
  const reasons: string[] = []
  const { hold } = clientSetting<{ hold: string }>(client, 'privacy', { hold: '' })
  if (hold) reasons.push(`Löschsperre: ${hold}`)
  const held = db.value<number>('SELECT COUNT(*) FROM documents WHERE clientId = ? AND hold IS NOT NULL', [client.id]) ?? 0
  if (held > 0) reasons.push(`Löschsperre auf ${held === 1 ? 'einem Dokument' : `${held} Dokumenten`}.`)
  if (!used) return { until: null, because: 'Es wurde nie etwas gebucht oder abgelegt.', reasons, basis: 'Anlage ohne Nutzung, kein Aufbewahrungsgrund' }
  const lastYear = db.value<string>('SELECT MAX("end") FROM fiscalYears f WHERE clientId = ? AND EXISTS (SELECT 1 FROM entries e WHERE e.fiscalYearId = f.id)', [client.id])
  const lastEntry = db.value<string>('SELECT MAX(COALESCE(substr(createdAt, 1, 10), date)) FROM entries WHERE clientId = ?', [client.id])
  const lastDocument = db.value<string>('SELECT MAX(keepUntil) FROM documents WHERE clientId = ? AND deletedAt IS NULL', [client.id])
  const endOfTenYears = (date: string) => makeDate(year(date) + 10, 12, 31)
  const limits: [string, string][] = []
  if (lastYear) limits.push([endOfTenYears(lastEntry && lastEntry > lastYear ? lastEntry : lastYear), 'Bücher und Abschlüsse, zehn Jahre (§ 147 Abs. 3 AO)'])
  if (lastDocument) limits.push([lastDocument, 'Belege und Unterlagen (§ 147 Abs. 3 AO)'])
  if (client.until) limits.push([makeDate(year(client.until) + 10, Number(client.until.slice(5, 7)), Math.min(28, Number(client.until.slice(8)))), 'Handakte, zehn Jahre nach Ende des Auftrags (§ 66 StBerG)'])
  const [until, because] = limits.sort((a, b) => b[0].localeCompare(a[0]))[0] ?? [null, '']
  if (!client.until || client.until > today()) reasons.push('Das Mandat ist noch nicht beendet. Bitte in den Stammdaten das Ende eintragen.')
  if (until && until >= today()) reasons.push(`Aufbewahrung bis ${formatDate(until)}: ${because}.`)
  return { until, because, reasons, basis: 'Ablauf der Aufbewahrungsfristen (§ 147 Abs. 3 AO, § 66 StBerG), Art. 17 Abs. 1 DSGVO' }
}

const quoted = (name: string) => `"${name.replace(/"/g, '""')}"`
const link = (previous: string, row: Record<string, unknown>) => createHash('sha256').update(JSON.stringify([previous, row.at, row.userId, row.clientNumber, row.kind, row.basis, row.counts, row.files])).digest('hex')

/** Removes every trace of a client except the proof, which holds only the number and counts. Check retention() first. */
export async function deleteClient(db: Db, client: Client, userId: number): Promise<number> {
  const { reasons, basis } = retention(db, client)
  if (reasons.length) throw new AppError(reasons.join(' '))
  const [tables, { forgetInbox }] = await Promise.all([clientTables(db).then((list) => list.sort((a, b) => b.depth - a.depth)), import('../payroll/transport/fetch.ts')])
  const orphans: string[] = []
  const id = db.tx(() => {
    db.raw.run('PRAGMA defer_foreign_keys = ON')
    // Locks protect the books while they must be kept. This is the one place where that time is over.
    const locks = db.all<{ name: string; sql: string }>(`SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND sql LIKE '%RAISE(%' AND tbl_name IN (SELECT value FROM json_each(?))`, [JSON.stringify(tables.map((t) => t.table))])
    for (const t of locks) db.raw.run(`DROP TRIGGER ${quoted(t.name)}`)
    forgetInbox(db, client)
    const shas = db.all<{ sha: string }>(tables.filter((t) => t.columns.includes('sha')).map((t) => `SELECT sha FROM ${quoted(t.table)} WHERE sha IS NOT NULL AND (${t.where})`).join(' UNION '), { clientId: client.id }).map((r) => r.sha)
    const people = outsiders(db, client.id, tables.filter((t) => t.columns.includes('userId')).map((t) => `SELECT userId FROM ${quoted(t.table)} WHERE ${t.where}`))
    const counts: Record<string, number> = {}
    for (const t of tables) {
      const { changes } = db.run(`DELETE FROM ${quoted(t.table)} WHERE ${t.where}`, { clientId: client.id })
      if (changes) counts[t.table] = changes
    }
    db.run('DELETE FROM settings WHERE key = ?', [`origin:${client.id}`])
    counts.auditLog = (counts.auditLog ?? 0) + db.run("DELETE FROM auditLog WHERE entity = 'client' AND entityId = ?", [String(client.id)]).changes
    for (const person of people) forgetPerson(db, person)
    if (people.length) counts.users = people.length
    for (const t of locks) db.raw.run(t.sql)
    const withSha = db.all<{ name: string }>("SELECT m.name FROM sqlite_master m WHERE m.type = 'table' AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) c WHERE c.name = 'sha')").map((r) => r.name)
    orphans.push(...shas.filter((sha) => withSha.every((t) => db.value(`SELECT 1 FROM ${quoted(t)} WHERE sha = ? LIMIT 1`, [sha]) === null)))
    const row = { at: new Date().toISOString(), userId, clientNumber: client.number, kind: 'client', basis, counts: JSON.stringify(counts), files: orphans.length }
    const previous = db.value<string>('SELECT hash FROM deletions ORDER BY id DESC LIMIT 1') ?? ''
    return db.insert('deletions', { ...row, hash: link(previous, row) })
  })
  for (const sha of orphans) rmSync(join(db.dir, 'files', sha.slice(0, 2), sha), { force: true })
  return id
}

/** People of this client who have nothing to do with another one. */
function outsiders(db: Db, clientId: number, sources: string[]): number[] {
  return db
    .all<{ id: number }>(
      `SELECT id FROM users WHERE kind IN ('client','employee') AND id IN (${sources.join(' UNION ')})`,
      { clientId },
    )
    .map((r) => r.id)
    .filter((id) => !hasAccess(db, id, clientId))
}

function forgetPerson(db: Db, id: number): void {
  db.run("UPDATE users SET email = ?, name = 'Gelöschter Zugang', initials = NULL, active = 0, passwordHash = NULL, totpSecret = NULL, recovery = NULL, inviteHash = NULL WHERE id = ?", [`geloescht-${id}@invalid`, id])
  db.run('DELETE FROM sessions WHERE userId = ?', [id])
  db.run('DELETE FROM apiTokens WHERE userId = ?', [id])
  db.run('DELETE FROM passkeys WHERE userId = ?', [id])
  db.run('DELETE FROM notices WHERE userId = ?', [id])
  db.run("DELETE FROM auditLog WHERE entity IN ('user','account') AND entityId = ?", [String(id)])
}

export interface DeletionRow {
  id: number
  at: string
  user: string | null
  clientNumber: number
  basis: string
  counts: Record<string, number>
  files: number
  hash: string
  /** Whether the chain of proofs is unbroken up to here. */
  valid: boolean
}

export function deletions(db: Db): DeletionRow[] {
  let hash = ''
  let valid = true
  return db
    .all<Omit<DeletionRow, 'counts' | 'valid'> & { counts: string; userId: number }>('SELECT d.*, u.name AS user FROM deletions d LEFT JOIN users u ON u.id = d.userId ORDER BY d.id')
    .map(({ counts, ...row }) => {
      hash = link(hash, { ...row, counts })
      valid &&= hash === row.hash
      return { ...row, counts: json<Record<string, number>>(counts, {}), valid }
    })
    .reverse()
}

/** GET /system/deletions/:id: the proof as PDF. */
export async function deletionProof(c: RouteCtx): Promise<Response> {
  requireAdmin(c)
  const row = deletions(c.db).find((d) => d.id === Number(c.params.id))
  if (!row) throw new AppError('Diesen Nachweis gibt es nicht.', undefined, 404)
  const firm = getSetting<FirmProfile>(c.db, 'firm', { name: '' })
  const backup = backupSettings(c.db)
  const day = row.at.slice(0, 10)
  const fact = (label: string, value: string) => [{ text: label, style: 'muted' }, { text: value }]
  const pdf = await renderPdf({
    info: { title: `Löschnachweis ${row.id}` },
    content: [
      { text: firm.name, style: 'muted' },
      { text: 'Löschnachweis', style: 'title', margin: [0, 2, 0, 12] },
      { layout: 'noBorders', table: { widths: [130, '*'], body: [fact('Nachweis Nummer', String(row.id)), fact('Gelöscht am', `${new Date(row.at).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' })} Uhr`), fact('Gelöscht durch', row.user ?? ''), fact('Mandantennummer', String(row.clientNumber)), fact('Grundlage', row.basis), fact('Dateien aus dem Archiv entfernt', String(row.files))] } },
      { text: 'Gelöschte Datensätze', style: 'h2' },
      { layout: plainTable, table: { headerRows: 1, widths: ['*', 80], body: [[{ text: 'Tabelle', style: 'th' }, { text: 'Anzahl', style: 'th', alignment: 'right' }], ...Object.entries(row.counts).sort().map(([t, n]) => [{ text: t }, { text: n.toLocaleString('de-DE'), alignment: 'right' as const }])] } },
      { text: 'Der Nachweis enthält bewusst keine Namen und keine Inhalte.', margin: [0, 14, 0, 0], color: ink.muted },
      { text: backup ? `In Sicherungen vor dem ${formatDate(day)} stehen die Daten noch, bis diese nach Plan gelöscht werden (${backup.daily} Tages- und ${backup.monthly} Monatssicherungen).` : 'Es ist keine Sicherung durch OpenKanzlei eingerichtet. Kopien an anderen Orten löschen Sie bitte selbst.', margin: [0, 4, 0, 0], color: ink.muted },
      { text: `Prüfsumme der Nachweiskette: ${row.hash}`, fontSize: 7, color: ink.muted, margin: [0, 14, 0, 0] },
    ],
  })
  return fileResponse(pdf, `Loeschnachweis-${row.id}.pdf`, 'application/pdf', true)
}
