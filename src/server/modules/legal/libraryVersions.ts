import { addDays, type IsoDate, isDate, today } from '../../../core/dates.ts'
import { type LawNorm, normPath } from '../../../core/legal/library/law.ts'
import type { WorkKind } from '../../../core/legal/library/paper.ts'
import { beginning, type Change, changesBetween, overlaps, type Span, spanText, versionAt } from '../../../core/legal/library/versions.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import { AppError } from '../../module.ts'

/** A law, a decree or a letter. A letter without a version is a notice from the ministry's list. */
export interface LawRow {
  id: number
  /** Our address; for federal laws the folder at gesetze-im-internet.de. */
  slug: string
  abbr: string
  title: string
  kind: WorkKind
  issuer: string
  fileNumber: string
  /** Day the law was signed, date of the letter */
  issued: string | null
  state: string
  pending: string
  modified: string | null
  /** Where the text comes from, for everything that is no federal law */
  url: string
  /** The text has still to be fetched from `url`. */
  wanted: number
  /** Attempts to load it that nobody saw the end of */
  tries: number
  replacedById: number | null
  loadedAt: string | null
  checkedAt: string | null
  error: string | null
  addedBy: number | null
}
export interface VersionRow {
  id: number
  lawId: number
  validFrom: string | null
  validTo: string | null
  /** 0: the text was seen on the first day, it may be older. */
  known: 0 | 1
  state: string
  source: 'site' | 'link' | 'file'
  fileName: string | null
  loadedAt: string
  loadedBy: number | null
}
export interface NormRow {
  id: number
  lawId: number
  versionId: number
  position: number
  key: string
  path: string
  title: string
  section: string
  text: string
}
export const pendingOf = (row: Pick<LawRow, 'pending'>): string[] => json<string[]>(row.pending, [])
/** From the oldest to the one in force. */
export const versionsOf = (db: Db, lawId: number) => db.all<VersionRow>("SELECT * FROM lawVersions WHERE lawId = ? ORDER BY COALESCE(validFrom, validTo, ''), id", [lawId])
export const normsOf = (db: Db, versionId: number) => db.all<NormRow>('SELECT * FROM lawNorms WHERE versionId = ? ORDER BY position', [versionId])
export const spanOf = (v: Pick<VersionRow, 'validFrom' | 'validTo' | 'known'>): string => spanText({ ...v, known: v.known === 1 })

/** Versions in which a place reads differently from the version before; with an empty path every version after the first. */
export function changedVersions(db: Db, lawId: number, path: string): VersionRow[] {
  const all = versionsOf(db, lawId)
  const texts = new Map(path ? db.all<Pick<NormRow, 'versionId' | 'title' | 'text'>>('SELECT versionId, title, text FROM lawNorms WHERE lawId = ? AND path = ?', [lawId, path]).map((n) => [n.versionId, `${n.title}\n${n.text}`]) : [])
  return all.filter((v, n) => n > 0 && (!path || texts.get(v.id) !== texts.get(all[n - 1]!.id)))
}
/** The version of each work that counts on a day; `sure` is false when the firm has none for it and the nearest stands in. */
export function versionsAt(db: Db, day: IsoDate = today()): Map<number, { version: VersionRow; sure: boolean }> {
  const byLaw = Map.groupBy(db.all<VersionRow>('SELECT * FROM lawVersions'), (v) => v.lawId)
  return new Map([...byLaw].map(([lawId, list]) => [lawId, versionAt(list, day)!]))
}

/** Fits a span between those that are there: the version before ends the day before, an open end reaches to the next one. */
function settle(others: VersionRow[], span: Span): Span & { closes: VersionRow[] } {
  const { validFrom, validTo } = span
  if (validFrom && validTo && validFrom > validTo) throw new AppError('Der letzte Tag liegt vor dem ersten.', 'validTo')
  const starts = others.map((v) => v.validFrom).filter((d) => d !== null).sort()
  const next = validFrom ? starts.find((d) => d > validFrom) : starts[0]
  if (!validFrom && !validTo && others.length && !next) throw new AppError('Bitte angeben, bis wann diese Fassung galt.', 'validTo')
  const to = validTo ?? (next ? addDays(next, -1) : null)
  const closes = validFrom ? others.filter((v) => v.validTo === null && (v.validFrom ?? '') < validFrom) : []
  const clash = others.find((v) => !closes.includes(v) && overlaps(v, { validFrom, validTo: to }))
  if (clash) throw new AppError(`Der Zeitraum überschneidet sich mit der Fassung ${spanOf(clash)}.`, 'validFrom')
  return { validFrom, validTo: to, closes }
}
const close = (db: Db, rows: VersionRow[], from: IsoDate) => rows.forEach((v) => db.update('lawVersions', v.id, { validTo: addDays(from, -1) }))

