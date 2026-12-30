import { formatDate, type IsoDate, today } from '../../../core/dates.ts'
import { lawName, portals } from '../../../core/legal/library/state.ts'
import { bmfList, readBmfList } from '../../../core/legal/library/bmf.ts'
import { normPath } from '../../../core/legal/library/law.ts'
import type { PaperFacts, WorkKind } from '../../../core/legal/library/paper.ts'
import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'
import { readPaper } from '../documents/read/extract.ts'
import type { Paper } from '../documents/read/paper.ts'
import { ReadError } from '../documents/read/types.ts'
import { getDocument, TooSoon } from '../system/outside.ts'
import { getSetting, setSetting } from '../system/settings.ts'
import { followSource, type LawRow, saveVersion } from './libraryVersions.ts'
import { tellWatchers } from './watches.ts'

/** State law, decrees and letters: whatever somebody uploads or names by its address. */
export type PaperKind = Exclude<WorkKind, 'federal'>
export type Get = (address: string, since?: string | null) => ReturnType<typeof getDocument>
const now = () => new Date().toISOString()

/** What the reading thread found in a file, or a sentence for the person who sent it. */
export async function readable<T>(name: string, reading: Promise<T>): Promise<T> {
  try {
    return await reading
  } catch (cause) {
    if (cause instanceof ReadError) throw new AppError(`${name}: ${cause.message}`, 'file')
    console.error('legal.papers', cause instanceof Error ? cause.message : cause)
    throw new AppError(`${name}: ${/password/i.test(String(cause)) ? 'Die PDF-Datei ist mit einem Passwort geschützt.' : 'Die Datei ließ sich nicht lesen.'}`, 'file')
  }
}

