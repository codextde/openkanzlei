import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import pkg from '../../../../package.json'
import { formatDate, localDay, today } from '../../../core/dates.ts'
import { writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'
import { seal } from '../../secrets.ts'
import type { FiscalYear } from '../clients/index.ts'
import { forgetBytes, saveBytes, saveDocument, storedPath } from '../files/service.ts'
import { forgetChart } from '../ledger/chart.ts'
import { verifyChain } from '../ledger/service.ts'
import { csv } from './csv.ts'
import { type Archive, checkLevels, infoOf } from './importArchive.ts'
import { ownColumns, ownHints, ownRow, refuseForeign } from './importOwn.ts'
import { asLocked, lockedRefs, type Origin, saveOrigins } from './importOrigin.ts'
import type { OddDay } from './importCheck.ts'
import { emptied, encrypted, isPerson, left, shared, taken, unique } from './importRules.ts'
import { type Column, type Row, targetOf, translate, wrongRow } from './importRows.ts'
import { staysBehind } from './moves.ts'
import { unusedFiles, withoutLocks } from './scope.ts'
import type { Manifest } from './transfer.ts'
import { emit } from './webhooks.ts'

export interface ImportResult {
  id: number
  name: string
  number: number
  years: { name: string; closed: boolean; entries: number; locked: number }[]
  counts: Record<string, number>
  hints: string[]
}

const quoted = (name: string) => `"${name}"`
const broken = (text: string) => new AppError(`${text} Es wird nichts eingelesen.`, 'file')
/** Undoes a rehearsal and carries its result out of the transaction. */
class Rehearsed extends Error {
  constructor(readonly result: ImportResult) {
    super()
  }
}

/** Votes need a person. Nobody here cast them, so they get a number that is nobody's and the name in the comment. */
const votes = new Set(['approvalVotes', 'documentRunVotes'])
const said = new Set(['documentMessages', 'portalMessages', 'entryNotes'])

/**
 * Reads a client in one transaction. A rehearsal does all of it and rolls back, so that the preview cannot promise something else.
 * Files are written first and removed again when anything fails.
 */
export async function readClient(db: Db, archive: Archive, o: { number: number; userId: number; rehearse: boolean }): Promise<ImportResult> {
  const { manifest } = archive
  await checkLevels(db, manifest, pkg.version)
  const [{ checkRows }, { brokenDay }, { getBook }, { logbookIntact }, { sealImported, verifyApprovals }, { importedSender }] = await Promise.all([import('./importCheck.ts'), import('../cash/closing.ts'), import('../cash/books.ts'), import('../hr/drives.ts'), import('../portal/approvals.ts'), import('../payroll/fileNumbers.ts')])
  const children = Object.values(shared).flatMap((s) => s.child?.table ?? [])
  const info = infoOf(db, [...taken, ...Object.keys(shared), ...children, 'auditLog'])
  const own = manifest.by === 'client'
  if (own) refuseForeign(manifest)
  const odd: OddDay[] = []
  const data = new Map([...info].map(([table, all]) => {
    const columns = own ? ownColumns(table, all) : all
    const found = archive.rows(table, columns).map((r, n) => (own ? ownRow(table, r, n) : r))
    odd.push(...checkRows(table, columns, found))
    return [table, found]
  }))
  const rows = (table: string) => data.get(table) ?? []
  const old = checkOwner(data, info, manifest.client.id)
  if (manifest.limited > 0) dropOrphans(data, info)

  const written: string[] = []
  const protocol = rows('auditLog').length ? auditFile(rows('auditLog'), manifest.people) : null
  try {
    for (const [n, f] of manifest.files.entries()) {
      if (archive.missingParts.includes(f.part)) continue
      const bytes = archive.file(f)
      if (!o.rehearse && !existsSync(storedPath(db, f.sha))) written.push(saveBytes(db, bytes))
      if (n % 20 === 19) await new Promise((r) => setTimeout(r, 0))
    }
    return db.tx(() => {
      const result = insertClient(old)
      if (o.rehearse) throw new Rehearsed(result)
      return result
    })
  } catch (error) {
    if (error instanceof Rehearsed) return error.result
    forgetBytes(db, unusedFiles(db, written))
    if (error instanceof Error && /constraint failed/.test(error.message)) throw broken(`Der Auszug passt nicht zusammen (${error.message}).`)
    throw error
  }

  function insertClient(client: Row): ImportResult {
    db.raw.run('PRAGMA defer_foreign_keys = ON')
    if (db.value('SELECT 1 FROM clients WHERE number = ?', [o.number])) throw new AppError(`Die Mandantennummer ${o.number} ist schon vergeben.`, 'number')
    const known = new Map<string, Set<number>>()
    const shift: Record<string, number> = {}
    const last: Record<string, number> = {}
    for (const [table, columns] of info) {
      if (!taken.has(table) || !columns.some((c) => c.name === 'id' && c.type === 'INTEGER')) continue
      const ids = rows(table).map((r) => r.id as number)
      if (ids.some((id) => !(id > 0 && id < 2 ** 40)) || new Set(ids).size !== ids.length) throw broken(`Die Nummern in der Tabelle „${table}“ stimmen nicht.`)
      if (!ids.length) continue
      known.set(table, new Set(ids))
      const [low, high] = ids.reduce(([a, b], id) => [Math.min(a, id), Math.max(b, id)], [ids[0]!, ids[0]!])
      shift[table] = (db.value<number>(`SELECT MAX(id) FROM ${quoted(table)}`) ?? 0) + 1 - low
      last[table] = high + shift[table]
    }
    const common = new Map<string, number>()
    const find = (table: string, id: number): number | null => (Object.hasOwn(shared, table) ? joinShared(table, id) : known.get(table)?.has(id) ? id + shift[table]! : null)
    const byId = new Map<string, Map<unknown, Row>>()
    const peek = (table: string, id: unknown, column: string) => {
      if (!byId.has(table)) byId.set(table, new Map(rows(table).map((r) => [r.id, r])))
      return byId.get(table)!.get(id)?.[column]
    }
    const newId = find('clients', manifest.client.id)!
    const sender = rows('payFiles').length ? importedSender(db, String(client.settings ?? '{}')) : null
    const settled = new Map<string, Row[]>()
    withoutLocks(db, [...taken], 'INSERT', () => {
      for (const [table, columns] of info) {
        if (!taken.has(table) || !rows(table).length) continue
        const names = Object.keys(rows(table)[0]!)
        const insert = db.raw.query(`INSERT INTO ${quoted(table)} (${names.map(quoted).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`)
        const keep = table === 'entries' ? ([] as Row[]) : null
        for (const [n, row] of rows(table).entries()) {
          const next = settle(table, complete(table, columns, row, translate(table, columns, { row, find, peek })), row)
          try {
            insert.run(...(names.map((name) => next[name] ?? null) as never[]))
          } catch (error) {
            const rule = /^CHECK constraint failed: (.+)/s.exec((error as Error).message)?.[1]
            throw rule ? wrongRow(table, row, n, `passt ein Wert nicht zu „${rule}“`) : error
          }
          keep?.push(next)
        }
        if (keep) settled.set(table, keep)
      }
    })

    saveOrigins(db, newId, [...earlier(), origin(settled.get('entries') ?? [])])
    verify(newId)
    const documentId = protocol && !o.rehearse ? addProtocol(newId, protocol) : null
    emit(db, 'client.created', newId, { number: o.number, name: String(client.name) })
    writeAudit(db, o.userId, newId, 'import', 'client', newId, { from: { firm: manifest.firm, number: manifest.client.number, at: manifest.createdAt, by: manifest.by }, check: archive.check, tables: Object.fromEntries([...taken].flatMap((t) => (rows(t).length ? [[t, rows(t).length]] : []))), files: manifest.files.length, protocol: documentId })
    const result = summary(newId, client, find)
    forgetChart(db, newId)
    return result

    /** A row of the whole firm, once a row of the client asks for it: what nobody uses stays out. */
    function joinShared(table: string, old: number): number | null {
      const key = `${table}:${old}`
      const row = common.has(key) || !info.has(table) ? undefined : rows(table).find((r) => r.id === old)
      if (!row) return common.get(key) ?? null
      const { child } = shared[table]!
      const parts = child ? rows(child.table).filter((r) => r[child.column] === old) : []
      const shape = (list: Row[], without: string[]) => JSON.stringify(list.map((r) => Object.entries(r).filter(([k]) => !without.includes(k))).map((r) => JSON.stringify(r)).sort())
      const same = db.one<Row>(`SELECT * FROM ${quoted(table)} WHERE name = ?`, [row.name!])
      const equal = same && (!child || same.base === row.base) && same.length === row.length && same.definition === row.definition && (!child || shape(db.all<Row>(`SELECT * FROM ${quoted(child.table)} WHERE ${quoted(child.column)} = ?`, [same.id!]), [child.column]) === shape(parts, [child.column]))
      const { id: _, ...values } = row
      const id = equal ? (same.id as number) : db.insert(table, { ...values, name: same ? `${row.name} (${o.number})` : row.name, ...Object.fromEntries(Object.keys(values).filter(isPerson).map((k) => [k, null])) })
      if (!equal) for (const r of parts) db.insert(child!.table, { ...r, [child!.column]: id })
      common.set(key, id)
      return id
    }

    /** What must not be empty, must be unique or must not come along. */
    function complete(table: string, columns: Column[], row: Row, next: Row): Row {
      for (const c of columns) {
        if (next[c.name] === undefined || next[c.name] !== null) continue
        if (!c.required) continue
        const value = row[c.name]
        const target = targetOf(table, c)
        if (value === null || !target) throw broken(`Die Tabelle „${table}“ im Auszug stimmt nicht: „${c.name}“ fehlt.`)
        if (target === 'users' && votes.has(table)) {
          next[c.name] = -Math.abs(value as number)
          next.comment = [`Stimme von ${manifest.people[String(value)] ?? 'einer Person'} aus der bisherigen Kanzlei.`, row.comment].filter(Boolean).join(' ')
        } else if (c.parent) throw broken(`Der Auszug ist unvollständig: In „${table}“ führt „${c.name}“ ins Leere.`)
        else next[c.name] = 0
      }
      for (const place of emptied) if (place.startsWith(`${table}.`) && place.slice(table.length + 1) in next) next[place.slice(table.length + 1)] = null
      for (const place of encrypted) if (place.startsWith(`${table}.`) && place.slice(table.length + 1) in next) next[place.slice(table.length + 1)] = seal(db, String(next[place.slice(table.length + 1)]))
      for (const place of unique) {
        const column = place.slice(table.length + 1)
        const value = place.startsWith(`${table}.`) ? next[column] : null
        if (value && db.value(`SELECT 1 FROM ${quoted(table)} WHERE ${quoted(column)} = ? LIMIT 1`, [value])) next[column] = column === 'number' ? `${value} (${o.number})` : `${value}:${newId}`
      }
      return next
    }

    /** Nothing may go on by itself here while the other installation still runs, and nothing may wait for people who are not here. */
    function settle(table: string, row: Row, was: Row): Row {
      if (table === 'clients') return { ...row, number: o.number, archived: 0, settings: ownSettings(String(row.settings ?? '{}')) }
      // Files that went through another firm belong to no sender here.
      if (table === 'payFiles' && row.sender !== sender) return { ...row, sender: '' }
      if (table === 'subscriptions') return { ...row, active: 0 }
      if (table === 'documentRequests') return { ...row, nextAt: null }
      if (table === 'approvalSteps' && /^(waiting|open)$/.test(String(row.status))) return { ...row, status: 'withdrawn' }
      // The person stays behind, so the name goes in front of what was said.
      if (said.has(table) && was.userId !== null) return { ...row, text: `${manifest.people[String(was.userId)] ?? 'Unbekannt'}: ${row.text}` }
      if (table === 'documents' && row.status === 'approval') return { ...row, status: 'checked' }
      if (/^documentRun(s|Steps)$/.test(table) && /^(waiting|open)$/.test(String(row.status))) return { ...row, status: 'cancelled' }
      // Nobody here has checked them. The exports of a TSE are read again from the original, see cash/devices.ts.
      if (table === 'tillFiles') return { ...row, device: null, signatures: null, revocation: null, pending: row.format === 'tse' ? 1 : 0 }
      if (table === 'tillUnits') return { ...row, compared: null }
      if (table === 'exchangeImports' && /^(new|running)$/.test(String(row.status))) return { ...row, status: 'failed', error: 'Wurde vor dem Umzug nicht zu Ende gebracht.' }
      return row
    }

    /** Clients that were moved before: their old records move on with the new numbers. */
    function earlier(): Origin[] {
      const moved = (table: string, n: number) => n + (shift[table] ?? 0)
      const year = (key: string) => String(moved('fiscalYears', Number(key)))
      return manifest.origins.map((x) => ({
        ...x, approvals: null,
        shift: Object.fromEntries([...new Set([...Object.keys(x.shift), ...Object.keys(shift)])].map((t) => [t, moved(t, x.shift[t] ?? 0)])),
        last: Object.fromEntries(Object.entries(x.last).map(([t, n]) => [t, moved(t, n)])),
        locked: Object.fromEntries(Object.entries(x.locked).map(([y, v]) => [year(y), v])),
        kept: Object.fromEntries(Object.entries(x.kept).map(([k, v]) => [`${year(k.split(':')[0]!)}:${k.split(':')[1]}`, v])),
      }))
    }

    function origin(entries: Row[]): Origin {
      const before = asLocked(manifest.origins)
      const locked: Origin['locked'] = {}
      const byYear = Map.groupBy(rows('entries').filter((e) => e.journalNo !== null), (e) => e.fiscalYearId as number)
      for (const [year, list] of byYear) {
        list.sort((a, b) => (a.journalNo as number) - (b.journalNo as number))
        const authors: [number, number | null][] = []
        for (const e of list) {
          const by = e.createdBy as number | null
          if (authors.at(-1)?.[1] === by) authors.at(-1)![0]++
          else authors.push([1, by])
        }
        locked[String(find('fiscalYears', year))] = { through: list.at(-1)!.journalNo as number, authors }
      }
      const made: Origin = { at: new Date().toISOString(), firm: manifest.firm, number: manifest.client.number, shift, last, locked, kept: {}, approvals: rows('approvalAnswers').length ? sealImported(db, newId, last.approvalAnswers!) : null }
      const after = asLocked([...earlier(), made])
      const names = [...Object.keys(lockedRefs), 'createdBy']
      for (const [i, e] of rows('entries').entries()) {
        if (e.journalNo === null) continue
        const was = before(e as never) as Row
        const now = after(entries[i] as never) as Row
        const apart = names.filter((k) => was[k] !== now[k])
        if (apart.length) made.kept[`${entries[i]!.fiscalYearId}:${e.journalNo}`] = Object.fromEntries(apart.map((k) => [k, was[k]!]))
      }
      return made
    }
  }

  function verify(clientId: number): void {
    for (const [table] of info) {
      if (!taken.has(table)) continue
      const [first] = db.all<{ rowid: number | null; parent: string }>(`PRAGMA foreign_key_check(${quoted(table)})`)
      if (first) throw broken(`Der Auszug ist unvollständig: In „${table}“ führt ein Verweis auf „${first.parent}“ ins Leere.`)
    }
    const uneven = db.one<{ date: string; doc1: string | null }>(
      'SELECT e.date, e.doc1 FROM entries e LEFT JOIN postings p ON p.entryId = e.id WHERE e.clientId = ? GROUP BY e.id HAVING COALESCE(SUM(p.debit - p.credit), 1) <> 0 LIMIT 1', [clientId])
    if (uneven) throw broken(`Bei der Buchung vom ${formatDate(uneven.date)}${uneven.doc1 ? `, Beleg ${uneven.doc1},` : ''} sind Soll und Haben nicht gleich.`)
    if (db.value('SELECT 1 FROM postings p JOIN entries e ON e.id = p.entryId WHERE e.clientId = $id AND (p.clientId <> e.clientId OR p.fiscalYearId <> e.fiscalYearId OR p.date <> e.date OR p.phase <> e.phase OR p.book <> e.book) LIMIT 1', { id: clientId })) throw broken('Die Kontenblätter passen nicht zu den Buchungen.')
    for (const y of db.all<FiscalYear>('SELECT * FROM fiscalYears WHERE clientId = ?', [clientId])) {
      const { brokenAt } = verifyChain(db, clientId, y.id)
      if (brokenAt !== null) throw broken(`Die Buchung Nr. ${brokenAt} im Wirtschaftsjahr ${y.name} wurde nach dem Festschreiben verändert.`)
    }
    const { reason } = verifyApprovals(db, clientId)
    if (reason) throw broken(`Bei einer Freigabe des Mandanten stimmt etwas nicht: ${reason}`)
    for (const { id, name } of db.all<{ id: number; name: string }>('SELECT id, name FROM cashBooks WHERE clientId = ?', [clientId])) {
      const day = brokenDay(db, getBook(db, clientId, id))
      if (day) throw broken(`In der Kasse „${name}“ wurde der Tagesabschluss vom ${formatDate(day)} verändert.`)
    }
    for (const { id, plate } of db.all<{ id: number; plate: string }>('SELECT id, plate FROM hrVehicles WHERE clientId = ?', [clientId])) if (!logbookIntact(db, id)) throw broken(`Das Fahrtenbuch ${plate} wurde nachträglich verändert.`)
  }

  function addProtocol(clientId: number, bytes: Uint8Array): number {
    const sha = createHash('sha256').update(bytes).digest('hex')
    if (!existsSync(storedPath(db, sha))) written.push(sha)
    const id = saveDocument(db, {
      clientId, name: `Aenderungsprotokoll-${manifest.client.number}-bis-${localDay(manifest.createdAt)}.csv`, mime: 'text/csv', bytes, kind: 'report', status: 'filed', folder: 'Übernahme',
      title: `Änderungsprotokoll von ${manifest.firm || 'der bisherigen Kanzlei'}`, date: today(), source: 'import', userId: o.userId,
    })
    db.run('UPDATE documents SET internal = 1 WHERE id = ?', [id])
    return id
  }

  function summary(id: number, client: Row, find: (table: string, id: number) => number | null): ImportResult {
    const sizes = Object.fromEntries([...taken].flatMap((t) => (rows(t).length ? [[t, rows(t).length]] : [])))
    const count = (sql: string) => db.value<number>(sql, { id })!
    const hints = own ? ownHints(db, id, manifest) : []
    const tell = (n: number, text: string) => void (n && hints.push(text))
    const [first] = odd
    if (first) tell(odd.length, `${odd.length === 1 ? 'Eine Angabe nennt' : `${odd.length} Angaben nennen`} einen Tag, den es nicht gibt: ${formatDate(first.day)} in der Tabelle „${first.table}“, Nummer ${find(first.table, Number(first.id)) ?? first.id}${odd.length > 1 ? ', und weitere' : ''}. ${odd.length === 1 ? 'Sie ist' : 'Sie sind'} so übernommen. Bitte dort das Datum berichtigen.`)
    tell(count('SELECT COUNT(*) FROM subscriptions WHERE clientId = $id'), 'Abo-Rechnungen sind zunächst angehalten, damit sie nicht zweimal hinausgehen.')
    tell(count("SELECT COUNT(*) FROM documentRequests WHERE clientId = $id AND status = 'open'"), 'An offene Unterlagen wird nicht von selbst erinnert. Bitte die Anforderungen durchsehen.')
    tell(count('SELECT COUNT(*) FROM documentMessages WHERE clientId = $id AND open = 1'), 'Offene Rückfragen zu Belegen stehen am Beleg, werden aber nicht mehr als offen gezählt.')
    tell(count("SELECT COUNT(*) FROM bankPayments WHERE clientId = $id AND status IN ('open','approved')"), 'Es gibt offene Zahlungen. Bitte nur noch in einer der beiden Installationen zahlen.')
    tell(rows('approvalSteps').filter((r) => /^(waiting|open)$/.test(String(r.status))).length, 'Angefangene Freigaben von Rechnungen sind zurückgenommen, weil die Personen hier fehlen. Bitte die Freigabe neu einrichten.')
    tell(count("SELECT COUNT(*) FROM payFiles WHERE clientId = $id AND sender = ''"), 'Die Dateinummern der bisherigen Kanzlei für Krankenkassen und andere Stellen zählen hier nicht weiter. Sendet dieselbe Kanzlei jetzt von hier, trägt ein Administrator unter Lohn, „Senden“, die letzten Nummern ein.')
    tell(rows('approvalAnswers').length, 'Freigaben des Mandanten kommen mit ihren Nachweisen mit. Ihre Prüfsummenkette lässt sich nur in der bisherigen Installation nachrechnen; hier wird geprüft, ob sie seit dem Einlesen unverändert sind.')
    tell(manifest.limited, `${manifest.limited === 1 ? 'Ein Dokument war' : `${manifest.limited} Dokumente waren`} auf einzelne Personen beschränkt und ${manifest.limited === 1 ? 'fehlt' : 'fehlen'} im Auszug.`)
    return {
      id, name: String(client.name), number: o.number, counts: sizes, hints,
      years: db.all<{ name: string; status: string; entries: number; locked: number }>('SELECT f.name, f.status, COUNT(e.id) AS entries, COUNT(e.journalNo) AS locked FROM fiscalYears f LEFT JOIN entries e ON e.fiscalYearId = f.id WHERE f.clientId = ? GROUP BY f.id ORDER BY f.start DESC', [id]).map(({ status, ...y }) => ({ ...y, closed: status === 'closed' })),
    }
  }
}

/** Exactly one client, and every row belongs to it. */
function checkOwner(data: Map<string, Row[]>, info: Map<string, Column[]>, id: number): Row {
  const [client, ...more] = data.get('clients') ?? []
  if (!client || more.length || client.id !== id) throw broken('Im Auszug steht nicht genau ein Mandant.')
  for (const [table, columns] of info) {
    if (table === 'clients' || table === 'auditLog' || !columns.some((c) => c.name === 'clientId')) continue
    if (data.get(table)!.some((r) => r.clientId !== id)) throw broken(`In der Tabelle „${table}“ stehen Daten eines anderen Mandanten.`)
  }
  return client
}

/** Rows about documents that were held back cannot stand alone. */
function dropOrphans(data: Map<string, Row[]>, info: Map<string, Column[]>): void {
  const ids = new Map([...data].map(([table, rows]) => [table, new Set(rows.map((r) => r.id))]))
  const torn = new Set(['documents'])
  for (let changed = true; changed; ) {
    changed = false
    for (const [table, columns] of info) {
      const needs = columns.filter((c) => c.required && c.parent && torn.has(c.parent))
      if (!needs.length || !taken.has(table)) continue
      const kept = data.get(table)!.filter((r) => needs.every((c) => ids.get(c.parent!)!.has(r[c.name]!)))
      if (kept.length === data.get(table)!.length) continue
      data.set(table, kept)
      ids.set(table, new Set(kept.map((r) => r.id)))
      torn.add(table)
      changed = true
    }
  }
}

/** Without the group for comparison, which stays with the old firm; approvals rest until somebody here is named for them. */
function ownSettings(settings: string): string {
  const { reportGroup: _, ...all } = JSON.parse(settings) as Record<string, unknown> & { documents?: { active?: boolean; steps?: unknown[] } }
  return JSON.stringify(all.documents?.steps?.length ? { ...all, documents: { ...all.documents, active: false } } : all)
}

/** The lines of the old audit log as they were, with the names behind the numbers. */
function auditFile(rows: Row[], people: Record<string, string>): Uint8Array {
  return new TextEncoder().encode(csv(['Nummer', 'Zeitpunkt (UTC)', 'Person', 'Personnummer', 'Aktion', 'Gegenstand', 'Gegenstand Nummer', 'Daten'], rows.map((r) => [r.id, r.at, r.userId === null ? null : (people[String(r.userId)] ?? 'Unbekannt'), r.userId, r.action, r.entity, r.entityId, r.data])))
}

/** What stays behind. A client's own export does not count what the firm has kept. */
export const reasons = ({ by, left: tables }: Manifest): { reason: string; rows: number | null }[] => {
  if (by === 'client') return staysBehind.map((reason) => ({ reason, rows: null }))
  const sum = new Map<string, number>()
  for (const [table, n] of Object.entries(tables)) {
    const reason = left[table] ?? 'Neue Tabellen, die diese Version noch nicht einlesen kann'
    sum.set(reason, (sum.get(reason) ?? 0) + n)
  }
  return [...sum].map(([reason, n]) => ({ reason, rows: n }))
}
