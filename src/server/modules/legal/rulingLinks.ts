import { numberAt } from '../../../core/legal/library/citation.ts'
import { quotedAt } from '../../../core/legal/library/place.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx } from '../../module.ts'
import type { RulingRow } from './library.ts'
import { jumpTo } from './librarySearch.ts'
import type { LawRow } from './libraryVersions.ts'

/** A decision in a list beside a law or another decision. */
export type RulingLink = Pick<RulingRow, 'id' | 'court' | 'fileNumber' | 'date' | 'title'>
const columns = 'id, court, fileNumber, date, title'
const newest = 'ORDER BY COALESCE(date, published) DESC, id DESC'
const most = 30

export function rulingOf(c: Ctx, id: number): RulingRow {
  const row = c.db.one<RulingRow>('SELECT * FROM rulings WHERE id = ?', [id])
  if (!row) throw new AppError('Diese Entscheidung gibt es nicht.', undefined, 404)
  return row
}
/** Decisions the court itself files under this paragraph. */
export const rulingsOn = (db: Db, law: LawRow, key: string): RulingLink[] =>
  law.kind === 'letter' ? [] : db.all<RulingLink & { norms: string }>(`SELECT ${columns}, norms FROM rulings WHERE norms LIKE ? ${newest}`, [`%${law.abbr.replace(/[%_]/g, '_')}%`]).filter((r) => quotedAt(r.norms, law, key) >= 0).slice(0, most).map(({ norms: _, ...r }) => r)

/** The places a decision is about, and the decisions of the library it quotes or is quoted by. */
export function linksOf(db: Db, r: RulingRow): { places: { label: string; slug: string | null; path: string | null; part: string | null }[]; quotes: RulingLink[]; quotedBy: RulingLink[] } {
  const places = r.norms.split(/,\s*(?=§|Art)/).filter(Boolean).slice(0, most).map((label) => {
    const to = jumpTo(db, label)
    return to?.type === 'law' ? { label, slug: to.slug, path: to.path, part: to.part } : { label, slug: null, path: null, part: null }
  })
  const quotes = r.text ? db.all<RulingLink>(`SELECT ${columns} FROM rulings WHERE fileNumber <> ? ${newest}`, [r.fileNumber]).filter((o) => numberAt(r.text, o.fileNumber) >= 0) : []
  const end = `%${r.fileNumber.slice(-5).replace(/[%_]/g, '_')}%`
  const quotedBy = db.all<RulingLink & { text: string }>(`SELECT ${columns}, text FROM rulings WHERE fileNumber <> $number AND text LIKE $end ${newest}`, { number: r.fileNumber, end }).filter((o) => numberAt(o.text, r.fileNumber) >= 0).map(({ text: _, ...o }) => o)
  return { places, quotes: quotes.slice(0, most), quotedBy: quotedBy.slice(0, most) }
}
