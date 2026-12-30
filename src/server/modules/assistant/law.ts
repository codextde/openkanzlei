import { formatDate, isDate, type IsoDate } from '../../../core/dates.ts'
import { quoteOf } from '../../../core/legal/library/place.ts'
import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'
import { lawsOf, type RulingRow } from '../legal/library.ts'
import { type Jump, jumpTo, type Part, searchLibrary } from '../legal/librarySearch.ts'
import { type LawRow, normAt, normsOf, pendingOf, spanOf, versionsAt } from '../legal/libraryVersions.ts'

/** What the firm has loaded, for the instructions of the model; empty when there is nothing to look up. */
export const loadedLaws = (db: Db): string[] => lawsOf(db).filter((l) => l.loadedAt && l.kind !== 'letter').map((l) => l.abbr)
export const hasLibrary = (db: Db): boolean => Boolean(db.value('SELECT 1 FROM lawNorms LIMIT 1') ?? db.value('SELECT 1 FROM rulings LIMIT 1'))

/** With a day, the link opens the version of that day. */
const lawLink = (label: string, slug: string, path: string | null, day: IsoDate | null) => `[${label}](gesetz:${slug}${path ? `/${path}` : ''}${day ? `@${day}` : ''})`
const rulingLink = (r: Pick<RulingRow, 'id' | 'court' | 'fileNumber'>) => `[${r.court}, ${r.fileNumber}](urteil:${r.id})`
const most = 30_000

