import { formatDate, formatMonth } from '../../../core/dates.ts'
import { numberAt } from '../../../core/legal/library/citation.ts'
import { quotedAt } from '../../../core/legal/library/place.ts'
import { visibleClients } from '../../access.ts'
import type { Db } from '../../db.ts'
import type { Ctx, Permission } from '../../module.ts'
import { berlinDay } from '../../rows.ts'
import { sightAllSql } from '../documents/access.ts'
import { readLong } from '../documents/read/extract.ts'
import { type DocumentRow, readDocument } from '../files/service.ts'
import type { LawRow } from './libraryVersions.ts'

export interface Quoting {
  clientId: number
  number: number
  name: string
  hits: { what: string; title: string; date: string | null; snippet: string; href: string }[]
}
interface Found {
  clientId: number
  title: string
  date: string | null
  text: string
  href: string
}
/** Everything a person of the firm writes about a client and quotes the law in. Each with the right that opens the page it comes from. */
const sources: { what: string; permission: Permission; sql: string }[] = [
  { what: 'Notiz', permission: 'kanzlei:read', sql: "SELECT clientId, subject AS title, date, subject || ' ' || text AS text, '/mandanten?id=' || clientId AS href FROM clientNotes" },
  { what: 'Notiz zur Buchung', permission: 'rewe:read', sql: `SELECT clientId, 'Buchung ' || entryId AS title, ${berlinDay('at')} AS date, text, '/m/' || clientId || '/journal?buchung=' || entryId AS href FROM entryNotes` },
  { what: 'Vermerk zur Akte', permission: 'kanzlei:read', sql: `SELECT m.clientId, 'Akte ' || m.number AS title, ${berlinDay('n.at')} AS date, n.text, '/akten/' || m.id AS href FROM legalNotes n JOIN legalMatters m ON m.id = n.matterId` },
  { what: 'Akte', permission: 'kanzlei:read', sql: "SELECT clientId, 'Akte ' || number || ', ' || title AS title, opened AS date, title || ' ' || COALESCE(summary, '') AS text, '/akten/' || id AS href FROM legalMatters" },
  { what: 'Abschlussbericht', permission: 'abschluss:read', sql: "SELECT clientId, title, NULL AS date, title || ' ' || COALESCE(text, '') AS text, '/m/' || clientId || '/abschluss/bericht' AS href FROM closingNotes WHERE included IS NOT 0" },
  { what: 'Zinsen und Zuschläge', permission: 'steuern:read', sql: "SELECT clientId, title, assessedOn AS date, COALESCE(note, '') AS text, '/m/' || clientId || '/weitere-steuern/zinsen/' || id AS href FROM charges" },
  { what: 'Bescheid', permission: 'steuern:read', sql: "SELECT clientId, 'Bescheid ' || year AS title, date, COALESCE(note, '') AS text, '/m/' || clientId || '/bescheide/' || id AS href FROM taxAssessments" },
  { what: 'Brief', permission: 'kanzlei:read', sql: "SELECT clientId, subject AS title, date, subject || ' ' || COALESCE(body, '') AS text, CASE WHEN documentId IS NULL THEN '/post' ELSE '/m/' || clientId || '/belege/' || documentId END AS href FROM postItems WHERE direction = 'out' AND clientId IS NOT NULL" },
]

/** Pieces of which one has to be in the text; `quotedAt` looks closer. */
function needles(w: LawRow): string[] {
  if (w.kind !== 'letter') return [w.abbr]
  const day = w.issued && [formatDate(w.issued), `${Number(w.issued.slice(8))}. ${formatMonth(w.issued)}`, `${Number(w.issued.slice(8))}.${Number(w.issued.slice(5, 7))}.${w.issued.slice(0, 4)}`]
  return [w.abbr, w.fileNumber.replace(/\s*:\d+$/, ''), ...(day || [])].filter((t) => t.length > 1)
}
const most = 2000

