import { formatDate, makeDate, today, year } from '../../../core/dates.ts'
import { visibleClients } from '../../access.ts'
import type { Db } from '../../db.ts'
import type { Ctx } from '../../module.ts'
import { berlinDay, jsonAt } from '../../rows.ts'
import type { DocumentKind } from '../files/service.ts'
import { sightAllSql } from './access.ts'

/** A document whose period is over, with everything that may still speak against deleting it. */
export interface Paper {
  id: number
  clientId: number
  name: string
  kind: DocumentKind
  date: string
  keepUntil: string
  /** With its older versions. */
  size: number
  sha: string
  limited: number
  hold: string | null
  clientHold: string | null
  status: string
  lockedBy: number | null
  readState: string | null
  running: number
  personnel: number
  asset: number
}
/** SQL for clients the person may delete for; null when there are none. */
export function deletable(c: Ctx): string | null {
  const ids = c.user.kind === 'staff' ? visibleClients(c.db, c.user, 'belege:commit') : []
  return ids.length > 0 ? ids.join(',') : null
}
export function papers(db: Db, where: string, day = today()): Paper[] {
  return db.all<Paper>(
    `SELECT d.id, d.clientId, COALESCE(d.title, d.name) AS name, d.kind, COALESCE(d.date, ${berlinDay('d.createdAt')}) AS date, d.keepUntil, d.sha, d.limited, d.hold, d.status, d.lockedBy, d.readState,
       d.size + COALESCE((SELECT SUM(v.size) FROM documentVersions v WHERE v.documentId = d.id), 0) AS size, ${jsonAt('m.settings', '$.privacy.hold', "'nicht lesbar'")} AS clientHold,
       EXISTS (SELECT 1 FROM documentRuns r WHERE r.documentId = d.id AND r.status = 'open') AS running, EXISTS (SELECT 1 FROM employeeDocuments p WHERE p.documentId = d.id) AS personnel,
       EXISTS (SELECT 1 FROM assets a WHERE a.clientId = d.clientId AND a.documentId = d.id AND a.state <> 'disposed') AS asset
     FROM documents d JOIN clients m ON m.id = d.clientId WHERE d.keepUntil < $day AND ${where} ORDER BY d.keepUntil, d.id`,
    { day },
  )
}

/** Rows that only point at a document and go with it. What else names one is a proof of its own and keeps it. */
export const links = ['portalShares', 'portalAttachments', 'portalRequestFiles', 'taxFieldDocuments', 'legalDocuments']
export function proofs(db: Db): Set<number> {
  const columns = db.all<{ table: string; column: string }>(
    `SELECT m.name AS "table", f."from" AS "column" FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f WHERE m.type = 'table' AND f."table" = 'documents' AND f.on_delete NOT IN ('CASCADE', 'SET NULL') AND m.name NOT IN ('employeeDocuments', ${links.map((l) => `'${l}'`).join(', ')})`,
  )
  return new Set(columns.flatMap((c) => db.all<{ id: number }>(`SELECT DISTINCT "${c.column}" AS id FROM "${c.table}" WHERE "${c.column}" IS NOT NULL`).map((r) => r.id)))
}

/** Why a document must not go, whoever wants it to. */
export function barred(p: Paper, proof: Set<number>): string | null {
  if (p.clientHold) return 'Löschsperre des Mandanten'
  if (p.hold) return 'Löschsperre am Dokument'
  if (p.personnel) return 'Personalakte, hat ihren eigenen Löschlauf'
  if (p.status === 'approval' || p.running || p.lockedBy || p.readState === 'waiting') return 'noch in Bearbeitung'
  if (proof.has(p.id)) return 'gehört als Nachweis zu einem anderen Vorgang'
  return null
}

/**
 * What a person has to look at first. § 147 Abs. 3 Satz 5 AO: the period goes on while a document matters for a tax whose own period
 * (four years after the return, § 169 Abs. 2, § 170 Abs. 2 AO) still runs.
 */
export function doubts(db: Db, day = today()): (p: Paper) => string | null {
  const key = (clientId: number, y: number) => `${clientId}:${y}`
  const disputed = new Set(db.all<{ clientId: number; year: number }>("SELECT DISTINCT clientId, year FROM taxAssessments WHERE status = 'objection' OR suspended = 1").map((r) => key(r.clientId, r.year)))
  const running = new Map(
    db.all<{ clientId: number; year: number; filed: string }>('SELECT clientId, year, MAX(filed) AS filed FROM (SELECT clientId, year, kind, MIN(filedAt) AS filed FROM taxReturns WHERE filedAt IS NOT NULL GROUP BY clientId, year, kind) GROUP BY clientId, year')
      .map((r) => [key(r.clientId, r.year), makeDate(Math.min(year(r.filed), r.year + 3) + 4, 12, 31)]),
  )
  const audits = db.all<{ clientId: number; start: string; end: string }>('SELECT clientId, start, "end" FROM exchangeAuditors WHERE endedAt IS NULL AND validUntil >= ?', [day])
  return (p) => {
    const y = year(p.date)
    const until = running.get(key(p.clientId, y))
    if (disputed.has(key(p.clientId, y))) return `Zu ${y} ist noch ein Steuerbescheid offen.`
    if (audits.some((a) => a.clientId === p.clientId && p.date >= a.start && p.date <= a.end)) return 'Für diese Zeit läuft eine Prüfung.'
    if (until && until >= day) return `Die Festsetzungsfrist für ${y} läuft bis ${formatDate(until)}.`
    if (p.kind === 'contract') return 'Vertrag: Läuft er noch, beginnt die Frist erst mit seinem Ende.'
    if (p.asset) return 'Das Anlagegut steht noch im Verzeichnis.'
    return null
  }
}

/** Documents this person could put on a list now. */
export function due(c: Ctx, day = today()): { count: number; bytes: number } {
  const [sight, clients] = [sightAllSql(c), deletable(c)]
  if (!sight || !clients) return { count: 0, bytes: 0 }
  return c.db.one<{ count: number; bytes: number }>(
    `SELECT COUNT(*) AS count, COALESCE(SUM(d.size), 0) AS bytes FROM documents d JOIN clients m ON m.id = d.clientId WHERE d.keepUntil < ? AND d.clientId IN (${clients}) AND ${sight} AND d.hold IS NULL AND COALESCE(${jsonAt('m.settings', '$.privacy.hold', "'nicht lesbar'")}, '') = ''
       AND NOT EXISTS (SELECT 1 FROM employeeDocuments p WHERE p.documentId = d.id) AND d.id NOT IN (SELECT i.documentId FROM documentDisposalItems i JOIN documentDisposals r ON r.id = i.disposalId WHERE r.status IN ('draft','waiting','released'))`,
    [day],
  )!
}
