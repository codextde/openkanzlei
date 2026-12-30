import { type IsoDate, today } from '../../../core/dates.ts'
import { findCitation, findFileNumber, sameFileNumber, withoutCitation } from '../../../core/legal/library/citation.ts'
import { normPath } from '../../../core/legal/library/law.ts'
import type { WorkKind } from '../../../core/legal/library/paper.ts'
import { findPeriod } from '../../../core/legal/library/period.ts'
import { findLetterDate, findPlace, quoteOf, withoutPlace } from '../../../core/legal/library/place.ts'
import type { Db } from '../../db.ts'
import { known, lawsOf, type RulingRow } from './library.ts'
import { type LawRow, type NormRow, spanOf, versionsAt } from './libraryVersions.ts'

export interface LawHit {
  kind: WorkKind
  abbr: string
  slug: string
  key: string
  /** Null: the work itself, found by its title. */
  path: string | null
  title: string
  snippet: string
  /** Last day of the version when it is no longer in force. */
  until: string | null
}
export interface RulingHit extends Pick<RulingRow, 'id' | 'court' | 'date' | 'published' | 'fileNumber' | 'kind' | 'title' | 'url'> {
  snippet: string
  full: boolean
}
/** Where a quotation such as "§ 17 Abs. 2 UStG" or a file number leads. */
export type Jump =
  | { type: 'law'; kind: WorkKind; law: string; slug: string; path: string | null; part: string | null; label: string; sure: boolean; span: string | null }
  | { type: 'choice'; label: string; works: { slug: string; title: string; path: string | null }[] }
  | { type: 'ruling'; id: number; label: string }
  | { type: 'missing'; law: string; label: string; slug: string | null }
export interface LibraryResult {
  jump: Jump | null
  /** The day the question is about, when the text names a year or somebody chose one, and the works the firm has no version of that day of. */
  day: IsoDate | null
  without: string[]
  /** What the search looks for besides the quotation. */
  words: string[]
  laws: LawHit[]
  rulings: RulingHit[]
  more: boolean
}

type Versions = ReturnType<typeof versionsAt>
const partOfLetter = (key: string) => [key, key.replace('Rz.', 'Tz.')]
/** Path of a place in the version of the day, or null when it is not in there. */
function pathIn(db: Db, versions: Versions, work: LawRow, key: string): string | null {
  const version = versions.get(work.id)?.version
  if (!version) return null
  return (work.kind === 'letter' ? partOfLetter(key) : [key]).map(normPath).find((path) => db.value('SELECT 1 FROM lawNorms WHERE versionId = ? AND path = ?', [version.id, path])) ?? null
}
/** The quotation in a text, looked up among the texts of the firm and the laws it could load; `day` is the time the question is about. */
export function jumpTo(db: Db, text: string, day: IsoDate = findPeriod(text)?.day ?? today()): Jump | null {
  const works = lawsOf(db)
  const versions = versionsAt(db, day)
  const place = findPlace(text, works)
  const to = (work: LawRow, path: string | null): Jump => {
    const at = versions.get(work.id)
    return { type: 'law', kind: work.kind, law: work.abbr, slug: work.slug, path, part: path && place!.part, label: quoteOf(work, path && place!.key, place!.part), sure: at?.sure ?? true, span: at ? spanOf(at.version) : null }
  }
  if (place) {
    const { key } = place
    const hits = place.works.map((work) => ({ work, path: key && pathIn(db, versions, work, key) }))
    const exact = key ? hits.filter((h) => h.path) : hits
    const [first] = hits
    if (exact.length === 1) return to(exact[0]!.work, exact[0]!.path)
    if (first!.work.kind === 'letter') {
      if (hits.length === 1) return to(first!.work, null)
      return { type: 'choice', label: first!.work.abbr, works: (exact.length ? exact : hits).map((h) => ({ slug: h.work.slug, title: h.work.title, path: h.path })) }
    }
    const label = quoteOf(first!.work, key, place.part)
    return { type: 'missing', law: first!.work.abbr, label, slug: first!.work.loadedAt || first!.work.kind !== 'federal' ? null : first!.work.slug }
  }
  const quote = findCitation(text, [...known.values()].map((k) => k.abbr))
  if (quote) return { type: 'missing', law: quote.law, label: quoteOf({ abbr: quote.law, kind: 'federal' }, quote.key, quote.part), slug: [...known].find(([, k]) => k.abbr === quote.law)![0] }
  const letter = findLetterDate(text)
  if (letter) return { type: 'missing', law: letter, label: letter, slug: null }
  const number = findFileNumber(text)
  const same = number && sameFileNumber(number)
  const ruling = same && db.all<{ id: number; court: string; fileNumber: string }>('SELECT id, court, fileNumber FROM rulings WHERE fileNumber LIKE ?', [`%${number.slice(-3)}%`]).find((r) => [r.fileNumber, r.court + r.fileNumber].some((n) => sameFileNumber(n) === same))
  return ruling ? { type: 'ruling', id: ruling.id, label: `${ruling.court}, ${ruling.fileNumber}` } : null
}

