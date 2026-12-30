import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { blanksOf, type QualityGroup, standardChapters } from '../../../core/practice/quality.ts'
import { atSite, isChief } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Ctx, fileResponse, firm, type RouteCtx, zId } from '../../module.ts'
import { notify } from '../portal/service.ts'
import { getSetting, setSetting } from '../system/settings.ts'
import { firmPaper } from './pdf.ts'
import { procedures } from './procedures.ts'
import { addRisks } from './qualityRisks.ts'
import { inOffice, mustLeadFirm } from './rights.ts'

export const manualSchema = `
  CREATE TABLE qmChapters (
    id INTEGER PRIMARY KEY, key TEXT NOT NULL, version INTEGER NOT NULL, position INTEGER NOT NULL, part TEXT NOT NULL CHECK (part IN ('office','audit')), title TEXT NOT NULL, law TEXT NOT NULL DEFAULT '', text TEXT NOT NULL, procedures TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','replaced','retired')), reason TEXT, createdAt TEXT NOT NULL, createdBy INTEGER, approvedAt TEXT, approvedBy INTEGER, UNIQUE (key, version));
  CREATE UNIQUE INDEX qmChaptersOneDraft ON qmChapters(key) WHERE status = 'draft';
  CREATE TABLE qmReads (chapterId INTEGER NOT NULL REFERENCES qmChapters(id) ON DELETE CASCADE, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, at TEXT NOT NULL, PRIMARY KEY (chapterId, userId));
  CREATE TRIGGER qmChaptersNoChange BEFORE UPDATE OF title, text, law, procedures, version, key ON qmChapters WHEN OLD.status <> 'draft' BEGIN SELECT RAISE(ABORT, 'Diese Fassung ist freigegeben. Bitte eine neue anlegen.'); END;
  CREATE TRIGGER qmChaptersNoDelete BEFORE DELETE ON qmChapters WHEN OLD.status <> 'draft' BEGIN SELECT RAISE(ABORT, 'Eine freigegebene Fassung bleibt erhalten.'); END;`

interface ChapterRow {
  id: number
  key: string
  version: number
  position: number
  part: QualityGroup
  title: string
  law: string
  text: string
  procedures: string
  /** Only one version of a chapter is in force, and at most one is being written. */
  status: 'draft' | 'approved' | 'replaced' | 'retired'
  reason: string | null
  createdAt: string
  createdBy: number | null
  approvedAt: string | null
  approvedBy: number | null
}
export interface QualitySettings {
  /** The firm carries out statutory audits. */
  audit: boolean
}
export const qualitySettings = (db: Db): QualitySettings => ({ audit: false, ...getSetting<Partial<QualitySettings>>(db, 'practice.quality', {}) })

const staff = ({ db, user }: Pick<Ctx, 'db' | 'user'>) => db.all<{ id: number; name: string }>(`SELECT id, name FROM users WHERE kind = 'staff' AND active = 1 AND ${atSite(user)} ORDER BY name`)
const load = (db: Db, id: number): ChapterRow => {
  const row = db.one<ChapterRow>('SELECT * FROM qmChapters WHERE id = ?', [id])
  if (!row) throw new AppError('Dieses Kapitel gibt es nicht.', undefined, 404)
  return row
}
/** Puts our texts there as drafts, without touching what exists. */
export function addStandards(db: Db, part: QualityGroup, userId: number | null): number {
  let added = 0
  standardChapters.forEach((s, position) => {
    if (s.group !== part || db.value('SELECT id FROM qmChapters WHERE key = ?', [s.key])) return
    db.insert('qmChapters', { key: s.key, version: 1, position, part, title: s.title, law: s.law, text: s.text, procedures: JSON.stringify(s.procedures), createdAt: new Date().toISOString(), createdBy: userId })
    added++
  })
  return added
}
/** Chapters in force that somebody has not read yet, and who. */
export const unread = (db: Db) =>
  db.all<{ id: number; userId: number; name: string }>("SELECT c.id, u.id AS userId, u.name FROM qmChapters c JOIN users u ON u.kind = 'staff' AND u.active = 1 WHERE c.status = 'approved' AND NOT EXISTS (SELECT 1 FROM qmReads WHERE chapterId = c.id AND userId = u.id) ORDER BY u.name")

