import type { Change } from '../../../core/legal/library/versions.ts'
import { quoteOf } from '../../../core/legal/library/place.ts'
import { loadUser, makeCtx } from '../../access.ts'
import type { Db } from '../../db.ts'
import { notify } from '../portal/service.ts'
import { type LawRow, versionsOf } from './libraryVersions.ts'
import { quotingClients } from './quoting.ts'

export interface WatchRow {
  id: number
  userId: number
  lawId: number
  /** Empty: the whole work. */
  path: string
  createdAt: string
}
const lawOf = (db: Db, id: number) => db.one<LawRow>('SELECT * FROM laws WHERE id = ?', [id])!
/** " Zitiert bei 3 Mandanten." with what this person may see. */
function quoted(db: Db, userId: number, law: LawRow, key: string | null): string | null {
  const user = loadUser(db, userId)
  if (user?.kind !== 'staff') return null
  const n = quotingClients(makeCtx(db, user), law, key).length
  return n ? ` Zitiert bei ${n === 1 ? 'einem Mandanten' : `${n} Mandanten`}.` : ''
}

/** A line in the notices of everybody who watches the work or one of the changed places, with the way to the comparison. */
export function tellWatchers(db: Db, lawId: number, changes: readonly Change[]): void {
  const law = lawOf(db, lawId)
  const version = versionsOf(db, lawId).at(-1)!.id
  for (const w of db.all<WatchRow>('SELECT * FROM lawWatches WHERE lawId = ?', [lawId])) {
    const change = w.path ? changes.find((c) => c.path === w.path) : null
    if (w.path && !change) continue
    const more = quoted(db, w.userId, law, change?.key ?? null)
    if (more === null) continue
    const names = changes.slice(0, 4).map((c) => c.key).join(', ')
    notify(db, {
      userId: w.userId, title: `${quoteOf(law, change?.key ?? null)} ${change?.kind === 'gone' ? 'ist weggefallen' : 'hat sich geändert'}`,
      text: (change ? change.title && `${change.title}.` : `${names}${changes.length > 4 ? ` und ${changes.length - 4} weitere` : ''}.`) + more,
      href: `/gesetze/${law.slug}${change && change.kind !== 'gone' ? `/${change.path}` : ''}?aenderung=${version}`,
    })
  }
}
export function tellReplaced(db: Db, law: LawRow, by: LawRow): void {
  for (const userId of new Set(db.all<WatchRow>('SELECT * FROM lawWatches WHERE lawId = ?', [law.id]).map((w) => w.userId))) {
    const more = quoted(db, userId, law, null)
    if (more !== null) notify(db, { userId, title: `${law.abbr} ist ersetzt durch ${by.abbr}`, text: `${by.title}.${more}`, href: `/gesetze/${by.slug}` })
  }
}