const wordsOf = (text: string) => [...new Set(text.toLowerCase().match(/[\p{L}\p{N}/-]{2,}/gu) ?? [])].slice(0, 8)
/** SQLite folds only ASCII letters, so a letter with dots stands for any letter here; `score` looks again. */
const like = (word: string) => `%${word.replace(/[%_]/g, '').replace(/[^a-z0-9/-]/g, '_')}%`
const count = (text: string, word: string) => text.split(word).length - 1
/** Zero when a word is missing; words in the heading weigh more, long texts less. */
export function score(words: string[], title: string, text: string): number {
  const [head, body] = [title.toLowerCase(), text.toLowerCase()]
  let total = 0
  for (const w of words) {
    const [inTitle, n] = [head.includes(w), count(body, w)]
    if (!inTitle && !n) return 0
    total += (inTitle ? 3 : 0) + n / (n + 0.5 + body.length / 1500)
  }
  return total
}
export function snippetOf(words: string[], text: string): string {
  const lines = text.split('\n').filter((l) => !l.startsWith('# '))
  const best = lines.map((l) => ({ l: l.trim(), n: words.filter((w) => l.toLowerCase().includes(w)).length })).reduce((a, b) => (b.n > a.n ? b : a), { l: lines[0] ?? '', n: 0 })
  const first = Math.min(...words.map((w) => best.l.toLowerCase().indexOf(w)).filter((i) => i >= 0), best.l.length)
  const from = first > 90 ? best.l.lastIndexOf(' ', first - 60) + 1 : 0
  const cut = best.l.slice(from, from + 260)
  return `${from ? '… ' : ''}${from + 260 < best.l.length ? `${cut.slice(0, cut.lastIndexOf(' '))} …` : cut}`
}
const where = (words: string[], columns: string) => words.map((_, i) => `(${columns}) LIKE $w${i}`).join(' AND ')
const most = 60

export type Part = 'laws' | 'papers' | 'rulings'
export function searchLibrary(db: Db, text: string, o: { law?: string; only?: Part; day?: IsoDate | null } = {}): LibraryResult {
  const period = findPeriod(text)
  const day = o.day ?? period?.day ?? null
  const jump = jumpTo(db, text, day ?? today())
  const works = lawsOf(db).filter((w) => (!o.law || w.slug === o.law) && (o.only !== 'laws' || w.kind === 'federal') && (o.only !== 'papers' || w.kind !== 'federal'))
  const versions = versionsAt(db, day ?? today())
  const without = day ? works.filter((w) => versions.get(w.id)?.sure === false).map((w) => w.abbr) : []
  const quoted = jump && jump.type !== 'ruling'
  const rest = quoted ? withoutCitation(withoutPlace(text, works.filter((w) => jump.type === 'choice' ? jump.works.some((x) => x.slug === w.slug) : w.abbr === jump.law)), jump.type === 'choice' ? jump.label : jump.law) : text
  const words = wordsOf(period ? rest.replace(period.label, ' ') : rest)
  const base = { jump, day, without, words }
  if (!words.length) return { ...base, laws: [], rulings: [], more: false }
  const params = Object.fromEntries(words.map((w, i) => [`w${i}`, like(w)]))
  const ranked = <T extends { title: string; text: string }>(rows: T[]) => rows.map((r) => ({ r, n: score(words, r.title, r.text) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).map((x) => x.r)
  const byId = new Map(works.map((w) => [w.id, w]))
  const norms = o.only === 'rulings' ? [] : ranked([
    ...db.all<NormRow>(`SELECT * FROM lawNorms WHERE versionId IN (SELECT value FROM json_each($ids)) AND ${where(words, "title || ' ' || text")}`, { ...params, ids: JSON.stringify(works.flatMap((w) => versions.get(w.id)?.version.id ?? [])) }),
    // A letter is found by its subject too, also when only the notice is here.
    ...works.filter((w) => w.kind === 'letter').map((w) => ({ lawId: w.id, key: '', path: null, title: `${w.title} ${w.fileNumber}`, text: '' })),
  ])
  const rulings = o.only === 'laws' || o.only === 'papers' ? [] : ranked(db.all<RulingRow>(`SELECT * FROM rulings WHERE ${where(words, "fileNumber || ' ' || court || ' ' || title || ' ' || norms || ' ' || headnote || ' ' || text")}`, params).map((r) => ({ ...r, body: r.text, title: `${r.title} ${r.fileNumber} ${r.court} ${r.norms}`, subject: r.title, text: `${r.headnote}\n${r.text}` })))
  return {
    ...base, more: norms.length > most || rulings.length > most,
    laws: norms.slice(0, most).map((n): LawHit => {
      const { kind, abbr, slug, title, loadedAt } = byId.get(n.lawId)!
      const to = versions.get(n.lawId)?.version.validTo ?? null
      return { kind, abbr, slug, key: n.key, path: n.path, title: n.path && kind !== 'letter' ? n.title : title, snippet: n.path ? snippetOf(words, n.text) : loadedAt ? '' : 'Nur der Hinweis, der Text ist noch nicht geladen.', until: to && to < (day ?? today()) ? to : null }
    }),
    rulings: rulings.slice(0, most).map((r) => ({ id: r.id, court: r.court, date: r.date, published: r.published, fileNumber: r.fileNumber, kind: r.kind, title: r.subject, url: r.url, snippet: snippetOf(words, r.text), full: Boolean(r.body) })),
  }
}