export const manualApi = {
  manual: firm('kanzlei:read', {}, (c) => {
    const rows = c.db.all<ChapterRow & { by: string | null }>("SELECT c.*, u.name AS by FROM qmChapters c LEFT JOIN users u ON u.id = c.approvedBy ORDER BY c.position, c.id")
    const known = new Set(staff(c).map((u) => u.id))
    const missing = Map.groupBy(unread(c.db).filter((r) => known.has(r.userId)), (r) => r.id)
    const names = new Map(procedures(c.db).map((p) => [p.key, p.name]))
    const view = (r: (typeof rows)[number]) => ({ ...r, procedures: json<string[]>(r.procedures, []).flatMap((key) => (names.has(key) ? [{ key, name: names.get(key)! }] : [])), blanks: blanksOf(r.text) })
    return {
      settings: qualitySettings(c.db), people: staff(c).length, procedures: [...names].map(([key, name]) => ({ key, name })),
      chapters: [...Map.groupBy(rows, (r) => r.key).values()].map((versions) => {
        const current = versions.find((v) => v.status === 'approved')
        const draft = versions.find((v) => v.status === 'draft')
        const open = current ? (missing.get(current.id) ?? []) : []
        return { key: versions[0]!.key, part: versions[0]!.part, position: versions[0]!.position, retired: !current && !draft, current: current ? view(current) : null, draft: draft && isChief(c.user) ? view(draft) : null, unread: open.map((r) => r.name), mine: open.some((r) => r.userId === c.user.id), older: versions.filter((v) => v.status === 'replaced' || v.status === 'retired').sort((a, b) => b.version - a.version).map(({ id, version, approvedAt, by, text, title, reason }) => ({ id, version, approvedAt, by, text, title, reason })) }
      }).sort((a, b) => a.position - b.position),
    }
  }),
  /** The first draft of the whole manual, or the part on audits added later. */
  startManual: firm('kanzlei:write', { audit: z.boolean() }, (c, i) => {
    mustLeadFirm(c)
    setSetting(c.db, 'practice.quality', { audit: i.audit } satisfies QualitySettings)
    const added = addStandards(c.db, 'office', c.user.id) + (i.audit ? addStandards(c.db, 'audit', c.user.id) : 0)
    if (i.audit) addRisks(c.db, c.user.id)
    c.audit('start', 'qmManual', null, { ...i, added })
    return { added }
  }),
  saveChapter: firm('kanzlei:write', { id: zId.optional(), part: z.enum(['office', 'audit']), title: z.string().trim().min(3, 'Titel fehlt').max(120), law: z.string().trim().max(200), text: z.string().trim().min(20, 'Bitte die Regeln beschreiben').max(20_000), procedures: z.array(z.string().max(60)).max(20), reason: z.string().trim().max(300).nullable().optional() }, (c, { id, procedures: linked, ...i }) => {
    mustLeadFirm(c)
    const row = { ...i, procedures: JSON.stringify(linked) }
    const now = new Date().toISOString()
    const before = id ? load(c.db, id) : null
    if (before?.status === 'draft') c.db.update('qmChapters', before.id, { ...row, part: before.part })
    else if (before) {
      // A chapter in force stays in force until the new version is approved.
      if (c.db.value("SELECT id FROM qmChapters WHERE key = ? AND status = 'draft'", [before.key])) throw new AppError('Zu diesem Kapitel gibt es schon einen Entwurf.')
      const version = (c.db.value<number>('SELECT MAX(version) FROM qmChapters WHERE key = ?', [before.key]) ?? 0) + 1
      id = c.db.insert('qmChapters', { ...row, part: before.part, key: before.key, version, position: before.position, createdAt: now, createdBy: c.user.id })
    } else id = c.db.insert('qmChapters', { ...row, key: `own-${crypto.randomUUID().slice(0, 8)}`, version: 1, position: (c.db.value<number>('SELECT MAX(position) FROM qmChapters') ?? 0) + 1, createdAt: now, createdBy: c.user.id })
    c.audit('save', 'qmChapter', id!, { title: i.title })
    return { id: id! }
  }),
  removeChapter: firm('kanzlei:write', { id: zId }, (c, i) => {
    mustLeadFirm(c)
    const row = load(c.db, i.id)
    c.audit(row.status === 'draft' ? 'delete' : 'retire', 'qmChapter', i.id)
    if (row.status === 'draft') return c.db.remove('qmChapters', i.id) > 0
    c.db.update('qmChapters', i.id, { status: 'retired' })
    return true
  }),
  /** In force from now on; everybody reads and confirms it (§ 55b Abs. 1 Satz 3 WPO for audit firms, good practice for all). */
  approveChapters: firm('kanzlei:write', { ids: z.array(zId).min(1).max(100) }, (c, i) => {
    mustLeadFirm(c)
    const now = new Date().toISOString()
    for (const id of i.ids) {
      const row = load(c.db, id)
      if (row.status !== 'draft') throw new AppError(`„${row.title}“ ist schon freigegeben.`)
      const [blank] = blanksOf(row.text)
      if (blank) throw new AppError(`In „${row.title}“ ist noch etwas auszufüllen: ${blank}`)
      c.db.run("UPDATE qmChapters SET status = 'replaced' WHERE key = ? AND status = 'approved'", [row.key])
      c.db.update('qmChapters', id, { status: 'approved', approvedAt: now, approvedBy: c.user.id })
      c.db.insert('qmReads', { chapterId: id, userId: c.user.id, at: now })
      c.audit('approve', 'qmChapter', id, { version: row.version })
    }
    const title = i.ids.length === 1 ? `Handbuch: „${load(c.db, i.ids[0]!).title}“ bitte lesen` : `Handbuch: ${i.ids.length} Kapitel bitte lesen`
    for (const person of staff(c)) notify(c.db, { userId: person.id, title, href: '/aufgaben?ansicht=handbuch', except: c.user.id })
    return true
  }),
  confirmChapter: firm('kanzlei:read', { ids: z.array(zId).min(1).max(100) }, (c, i) => {
    for (const id of i.ids) {
      if (load(c.db, id).status !== 'approved') throw new AppError('Diese Fassung gilt nicht mehr.')
      c.db.run('INSERT OR IGNORE INTO qmReads (chapterId, userId, at) VALUES (?, ?, ?)', [id, c.user.id, new Date().toISOString()])
    }
    c.audit('read', 'qmChapter', null, { ids: i.ids })
    return true
  }),
}