function wantedIn(db: Db, quotation: string, day: IsoDate | null): Extract<Jump, { type: 'law' }> {
  const jump = jumpTo(db, quotation, day ?? undefined)
  if (jump?.type === 'law') return jump
  if (jump?.type === 'choice') throw new AppError(`Von diesem Tag gibt es mehrere Schreiben. Bitte mit Aktenzeichen fragen: ${jump.works.map((w) => `${w.title} (${lawsOf(db).find((l) => l.slug === w.slug)?.fileNumber || 'ohne Aktenzeichen'})`).join('; ')}`)
  if (jump?.type === 'missing' && jump.slug) throw new AppError(`${jump.law} hat die Kanzlei nicht geladen. Geladen sind: ${loadedLaws(db).join(', ') || 'keine Gesetze'}.`)
  if (jump?.type === 'missing') throw new AppError(`${jump.label} hat die Kanzlei nicht, oder die Stelle steht nicht in der Fassung.`)
  throw new AppError('Bitte die Stelle nennen, zum Beispiel „§ 17 Abs. 2 UStG“, „Abschn. 15.2a UStAE“ oder „BMF v. 15.10.2024, Rz. 12“.')
}
const dayOf = (day: string | undefined): IsoDate | null => {
  if (!day) return null
  const iso = /^\d{4}$/.test(day) ? `${day}-12-31` : day
  if (!isDate(iso)) throw new AppError('Der Stichtag muss ein Datum sein, zum Beispiel 2024-12-31.')
  return iso
}
/** One paragraph, section or margin number as it read on a day, with the state of our copy, so that an answer can say how old it is. */
export function readNorm(db: Db, quotation: string, stichtag?: string): string {
  const day = dayOf(stichtag)
  const jump = wantedIn(db, quotation, day)
  const law = lawsOf(db).find((l) => l.slug === jump.slug)!
  const { version, sure } = versionsAt(db, day ?? undefined).get(law.id) ?? {}
  if (!version) throw new AppError(`Von ${law.abbr} liegt nur der Hinweis vor, der Text ist nicht geladen${law.url && `. Er steht unter ${law.url}`}. Über den Inhalt lässt sich daraus nichts sagen.`)
  if (!jump.path && law.kind !== 'letter') throw new AppError(`Bitte auch die Stelle nennen, zum Beispiel „${quoteOf(law, normsOf(db, version.id)[0]!.key)}“.`)
  const norm = jump.path ? normAt(db, law.slug, jump.path, day ?? undefined)! : null
  const text = norm ? norm.text : normsOf(db, version.id).map((n) => `${n.key}: ${n.text}`).join('\n')
  const by = law.replacedById ? lawsOf(db).find((l) => l.id === law.replacedById) : null
  const state = [
    `Fassung ${spanOf(version)}`, version.state, `Kopie vom ${formatDate(version.loadedAt.slice(0, 10))}`, day && !sure && `ACHTUNG: Für den ${formatDate(day)} hat die Kanzlei keine Fassung, dies ist die nächste vorhandene; sage das in der Antwort`,
    by && `ersetzt durch ${by.abbr}`, ...(version.validTo ? [] : pendingOf(law).map((p) => `noch nicht im Text: ${p}`)),
  ].filter(Boolean).join('. ')
  const title = norm?.title || law.title
  return `${lawLink(quoteOf(law, norm?.key ?? null), law.slug, norm?.path ?? null, day)}${title && `: ${title}`}\n${about(law)}Stand: ${state}\n<gesetz>\n${text.slice(0, most) || 'Ohne Text.'}${text.length > most ? '\n[gekürzt, bitte einzelne Stellen lesen]' : ''}\n</gesetz>`
}
/** Letters and decrees bind the tax office, not the courts; the model has to know what it reads. */
const about = (law: LawRow): string => (law.kind === 'federal' ? '' : `${{ state: 'Landesrecht', decree: 'Verwaltungsanweisung', letter: 'Verwaltungsanweisung' }[law.kind]}${law.issuer && `, ${law.issuer}`}${law.fileNumber && `, ${law.fileNumber}`}\n`)
export function findLaw(db: Db, text: string, only?: Part, stichtag?: string): string {
  const chosen = dayOf(stichtag)
  const { laws, rulings, day, without } = searchLibrary(db, text, { only, day: chosen })
  const lines = [
    ...laws.slice(0, 14).map((h) => `${lawLink(quoteOf(h, h.key), h.slug, h.path, day)} ${h.title}: ${h.snippet}${h.until ? ` (galt bis ${formatDate(h.until)})` : ''}`),
    ...rulings.slice(0, 12).map((r) => `${rulingLink(r)}${r.date ? ` vom ${formatDate(r.date)}` : ''} ${r.title}${r.full ? `: ${r.snippet}` : ' (nur der Hinweis, ohne Text)'}`),
    ...(day && without.length ? [`Für den ${formatDate(day)} hat die Kanzlei keine Fassung von ${without.slice(0, 12).join(', ')}; gesucht wurde in der nächsten vorhandenen.`] : []),
  ]
  return lines.join('\n') || 'Nichts gefunden. Alle Wörter müssen in derselben Vorschrift oder Entscheidung stehen, also weniger oder andere Wörter versuchen.'
}
export function readRulingText(db: Db, number: string): string {
  const jump = jumpTo(db, number)
  const id = /^\d+$/.test(number.trim()) ? Number(number) : jump?.type === 'ruling' ? jump.id : null
  const row = id && db.one<RulingRow>('SELECT * FROM rulings WHERE id = ?', [id])
  if (!row) throw new AppError('Diese Entscheidung hat die Kanzlei nicht geladen.')
  const facts = [row.kind, row.date && `vom ${formatDate(row.date)}`, row.panel, row.norms && `Normen: ${row.norms}`].filter(Boolean).join(', ')
  return `${rulingLink(row)}: ${row.title}\n${facts}\n${row.text ? `<entscheidung>\n${row.headnote ? `Leitsatz: ${row.headnote}\n` : ''}${row.text.slice(0, 30_000)}\n</entscheidung>` : `Der Text ist nicht geladen, nur der Hinweis des Gerichts. Er steht unter ${row.url}. Über den Inhalt lässt sich daraus nichts sagen.`}`
}

/** Whether a link of an answer leads to something in the library. */
export function inLibrary(db: Db, kind: string, target: string): boolean {
  if (kind === 'urteil') return /^\d+$/.test(target) && db.value('SELECT 1 FROM rulings WHERE id = ?', [Number(target)]) !== null
  const [place = '', day] = target.split('@')
  const [slug = '', path] = place.split('/')
  if (day !== undefined && !isDate(day)) return false
  return path ? normAt(db, slug, path, day) !== null : db.value('SELECT 1 FROM laws WHERE slug = ?', [slug]) !== null
}
