import { formatCents } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { csv } from '../system/csv.ts'
import { annexes } from './entries.ts'
import type { Figures } from './figures.ts'
import { festValues, soleValues } from './officialFest.ts'
import { gewstValues, kstValues } from './officialValues.ts'
import { type Cells, formOrder, formTitle, formYear, helpPage, lineSources, notAsked, type OfficialLine, officialLines, type SheetKind, spreadFields } from './officialLines.ts'
import type { ReturnRow } from './store.ts'

export interface SheetRow extends Pick<OfficialLine, 'line' | 'near' | 'label' | 'sum' | 'official'> {
  text: string
  remark: string
}
export interface OfficialSheet {
  forms: { title: string; sections: { title: string | null; rows: SheetRow[] }[] }[]
  /** Filled in here, but no source names a line for it. */
  loose: { section: string; label: string; text: string }[]
  notes: string[]
  sources: string[]
}
const rowsOf = (lines: OfficialLine[], values: Cells, share = false): SheetRow[] =>
  lines.flatMap((l) => {
    const value = values[l.id]
    const texts = Array.isArray(value) ? value : typeof value === 'number' ? (value ? [formatCents(value)] : []) : value ? [value] : []
    const line = share ? l.share : l.line
    const near = line ? null : l.near
    const remark = [l.sum && 'Rechnet Mein ELSTER, zum Vergleich', l.less && 'Mindert das Einkommen', l.hint, near].filter(Boolean).join('. ')
    return texts.map((text) => ({ line, near, label: l.label, sum: l.sum, official: l.official, text, remark }))
  })

/** Every figure of a corporation tax, trade tax or partnership return in the order of the official forms, with the line of the year. */
export function officialSheet(db: Db, owner: Client, row: ReturnRow, figures: Figures): OfficialSheet {
  const kind = figures.reader.form.sheet ?? (row.kind as SheetKind)
  const { values, each = {}, parts = [], main, notes } = kind === 'fest' ? festValues(owner, figures) : kind === 'sole' ? soleValues(owner, figures) : (kind === 'kst' ? kstValues : gewstValues)(db, owner, row, figures.reader)
  const all = officialLines(kind, row.year)
  const mainForm = all.find((l) => l.id === `${main}.current`)?.form ?? ''
  const lines = all.map((l) => (l.form === 'main' ? { ...l, form: mainForm } : l))
  const forms = formOrder(kind).flatMap((form) => {
    const own = lines.filter((l) => l.form === form)
    const sections = [
      { title: parts.length ? owner.name : null, rows: rowsOf(own.filter((l) => !l.each), values) },
      ...Object.entries(each).flatMap(([list, entries]) => entries.map((e) => ({ title: e.title, rows: rowsOf(own.filter((l) => l.each === list), e.values) }))),
      ...parts.map((p) => ({ title: p.title, rows: rowsOf(own.filter((l) => !l.each), p.values, true) })),
    ].filter((s) => s.rows.length)
    return sections.length ? [{ title: formTitle(kind, form), sections }] : []
  })
  const placed = new Set([...lines.flatMap((l) => l.fields), ...spreadFields(kind)])
  const skipped = notAsked(kind)
  const entries = annexes(figures.reader, row.year).flatMap((v) => v.sections.flatMap((s) => s.rows.map((r) => ({ section: s.title, label: r.label, text: r.text, name: r.name ?? '' }))))
  const known = formYear(kind, row.year) === row.year
  return {
    forms,
    loose: entries.filter((e) => !placed.has(e.name) && !skipped[e.name]).map(({ name: _, ...e }) => e),
    notes: [...new Set([...(known ? [] : [`Für ${row.year} liegen die Zeilen der Vordrucke nicht vor. Beim Hinweis steht die Zeile des nächsten bekannten Jahres.`]), ...notes, ...entries.flatMap((e) => skipped[e.name] ?? [])])],
    sources: [helpPage(kind, row.year), ...(lines.some((l) => l.line && !l.official) ? [lineSources.S.url] : [])].filter((url) => url !== null),
  }
}

export const sheetCsv = (s: OfficialSheet): string =>
  csv(['Anlage', 'Abschnitt', 'Zeile', 'Kennzahl', 'Bezeichnung', 'Wert', 'Hinweis'], [
    ...s.forms.flatMap((f) => f.sections.flatMap((x) => x.rows.map((r) => [f.title, x.title, r.line ?? 'nicht bekannt', null, r.label, r.text, r.remark]))),
    ...s.loose.map((r) => ['Ohne bekannte Zeile', r.section, 'nicht bekannt', null, r.label, r.text, null]),
  ])