/** The manual in force, for the shelf or the chamber. */
async function manualPdf(c: RouteCtx): Promise<Response> {
  inOffice(c)
  const rows = c.db.all<ChapterRow & { by: string | null }>("SELECT c.*, u.name AS by FROM qmChapters c LEFT JOIN users u ON u.id = c.approvedBy WHERE c.status = 'approved' ORDER BY c.part = 'audit', c.position")
  if (!rows.length) throw new AppError('Es ist noch kein Kapitel freigegeben.')
  const names = new Map(procedures(c.db).map((p) => [p.key, p]))
  const content = rows.flatMap((r, n): Content[] => [
    { text: `${n + 1}. ${r.title}`, fontSize: 12, bold: true, margin: [0, n ? 14 : 0, 0, 2], headlineLevel: 1 },
    { text: [`Fassung ${r.version}, freigegeben am ${formatDate(r.approvedAt!.slice(0, 10))}${r.by ? ` von ${r.by}` : ''}`, r.law].filter(Boolean).join('. '), style: 'muted', fontSize: 8, margin: [0, 0, 0, 5] },
    ...r.text.split(/\n{2,}/).map((text): Content => ({ text, margin: [0, 0, 0, 6] })),
    ...json<string[]>(r.procedures, []).flatMap((key): Content[] => {
      const p = names.get(key)
      return p ? [{ text: `Ablauf ${p.name}`, bold: true, margin: [0, 4, 0, 2] }, { ol: [...new Set(p.steps.map((s) => s.title))], fontSize: 8.5, margin: [0, 0, 0, 6] }] : []
    }),
  ])
  const pdf = await firmPaper(c.db, { title: 'Handbuch der Kanzlei', subtitle: `Regeln zur Sicherung der Qualität, ${rows.length} Kapitel`, content })
  return fileResponse(pdf, `Handbuch ${today()}.pdf`, 'application/pdf', true)
}
export const manualRoutes = { 'GET /practice/manual': manualPdf }
