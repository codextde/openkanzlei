import { z } from 'zod'
import { addMonths, formatDate, today } from '../../../core/dates.ts'
import { type Audit, isDue, type Kept, keptUntil, type Rule } from '../../../core/hr/retention.ts'
import personal from '../../../data/personal.json' with { type: 'json' }
import type { Db } from '../../db.ts'
import { AppError, type Client, client, type User, zDate, zId } from '../../module.ts'
import { plainTable, reportPdf } from '../../pdf.ts'
import { berlinDay } from '../../rows.ts'
import { clientSetting, saveClientSetting } from '../clients/index.ts'
import { eraseDocument, forgetBytes } from '../files/service.ts'
import { employees } from '../payroll/service.ts'
import { closedTo, fileFolders, logAccess } from './files.ts'
import { fullName } from './people.ts'

type Folder = (typeof fileFolders)[number]
const defaults = personal.aufbewahrung.ablagen as Record<Folder, Rule & { min: number; basis: string }>
export interface Setting {
  /** Periods the client has changed. */
  rules: Partial<Record<Folder, { from: Rule['from']; years: number }>>
  audit: Audit | null
}
const settingOf = (c: Client): Setting => clientSetting<Setting>(c, 'hrRetention', { rules: {}, audit: null })
export const rulesOf = (c: Client) => {
  const { rules } = settingOf(c)
  return fileFolders.map((folder) => ({ folder, ...defaults[folder], ...rules[folder] }))
}

interface PaperRow {
  id: number
  employeeId: number
  folder: string
  title: string
  date: string
  deletedAt: string | null
  proposedAt: string | null
  proposedBy: number | null
  proposedName: string | null
  holdUntil: string | null
  holdReason: string | null
  /** Reason of a hold set in the archive, on this document or the whole client. Nobody deletes while it lasts. */
  lock: string | null
}
export interface Paper extends Omit<PaperRow, 'folder' | 'deletedAt'>, Kept {
  folder: Folder
  name: string
  number: number
  left: string | null
  /** In the bin already, but the file is still there. */
  binned: boolean
  state: 'due' | 'proposed' | 'held' | 'locked' | 'later'
}
/** Reason why nothing of this client may be deleted at the moment. */
export const clientHold = (c: Client): string => clientSetting<{ hold: string }>(c, 'privacy', { hold: '' }).hold

/** Every paper of every personnel file with the end of its period, also those in the bin; without what this person may not see. */
export function papers(db: Db, c: Client, userId: number): Paper[] {
  const closed = closedTo(db, c.id, userId)
  const lock = clientHold(c) || null
  const rules = new Map(rulesOf(c).map((r) => [r.folder, r]))
  const { audit } = settingOf(c)
  const people = new Map(employees(db, c.id, { who: 'all' }).map((e) => [e.id, e]))
  return db
    .all<PaperRow>(
      `SELECT d.id, e.employeeId, e.folder, COALESCE(d.title, d.name) AS title, COALESCE(d.date, ${berlinDay('d.createdAt')}) AS date, d.deletedAt, s.proposedAt, s.proposedBy, s.proposedName, s.holdUntil, s.holdReason, d.hold AS lock
       FROM employeeDocuments e JOIN documents d ON d.id = e.documentId LEFT JOIN hrPaperStates s ON s.documentId = d.id WHERE e.clientId = ?`,
      [c.id],
    )
    .flatMap(({ deletedAt, ...row }) => {
      const e = people.get(row.employeeId)
      if (!e || closed.has(row.id)) return []
      const folder = (rules.has(row.folder as Folder) ? row.folder : 'Sonstiges') as Folder
      const left = e.end && e.end < today() ? e.end : null
      const kept = keptUntil(rules.get(folder)!, row.date, left, audit)
      const held = row.holdUntil !== null && row.holdUntil >= today()
      const state = !isDue(kept) ? 'later' : (row.lock ?? lock) ? 'locked' : held ? 'held' : row.proposedAt ? 'proposed' : 'due'
      return [{ ...row, ...kept, lock: row.lock ?? lock, folder, name: fullName(e), number: e.number, left, binned: deletedAt !== null, state } as const]
    })
    .sort((a, b) => (a.until ?? '9999').localeCompare(b.until ?? '9999') || a.name.localeCompare(b.name, 'de'))
}