/** As long as the form lets a person write them. */
export const longest = { abbr: 60, title: 300, issuer: 80, fileNumber: 80 }
export interface PaperInput {
  kind: PaperKind
  abbr: string
  title: string
  issuer: string
  fileNumber: string
  issued: IsoDate | null
}
const usualNames: [name: string, abbr: string][] = [['Umsatzsteuer-Anwendungserlass', 'UStAE'], ['Anwendungserlass zur Abgabenordnung', 'AEAO'], ['Einkommensteuer-Richtlinien', 'EStR'], ['Lohnsteuer-Richtlinien', 'LStR'], ['Körperschaftsteuer-Richtlinien', 'KStR'], ['Gewerbesteuer-Richtlinien', 'GewStR'], ['Erbschaftsteuer-Richtlinien', 'ErbStR']]
const letterName = (issuer: string, issued: IsoDate | null) => (issuer && issued ? `${issuer.replace('Oberfinanzdirektion', 'OFD').replace('Landesamt für Steuern', 'LfSt').slice(0, longest.abbr - 14).trim()} v. ${formatDate(issued)}` : '')
const portalNamed = (name: string) => portals.find((p) => p.name === name)
/** What nobody typed comes from the head of the text. */
function complete(i: PaperInput, content: Paper, name: string): Omit<PaperInput, 'kind'> {
  const { facts, norms } = content
  const cut = (field: keyof typeof longest, value: string) => value.slice(0, longest[field]).trim()
  const issuer = cut('issuer', i.issuer || facts.issuer)
  const issued = i.issued ?? facts.date
  const head = norms.slice(0, 2).map((n) => n.text.slice(0, 3000)).join('\n')
  const usual = i.kind === 'decree' ? usualNames.find(([name]) => head.toLowerCase().includes(name.toLowerCase())) : undefined
  const law = i.kind === 'state' ? lawName(content.head, portalNamed(i.issuer)?.short ?? '') : null
  const abbr = i.abbr || content.law?.abbr || law?.abbr || (i.kind === 'letter' ? letterName(issuer, issued) : (usual?.[1] ?? ''))
  return { abbr: cut('abbr', abbr), title: cut('title', i.title || facts.title || law?.title || usual?.[0] || abbr || name), issuer, fileNumber: cut('fileNumber', i.fileNumber || facts.fileNumber), issued }
}
function freeSlug(db: Db, name: string): string {
  const base = normPath(name).slice(0, 70) || 'text'
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`
    if (!db.value('SELECT 1 FROM laws WHERE slug = ? COLLATE NOCASE', [slug])) return slug
  }
}
/** Two works must not answer to the same quotation; letters of one day may, then the person chooses. */
export function mustBeFree(db: Db, abbr: string, kind: WorkKind, except = 0): void {
  if (kind !== 'letter' && db.value("SELECT 1 FROM laws WHERE abbr = ? COLLATE NOCASE AND id <> ? AND kind <> 'letter'", [abbr, except])) throw new AppError(`${abbr} gibt es schon. Eine andere Fassung fügen Sie dort unter „Fassungen“ hinzu.`, 'abbr')
}
export const standText = (facts: PaperFacts): string => (facts.stand ? `Stand ${formatDate(facts.stand)}` : '')

type Span = { validFrom: IsoDate | null; validTo: IsoDate | null }
export const addPaperFile = async (db: Db, i: PaperInput & Span, file: { name: string; bytes: Uint8Array }, userId: number | null): Promise<{ id: number; slug: string }> => keepPaper(db, i, await readable(file.name, readPaper(file.bytes, i.kind)), file.name, userId)
export function keepPaper(db: Db, i: PaperInput & Span, content: Paper, name: string, userId: number | null): { id: number; slug: string } {
  const facts = complete(i, content, name.replace(/\.\w+$/, ''))
  if (i.kind === 'letter' && !facts.issued) throw new AppError('Im Text steht kein Datum. Bitte das Datum des Schreibens eintragen.', 'issued')
  if (i.kind === 'letter' && !facts.issuer && !facts.abbr) throw new AppError('Bitte eintragen, wer das Schreiben herausgegeben hat.', 'issuer')
  if (!facts.abbr) throw new AppError('Bitte einen Kurznamen eintragen, mit dem man zitiert, zum Beispiel UStAE oder KAG NRW.', 'abbr')
  mustBeFree(db, facts.abbr, i.kind)
  const from = i.validFrom ?? content.facts.stand ?? (i.kind === 'letter' ? facts.issued : null)
  return db.tx(() => {
    // The bare notice of the same letter gets its text instead of a twin.
    const notice = i.kind === 'letter' ? db.one<LawRow>("SELECT * FROM laws WHERE kind = 'letter' AND loadedAt IS NULL AND issued = ? AND issuer = ? AND title = ? COLLATE NOCASE", [facts.issued, facts.issuer, facts.title]) : null
    const slug = notice?.slug ?? freeSlug(db, facts.abbr)
    const values = { ...facts, state: standText(content.facts), loadedAt: now(), checkedAt: now(), wanted: 0, error: null }
    if (notice) db.update('laws', notice.id, values)
    const id = notice?.id ?? db.insert('laws', { slug, kind: i.kind, ...values, addedAt: now(), addedBy: userId })
    saveVersion(db, id, { norms: content.norms, validFrom: from ?? today(), validTo: i.validTo, known: from !== null, state: standText(content.facts), source: 'file', fileName: name, userId })
    return { id, slug }
  })
}
/** An older or newer text of something the firm has already. */
export const addVersionFile = async (db: Db, law: LawRow, i: Span & { state: string }, file: { name: string; bytes: Uint8Array }, userId: number | null): Promise<number> => keepVersion(db, law, i, await readable(file.name, readPaper(file.bytes, law.kind)), file.name, userId)
export function keepVersion(db: Db, law: LawRow, i: Span & { state: string }, content: Paper, name: string, userId: number | null): number {
  if (content.law && law.issued && content.law.issued && content.law.issued !== law.issued) throw new AppError(`In der Datei steht ${content.law.abbr}: ${content.law.title}, nicht ${law.abbr}.`, 'file')
  const state = i.state || content.law?.state || standText(content.facts)
  const validFrom = i.validFrom ?? content.facts.stand
  return db.tx(() => {
    const { id, changes } = saveVersion(db, law.id, { norms: content.norms, validFrom, validTo: i.validTo, known: validFrom !== null, state, source: 'file', fileName: name, userId })
    if (changes) db.update('laws', law.id, { state })
    if (!law.loadedAt) db.update('laws', law.id, { loadedAt: now() })
    if (changes?.length) tellWatchers(db, law.id, changes)
    return id
  })
}

const hostOf = (url: string) => new URL(url).host
/** Name of the file behind an address, readable where the address is written correctly. */
function fileOf(url: string): string {
  const part = new URL(url).pathname.split('/').at(-1) || hostOf(url)
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}
/** Keeps an address for the server to fetch. Until then the row carries the host instead of a name. */
export function addPaperLink(db: Db, i: PaperInput & { url: string }, userId: number | null): { id: number; slug: string } {
  if (!URL.canParse(i.url) || new URL(i.url).protocol !== 'https:') throw new AppError('Bitte eine Adresse mit https:// eingeben.', 'url')
  // The name of a state's law stands in its head.
  if (i.kind !== 'letter' && !i.abbr && !(i.kind === 'state' && portalNamed(i.issuer))) throw new AppError('Bitte einen Kurznamen eintragen, mit dem man zitiert, zum Beispiel UStAE oder KAG NRW.', 'abbr')
  const have = db.one<LawRow>('SELECT * FROM laws WHERE url = ?', [i.url])
  if (have) return { id: have.id, slug: have.slug }
  const { url, ...rest } = i
  const abbr = i.abbr || letterName(i.issuer, i.issued) || hostOf(url)
  mustBeFree(db, abbr, i.kind)
  const file = fileOf(url).replace(/\.\w+$/, '').slice(0, longest.title)
  const slug = freeSlug(db, abbr === hostOf(url) ? file : abbr)
  return { id: db.insert('laws', { ...rest, slug, abbr, title: i.title || file, url, wanted: 1, addedAt: now(), addedBy: userId }), slug }
}
/** A text that took the server down with it must not do so at every start. */
const mostTries = 2
/** Fetches the text behind the address, when robots.txt of the site allows it. */
export async function loadPaper(db: Db, id: number, get: Get = getDocument): Promise<'new' | 'same'> {
  const row = db.one<LawRow>("SELECT * FROM laws WHERE id = ? AND kind <> 'federal' AND url <> ''", [id])
  if (!row) throw new AppError('Zu diesem Text gibt es keine Adresse.', undefined, 404)
  try {
    if (row.tries >= mostTries) throw new AppError('Das Laden wurde mehrfach abgebrochen. Bitte den Text im Browser speichern und hochladen.')
    db.update('laws', id, { tries: row.tries + 1 })
    const answer = await get(row.url, row.loadedAt ? row.modified : null)
    if (answer.status === 304) {
      db.update('laws', id, { checkedAt: now(), wanted: 0, tries: 0, error: null })
      return 'same'
    }
    if (answer.status !== 200) throw new AppError(answer.status === 404 ? 'Unter dieser Adresse gibt es nichts mehr.' : `Der Server antwortet mit ${answer.status}.`)
    const content = await readable(hostOf(row.url), readPaper(answer.body, row.kind))
    const state = standText(content.facts)
    return db.tx(() => {
      const first = !row.loadedAt
      const plain = row.abbr === hostOf(row.url)
      const facts = first ? complete({ ...row, kind: row.kind as PaperKind, abbr: plain ? '' : row.abbr, title: plain ? '' : row.title }, content, row.title) : null
      if (plain && facts?.abbr) mustBeFree(db, facts.abbr, row.kind, id)
      const changes = followSource(db, row, { norms: content.norms, state, pending: [], stand: content.facts.stand ?? (first && row.kind === 'letter' ? facts!.issued : null) }, 'link')
      db.update('laws', id, { ...(facts && { ...facts, abbr: facts.abbr || row.abbr }), state, modified: answer.modified, loadedAt: now(), checkedAt: now(), wanted: 0, tries: 0, error: null })
      if (changes?.length) tellWatchers(db, id, changes)
      return changes?.length === 0 ? 'same' : 'new'
    })
  } catch (cause) {
    // Not a failure: the hourly rounds come back when the pause is over.
    if (cause instanceof TooSoon) {
      db.update('laws', id, { wanted: 1, tries: row.tries })
      throw cause
    }
    const text = cause instanceof AppError || cause instanceof Error ? cause.message.slice(0, 300) : 'Unbekannter Fehler'
    db.update('laws', id, { checkedAt: now(), wanted: 0, tries: 0, error: text })
    throw new AppError(text)
  }
}

export interface LetterFeed {
  /** Look for new letters of the Bundesministerium der Finanzen once a day. */
  bmf: boolean
  checkedAt: string | null
  error: string | null
}
export const letterFeed = (db: Db): LetterFeed => ({ bmf: false, checkedAt: null, error: null, ...getSetting<Partial<LetterFeed>>(db, 'legal.letters', {}) })
/** The ten newest letters of the ministry as notices, from the list on its website. Its RSS feeds are closed to programs (robots.txt), the list is not. */
export async function loadLetters(db: Db, get: Get = getDocument): Promise<number> {
  try {
    const answer = await get(bmfList)
    if (answer.status !== 200) throw new AppError(`Der Server antwortet mit ${answer.status}.`)
    const found = readBmfList(new TextDecoder().decode(answer.body))
    if (!found.length) throw new AppError('Die Seite des Ministeriums ist anders aufgebaut als erwartet.')
    return db.tx(() => {
      const fresh = found.filter((l) => !db.value('SELECT 1 FROM laws WHERE slug = ? OR url = ?', [slugOf(l.name), l.url]))
      for (const l of fresh) db.insert('laws', { slug: slugOf(l.name), kind: 'letter', abbr: letterName('BMF', l.date), title: l.title, issuer: 'BMF', issued: l.date, url: l.url, addedAt: now() })
      setSetting(db, 'legal.letters', { ...letterFeed(db), checkedAt: now(), error: null })
      return fresh.length
    })
  } catch (cause) {
    if (!(cause instanceof TooSoon)) setSetting(db, 'legal.letters', { ...letterFeed(db), checkedAt: now(), error: cause instanceof Error ? cause.message.slice(0, 200) : 'Unbekannter Fehler' })
    throw cause instanceof AppError ? cause : new AppError(`Die Liste ließ sich nicht laden. ${cause instanceof Error ? cause.message : ''}`.trim())
  }
}
const slugOf = (name: string) => `bmf-${normPath(name)}`.slice(0, 80)

const day = 86_400_000
const older = (at: string | null, ms: number) => !at || Date.now() - Date.parse(at) > ms
/** Runs every few minutes: one text per website and round, so that the pauses the sites ask for are kept. Texts from a link are asked again once a week; a letter only while somebody watches it, because letters are replaced, not rewritten. */
export async function refreshPapers(db: Db, get: Get = getDocument): Promise<void> {
  const visited = new Set<string>()
  const feed = letterFeed(db)
  if (feed.bmf && older(feed.checkedAt, day)) {
    visited.add(hostOf(bmfList))
    await loadLetters(db, get).catch(() => undefined)
  }
  const rows = db.all<LawRow>(`SELECT * FROM laws WHERE kind <> 'federal' AND url <> '' AND (wanted = 1 OR (loadedAt IS NOT NULL AND (kind <> 'letter' OR EXISTS (SELECT 1 FROM lawWatches w WHERE w.lawId = laws.id)))) ORDER BY wanted DESC, checkedAt`)
  for (const row of rows.filter((r) => r.wanted || older(r.checkedAt, 7 * day))) {
    if (visited.has(hostOf(row.url))) continue
    visited.add(hostOf(row.url))
    await loadPaper(db, row.id, get).catch(() => undefined)
  }
}
