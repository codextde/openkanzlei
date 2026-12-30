import { today } from '../../../core/dates.ts'
import { readContents, readLaw } from '../../../core/legal/library/law.ts'
import { readBfhFeed, type Ruling } from '../../../core/legal/library/ruling.ts'
import { unzipLimited, zipBudget } from '../../../core/zip.ts'
import list from '../../../data/recht/gesetze.json'
import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'
import { getPublicLaw } from '../system/outside.ts'
import { getSetting, setSetting } from '../system/settings.ts'
import { followSource, type LawRow } from './libraryVersions.ts'
import { tellWatchers } from './watches.ts'

export type Read = typeof getPublicLaw
export interface RulingRow extends Ruling {
  id: number
  published: string | null
  loadedAt: string
}
export const known = new Map(list.groups.flatMap((g) => g.laws).map(([slug, abbr, title]) => [slug!, { abbr: abbr!, title: title! }]))
export const lawsOf = (db: Db) => db.all<LawRow>('SELECT * FROM laws ORDER BY abbr COLLATE NOCASE')
const now = () => new Date().toISOString()

export function addLaw(db: Db, slug: string, title: string, userId: number | null): number {
  const have = db.value<number>('SELECT id FROM laws WHERE slug = ?', [slug])
  if (have) return have
  const usual = known.get(slug)
  return db.insert('laws', { slug, abbr: usual?.abbr ?? slug.replace(/_.*/, '').toUpperCase(), title: usual?.title ?? title, addedAt: now(), addedBy: userId })
}

/** Loads one law, or finds that the copy we have is still the latest. A changed text becomes a version of its own, the old one stays with its days. */
export async function loadLaw(db: Db, id: number, read: Read = getPublicLaw): Promise<'new' | 'same'> {
  const row = db.one<LawRow>('SELECT * FROM laws WHERE id = ?', [id])
  if (!row) throw new AppError('Dieses Gesetz gibt es nicht.', undefined, 404)
  try {
    const answer = await read(`https://www.gesetze-im-internet.de/${row.slug}/xml.zip`, row.loadedAt ? row.modified : null)
    if (answer.status === 304) {
      db.update('laws', id, { checkedAt: now(), error: null })
      return 'same'
    }
    if (answer.status !== 200) throw new Error(answer.status === 404 ? 'Das Gesetz gibt es dort nicht mehr.' : `Der Server antwortet mit ${answer.status}.`)
    const [file] = unzipLimited(answer.body, { budget: zipBudget(60, 50), accept: (name) => name.endsWith('.xml') })
    if (!file) throw new Error('In der Datei steht kein Gesetz.')
    const law = readLaw(new TextDecoder().decode(file.bytes))
    return db.tx(() => {
      const changes = followSource(db, row, law, 'site')
      const usual = known.get(row.slug)
      db.update('laws', id, { abbr: usual?.abbr ?? law.abbr, title: usual?.title ?? law.title, issued: law.issued || null, state: law.state, pending: JSON.stringify(law.pending), modified: answer.modified, loadedAt: now(), checkedAt: now(), error: null })
      if (changes?.length) tellWatchers(db, id, changes)
      return changes?.length === 0 ? 'same' : 'new'
    })
  } catch (cause) {
    db.update('laws', id, { checkedAt: now(), error: cause instanceof Error ? cause.message.slice(0, 200) : 'Unbekannter Fehler' })
    throw new AppError(`${row.abbr} ließ sich nicht laden. ${cause instanceof Error ? cause.message : ''}`.trim())
  }
}

export interface Feed {
  /** Look for new decisions of the Bundesfinanzhof once a day. */
  bfh: boolean
  checkedAt: string | null
  error: string | null
}
export const feedOf = (db: Db): Feed => ({ bfh: false, checkedAt: null, error: null, ...getSetting<Partial<Feed>>(db, 'legal.rulings', {}) })
export async function loadFeed(db: Db, read: Read = getPublicLaw): Promise<number> {
  try {
    const answer = await read('https://www.bundesfinanzhof.de/de/precedent.rss')
    if (answer.status !== 200) throw new Error(`Der Server antwortet mit ${answer.status}.`)
    const found = readBfhFeed(new TextDecoder().decode(answer.body))
    return db.tx(() => {
      const added = found.filter((r) => !db.value('SELECT id FROM rulings WHERE docNo = ?', [r.docNo]))
      for (const r of added) db.insert('rulings', { ...r, published: r.published || today(), loadedAt: now() })
      setSetting(db, 'legal.rulings', { ...feedOf(db), checkedAt: now(), error: null })
      return added.length
    })
  } catch (cause) {
    setSetting(db, 'legal.rulings', { ...feedOf(db), checkedAt: now(), error: cause instanceof Error ? cause.message.slice(0, 200) : 'Unbekannter Fehler' })
    throw new AppError(`Die Liste des Bundesfinanzhofs ließ sich nicht laden. ${cause instanceof Error ? cause.message : ''}`.trim())
  }
}
/** A decision read from a file; it replaces the bare notice of the same decision. */
export function saveRuling(db: Db, r: Ruling, userId: number | null): { id: number; known: boolean } {
  const have = db.one<{ id: number; text: string }>('SELECT id, text FROM rulings WHERE docNo = ?', [r.docNo])
  const values = { ...r, loadedAt: now(), loadedBy: userId }
  if (have) db.update('rulings', have.id, values)
  return { id: have?.id ?? db.insert('rulings', values), known: Boolean(have?.text) }
}

const week = 7 * 86_400_000
const older = (at: string | null, ms: number) => !at || Date.now() - Date.parse(at) > ms
/** Runs every hour: laws somebody chose and nobody loaded, copies older than a week, the daily look at the BFH. No request without a choice of the firm. */
export async function refreshLibrary(db: Db, read: Read = getPublicLaw, pause = 1000): Promise<void> {
  const due = lawsOf(db).filter((l) => l.kind === 'federal' && older(l.checkedAt, l.error ? week / 7 : week))
  for (const [n, l] of due.entries()) {
    if (n && pause) await Bun.sleep(pause)
    await loadLaw(db, l.id, read).catch(() => undefined)
  }
  const feed = feedOf(db)
  if (feed.bfh && older(feed.checkedAt, week / 7)) await loadFeed(db, read).catch(() => undefined)
}

let contents: { at: number; list: { slug: string; title: string }[] } | null = null
/** All federal laws by title, from the ministry's list of the day. `before` runs when the list has to be fetched. */
export async function lawContents(read: Read = getPublicLaw, before: () => void = () => {}): Promise<{ slug: string; title: string }[]> {
  if (!contents || Date.now() - contents.at > week / 7) {
    before()
    const answer = await read('https://www.gesetze-im-internet.de/gii-toc.xml').catch((cause: unknown) => {
      throw new AppError(`Das Verzeichnis ist nicht erreichbar. ${cause instanceof Error ? cause.message : ''}`.trim())
    })
    if (answer.status !== 200) throw new AppError(`Das Verzeichnis ist nicht erreichbar. Der Server antwortet mit ${answer.status}.`)
    contents = { at: Date.now(), list: readContents(new TextDecoder().decode(answer.body)) }
  }
  return contents.list
}