function pick(db: Db, c: Client, userId: number, ids: number[], state: Paper['state'][]): Paper[] {
  const all = new Map(papers(db, c, userId).map((p) => [p.id, p]))
  return [...new Set(ids)].map((id) => {
    const p = all.get(id)
    if (!p) throw new AppError('Dieses Dokument gibt es nicht.', undefined, 404)
    if (!state.includes(p.state)) throw new AppError(p.state === 'later' ? `${p.title}: Die Aufbewahrungsfrist läuft noch${p.until ? ` bis ${formatDate(p.until)}` : ''}.` : p.state === 'locked' ? `${p.title}: Es gilt eine Löschsperre: ${p.lock}` : p.state === 'held' ? `${p.title} wird bis ${formatDate(p.holdUntil!)} aufgehoben: ${p.holdReason}` : p.state === 'due' ? `${p.title} ist noch nicht zum Löschen vorgeschlagen.` : `${p.title} ist schon vorgeschlagen.`)
    return p
  })
}
const mark = (db: Db, clientId: number, id: number, row: { proposedAt: string | null; proposedBy: number | null; proposedName: string | null; holdUntil: string | null; holdReason: string | null }) =>
  db.run(
    `INSERT INTO hrPaperStates (documentId, clientId, proposedAt, proposedBy, proposedName, holdUntil, holdReason) VALUES ($id, $clientId, $proposedAt, $proposedBy, $proposedName, $holdUntil, $holdReason)
     ON CONFLICT (documentId) DO UPDATE SET proposedAt = $proposedAt, proposedBy = $proposedBy, proposedName = $proposedName, holdUntil = $holdUntil, holdReason = $holdReason`,
    { id, clientId, ...row },
  )
const clear = { proposedAt: null, proposedBy: null, proposedName: null, holdUntil: null, holdReason: null }

export function proposePapers(db: Db, c: Client, ids: number[], user: Pick<User, 'id' | 'name'>): void {
  for (const p of pick(db, c, user.id, ids, ['due'])) {
    mark(db, c.id, p.id, { ...clear, proposedAt: new Date().toISOString(), proposedBy: user.id, proposedName: user.name })
    logAccess(db, c.id, p.employeeId, user, 'Zum Löschen vorgeschlagen', { id: p.id, title: p.title, name: p.title })
  }
}
export const logDeletion = (db: Db, row: { clientId: number; kind: 'paper' | 'applicant'; folder: string; number?: number; date?: string; until?: string | null; basis: string; files: number; proposedBy?: number | null; proposedName?: string | null; approvedBy: number | null; approvedName: string }): number =>
  db.insert('hrDeletions', { ...row, at: new Date().toISOString() })

const mine = ['hrAbsences', 'hrSheets', 'hrTrips', 'hrExpenses']
/** The second person confirms: papers, their files and their titles go, the proof stays without a name. */
export function erasePapers(db: Db, c: Client, ids: number[], user: Pick<User, 'id' | 'name'>): number {
  const basis = new Map(rulesOf(c).map((r) => [r.folder, r.basis]))
  const list = pick(db, c, user.id, ids, ['proposed'])
  const own = list.find((p) => p.proposedBy === user.id)
  if (own) throw new AppError(`${own.title} haben Sie selbst vorgeschlagen. Freigeben muss eine zweite Person.`)
  const files: string[] = []
  db.tx(() => {
    for (const p of list) {
      if (db.value("SELECT 1 FROM documents d WHERE d.id = $id AND (d.lockedBy IS NOT NULL OR EXISTS (SELECT 1 FROM documentRuns r WHERE r.documentId = d.id AND r.status = 'open'))", { id: p.id })) throw new AppError(`${p.title} ist im Archiv noch in Bearbeitung.`)
      if (db.value('SELECT 1 FROM documentEntries WHERE documentId = ? LIMIT 1', [p.id])) throw new AppError(`${p.title} hängt an einer Buchung und muss bleiben (§ 147 AO).`)
      for (const table of mine) db.run(`UPDATE ${table} SET documentId = NULL WHERE documentId = ? AND clientId = ?`, [p.id, c.id])
      db.run('DELETE FROM employeeDocuments WHERE documentId = ? AND clientId = ?', [p.id, c.id])
      db.run("UPDATE hrFileAccess SET name = 'Gelöschtes Dokument' WHERE documentId = ? AND clientId = ?", [p.id, c.id])
      try {
        const gone = eraseDocument(db, p.id)
        files.push(...gone)
        logDeletion(db, { clientId: c.id, kind: 'paper', folder: p.folder, number: p.number, date: p.date, until: p.until, basis: basis.get(p.folder)!, files: gone.length, proposedBy: p.proposedBy, proposedName: p.proposedName, approvedBy: user.id, approvedName: user.name })
      } catch (e) {
        if (String(e).includes('FOREIGN KEY')) throw new AppError(`${p.title} hängt noch an einer Nachricht oder Freigabe im Portal.`)
        throw e
      }
    }
  })
  forgetBytes(db, files)
  return list.length
}