export interface NewVersion extends Span {
  norms: LawNorm[]
  known: boolean
  state: string
  source: VersionRow['source']
  fileName?: string | null
  userId: number | null
}
/** Keeps a text beside those that are there. `changes` is what differs from the version before; null when this one is not the newest or the first. */
export function saveVersion(db: Db, lawId: number, v: NewVersion): { id: number; changes: Change[] | null } {
  const others = versionsOf(db, lawId)
  const { validFrom, validTo, closes } = settle(others, v)
  if (validFrom) close(db, closes, validFrom)
  const id = db.insert('lawVersions', { lawId, validFrom, validTo, known: v.known ? 1 : 0, state: v.state, source: v.source, fileName: v.fileName ?? null, loadedAt: new Date().toISOString(), loadedBy: v.userId })
  v.norms.forEach((n, position) => db.insert('lawNorms', { lawId, versionId: id, position, path: normPath(n.key), key: n.key, title: n.title, section: n.section, text: n.text }))
  const newest = versionsOf(db, lawId).at(-1)!.id === id
  return { id, changes: newest && others.length ? changesBetween(normsOf(db, others.at(-1)!.id), normsOf(db, id)) : null }
}
export function moveVersion(db: Db, id: number, i: Span & { state: string }): void {
  const row = db.one<VersionRow>('SELECT * FROM lawVersions WHERE id = ?', [id])
  if (!row) throw new AppError('Diese Fassung gibt es nicht.', undefined, 404)
  const { validFrom, validTo, closes } = settle(versionsOf(db, row.lawId).filter((v) => v.id !== id), i)
  if (validFrom) close(db, closes, validFrom)
  db.update('lawVersions', id, { validFrom, validTo, state: i.state, known: validFrom && (validFrom !== row.validFrom || row.known) ? 1 : 0 })
}

/** A text fetched again: the same as before, or a new version from the day the change began. */
export function followSource(db: Db, law: LawRow, fresh: { norms: LawNorm[]; state: string; pending: readonly string[]; stand?: IsoDate | null }, source: 'site' | 'link'): Change[] | null {
  const versions = versionsOf(db, law.id)
  const last = versions.at(-1)
  const same = last && (last.validTo === null || last.validTo >= today()) && !changesBetween(normsOf(db, last.id), fresh.norms.map((n) => ({ ...n, path: normPath(n.key) }))).length
  if (same) {
    db.update('lawVersions', last.id, { state: fresh.state })
    return []
  }
  let start = last ? beginning(pendingOf(law), fresh, today()) : { from: today(), until: '', known: false }
  if (fresh.stand && isDate(fresh.stand) && fresh.stand <= today() && fresh.stand > (last?.validFrom ?? '')) start = { from: fresh.stand, until: addDays(fresh.stand, -1), known: true }
  if (last && !last.validTo) {
    // The change began before the day we first saw the old text: since when that one applied nobody here knows.
    if (last.validFrom && start.until < last.validFrom && versions.length === 1) db.update('lawVersions', last.id, { validFrom: null, validTo: start.until, known: 0 })
    else {
      if (last.validFrom && start.until < last.validFrom) start = { from: addDays(last.validFrom, 1), until: last.validFrom, known: false }
      db.update('lawVersions', last.id, { validTo: start.until })
    }
  }
  return saveVersion(db, law.id, { norms: fresh.norms, validFrom: start.from, validTo: null, known: start.known, state: fresh.state, source, userId: null }).changes
}

export interface PlacedNorm extends NormRow {
  abbr: string
  slug: string
  kind: WorkKind
  version: VersionRow
  sure: boolean
}
/** One place of a work as it read on a day. */
export function normAt(db: Db, slug: string, path: string, day: IsoDate = today()): PlacedNorm | null {
  const law = db.one<Pick<LawRow, 'id' | 'abbr' | 'slug' | 'kind'>>('SELECT id, abbr, slug, kind FROM laws WHERE slug = ?', [slug])
  const at = law && versionAt(versionsOf(db, law.id), day)
  const norm = at && db.one<NormRow>('SELECT * FROM lawNorms WHERE versionId = ? AND path = ? ORDER BY position', [at.version.id, path])
  return norm ? { ...norm, abbr: law.abbr, slug: law.slug, kind: law.kind, ...at } : null
}