/** The clients whose notes, letters, objections and opinions quote a work or one place of it, as far as this person may read them. */
export const quotingClients = (c: Ctx, work: LawRow, key: string | null): Quoting[] => clientsWith(c, needles(work), (text) => quotedAt(text, work, key))
/** The same for a decision, by its file number. */
export const clientsWithRuling = (c: Ctx, r: { fileNumber: string }): Quoting[] => clientsWith(c, [r.fileNumber.slice(-5)], (text) => numberAt(text, r.fileNumber))

function clientsWith(c: Ctx, words: string[], find: (text: string) => number): Quoting[] {
  const params = Object.fromEntries(words.map((w, i) => [`w${i}`, `%${w.replace(/[%_]/g, '_')}%`]))
  const any = (column: string) => `(${words.map((_, i) => `${column} LIKE $w${i}`).join(' OR ')})`
  const found: (Found & { what: string })[] = sources.flatMap((s) =>
    c.db.all<Found>(`SELECT * FROM (${s.sql}) WHERE clientId IN (SELECT value FROM json_each($clients)) AND ${any('text')} ORDER BY date DESC LIMIT ${most}`, { ...params, clients: JSON.stringify(visibleClients(c.db, c.user, s.permission)) }).map((f) => ({ ...f, what: s.what })))
  const sight = sightAllSql(c)
  // Letters of the program stand in the outbox with their text already.
  const known = new Set(found.map((f) => f.href))
  if (sight) {
    const indexed = words.every((w) => w.length > 2)
    const filter = indexed ? 'd.id IN (SELECT rowid FROM documentText WHERE documentText MATCH $match)' : any("COALESCE(d.text, '')")
    found.push(...c.db.all<Found>(`SELECT d.clientId, COALESCE(d.title, d.name) AS title, d.date, d.text, '/m/' || d.clientId || '/belege/' || d.id AS href FROM documents d WHERE ${sight} AND d.deletedAt IS NULL AND d.text IS NOT NULL AND d.kind IN ('letter','tax','report','other') AND ${filter} ORDER BY d.date DESC LIMIT ${most}`,
      indexed ? { match: words.map((w) => `"${w.replace(/"/g, '""')}"`).join(' OR ') } : params).filter((f) => !known.has(f.href)).map((f) => ({ ...f, what: 'Dokument' })))
  }
  const clients = new Map<number, Quoting>()
  for (const { clientId, text, ...f } of found) {
    const at = find(text)
    if (at < 0) continue
    // The title stands above the snippet already.
    const start = text.startsWith(f.title) && at >= f.title.length ? f.title.length : 0
    const from = Math.max(start, text.lastIndexOf(' ', Math.max(0, at - 90)))
    const snippet = `${from > start ? '… ' : ''}${text.slice(from, at + 90).replace(/\s+/g, ' ').trim()}${at + 90 < text.length ? ' …' : ''}`
    if (!clients.has(clientId)) clients.set(clientId, { clientId, ...c.db.one<{ number: number; name: string }>('SELECT number, name FROM clients WHERE id = ?', [clientId])!, hits: [] })
    clients.get(clientId)!.hits.push({ ...f, snippet })
  }
  return [...clients.values()].sort((a, b) => a.number - b.number)
}

/** Letters and reports the program wrote are filed as PDF without text. Reading them makes their quotations findable; a few an hour, the newest first. */
export async function readOwnLetters(db: Db, limit = 40): Promise<number> {
  const rows = db.all<Pick<DocumentRow, 'id' | 'sha'>>("SELECT id, sha FROM documents WHERE text IS NULL AND deletedAt IS NULL AND mime = 'application/pdf' AND kind IN ('letter','report') AND status = 'filed' ORDER BY id DESC LIMIT ?", [limit])
  for (const row of rows) {
    // Empty for a scan or a damaged file: nobody has to try again.
    const text = await Promise.resolve().then(() => readLong(readDocument(db, row))).catch(() => '')
    db.run('UPDATE documents SET text = ? WHERE id = ? AND text IS NULL', [text.slice(0, 400_000), row.id])
  }
  return rows.length
}