export interface Deletion {
  id: number
  at: string
  kind: 'paper' | 'applicant'
  folder: string
  number: number | null
  date: string | null
  until: string | null
  basis: string
  proposedName: string | null
  approvedName: string
}
export const deletions = (db: Db, clientId: number): Deletion[] => db.all<Deletion>('SELECT id, at, kind, folder, number, date, until, basis, proposedName, approvedName FROM hrDeletions WHERE clientId = ? ORDER BY id DESC LIMIT 2000', [clientId])

export function deletionsPdf(db: Db, c: Client): Promise<Uint8Array> {
  const th = (text: string) => ({ text, style: 'th' })
  return reportPdf(db, c, {
    title: 'Löschprotokoll Personal', subtitle: 'Gelöschte Unterlagen, ohne Namen und Inhalte',
    content: [
      { layout: plainTable, table: { headerRows: 1, widths: [52, '*', 40, 52, 52, 84, 84], body: [[th('Gelöscht am'), th('Unterlage'), th('Pers.-Nr.'), th('Datum'), th('Frist bis'), th('Vorgeschlagen'), th('Freigegeben')], ...deletions(db, c.id).map((d) => [formatDate(d.at), { stack: [d.folder, { text: d.basis, style: 'muted', fontSize: 7.5 }] }, d.number ? String(d.number) : '', formatDate(d.date), formatDate(d.until), d.proposedName ?? '', d.approvedName])] } },
      { text: 'Die Dateien sind aus dem Archiv entfernt. In älteren Sicherungen stehen sie, bis diese nach Plan gelöscht werden.', style: 'muted', margin: [0, 12, 0, 0] },
    ],
  })
}

const zIds = z.array(zId).min(1).max(1000)
export const retentionApi = {
  retention: client('lohn:read', {}, (c) => {
    const all = papers(c.db, c.client, c.user.id)
    const soon = addMonths(today(), 12)
    return {
      rules: rulesOf(c.client), audit: settingOf(c.client).audit, userId: c.user.id, hold: clientHold(c.client), mayErase: c.can('lohn:commit', c.clientId),
      now: all.filter((p) => p.state !== 'later'),
      later: all.filter((p) => p.state === 'later' && (p.left || (p.until && p.until <= soon))),
      log: deletions(c.db, c.clientId),
    }
  }),
  saveRetention: client('lohn:write', { rules: z.record(z.enum(fileFolders), z.object({ from: z.enum(['leaving', 'date']), years: z.number().int().min(0).max(30) })), audit: z.object({ on: zDate, until: zDate }).nullable() }, (c, i) => {
    for (const [folder, r] of Object.entries(i.rules) as [Folder, { years: number }][]) if (r.years < defaults[folder].min) throw new AppError(`${folder}: mindestens ${defaults[folder].min} Jahre. ${defaults[folder].basis}`, folder)
    if (i.audit && (i.audit.on > today() || i.audit.until > i.audit.on)) throw new AppError('Der geprüfte Zeitraum endet vor dem Tag der Prüfung.', 'until')
    const changed = Object.fromEntries((Object.entries(i.rules) as [Folder, Rule][]).filter(([f, r]) => r.from !== defaults[f].from || r.years !== defaults[f].years))
    saveClientSetting(c.db, c.clientId, 'hrRetention', { rules: changed, audit: i.audit })
    c.audit('setting', 'personnelFile', c.clientId, { rules: changed, audit: i.audit })
    return true
  }),
  proposeErasure: client('lohn:write', { ids: zIds }, (c, i) => {
    proposePapers(c.db, c.client, i.ids, c.user)
    return i.ids.length
  }),
  withdrawErasure: client('lohn:write', { ids: zIds }, (c, i) => {
    for (const p of pick(c.db, c.client, c.user.id, i.ids, ['proposed'])) mark(c.db, c.clientId, p.id, clear)
    return i.ids.length
  }),
  /** Needed for longer, for example in a lawsuit (Art. 17 Abs. 3 DSGVO). Without a day the hold ends. */
  holdPapers: client('lohn:write', { ids: zIds, until: zDate.nullable(), reason: z.string().trim().max(200).default('') }, (c, i) => {
    if (i.until && i.until <= today()) throw new AppError('Bitte einen Tag in der Zukunft wählen.', 'until')
    if (i.until && i.reason.length < 5) throw new AppError('Bitte den Grund angeben.', 'reason')
    for (const p of pick(c.db, c.client, c.user.id, i.ids, ['due', 'proposed', 'held'])) {
      mark(c.db, c.clientId, p.id, { ...clear, holdUntil: i.until, holdReason: i.until ? i.reason : null })
      logAccess(c.db, c.clientId, p.employeeId, c.user, i.until ? `Aufheben bis ${formatDate(i.until)}` : 'Aufheben beendet', { id: p.id, title: p.title, name: p.title })
    }
    return i.ids.length
  }),
  erase: client('lohn:commit', { ids: zIds }, (c, i) => erasePapers(c.db, c.client, i.ids, c.user)),
}
