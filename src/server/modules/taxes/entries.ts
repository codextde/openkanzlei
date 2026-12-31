import { formatDate } from '../../../core/dates.ts'
import { formatCents } from '../../../core/money.ts'
import type { XmlNode } from '../../../core/xml.ts'
import { el } from '../../../core/xml.ts'
import { csv } from '../system/csv.ts'
import { allGroups, annexOf, aroundOf, entryTitle, type Field, linkedName, type Person, type Reader, type Value } from './forms/types.ts'
import { laterPart } from './laterPrice.ts'
import { type LineRef, linesOf } from './lines.ts'

export interface AnnexRow {
  label: string
  value: Value
  text: string
  /** Line and Kennzahl of the official form, where we know it. */
  at: LineRef | null
  field: Field
  /** "group.field" of the return. */
  name?: string
}
export interface AnnexView {
  id: string
  title: string
  sections: { title: string; rows: AnnexRow[] }[]
}

export function show(field: Field, value: Value): string {
  if (field.type === 'money') return formatCents(Number(value))
  if (field.type === 'date') return formatDate(String(value))
  if (field.type === 'select') return field.options?.[String(value)] ?? String(value)
  if (field.type === 'switch') return value ? 'Ja' : 'Nein'
  if (field.type === 'number') return Number(value).toLocaleString('de-DE', { useGrouping: false, maximumFractionDigits: 4 })
  return String(value)
}

/** Of a sale with a part of the price that depended on a condition. */
export const wholeGain = 'Gewinn aus dem Verkauf mit späterem Kaufpreisteil'

/** Everything filled in, sorted by the annexes of the official return: for the PDF, the entry aid and the payload. */
export function annexes(reader: Reader, year: number): AnnexView[] {
  const refs = linesOf(reader, year)
  const views = new Map(Object.entries(reader.form.forms).map(([id, title]) => [id, { id, title, sections: [] } as AnnexView]))
  const nameOf = (p: Person) => [reader.one('person', p).text('firstName'), reader.one('person', p).text('lastName')].filter(Boolean).join(' ') || (p === 'A' ? 'Erste Person' : 'Zweite Person')
  for (const group of allGroups(reader.form)) {
    for (const person of group.perPerson ? (['A', 'B'] as const) : [undefined]) {
      for (const entry of reader.list(group.id, person)) {
        const parts = new Map<string, AnnexRow[]>()
        const values = Object.fromEntries(group.fields.map((f) => [f.id, entry.value(f.id)]))
        const around = aroundOf(reader.form, reader.data, year, entry.key, entry.id, reader.at)
        // The line of the form takes the whole gain, with the parts of the price that came later.
        const gain = group.id === 'shares17' ? 'gain' : 'saleGain'
        const later = person && around.from.length ? laterPart(reader, person, year, `${group.id}/${entry.id}`) : 0
        for (const field of group.fields) {
          const value = entry.value(field.id)
          const annex = annexOf(group, field, values, around)
          const whole = later && field.id === gain ? { label: wholeGain, value: entry.money(gain) + later, text: show(field, entry.money(gain) + later), at: refs[entry.path(gain)] ?? null, field } : null
          if (whole) parts.set(annex, [...(parts.get(annex) ?? []), whole])
          if (field.info || value === null || value === '' || value === 0 || (field.when && !field.when(values, around))) continue
          parts.set(annex, [...(parts.get(annex) ?? []), { label: field.label, value, text: field.type === 'entry' ? linkedName(reader.form, field, value, reader.at, person) : show(field, value), at: whole ? null : (refs[entry.path(field.id)] ?? null), field, name: `${group.id}.${field.id}` }])
        }
        for (const [annex, rows] of parts) {
          // A choice alone, such as the kind of a business without figures, is no entry.
          if (!group.list && rows.every((r) => r.field.type === 'select') && group.fields.some((f) => f.type === 'money')) continue
          views.get(annex)?.sections.push({ title: [person && group.id !== 'person' ? nameOf(person) : null, group.list ? entryTitle(reader.form, group, entry.key, entry.id, reader.at) : group.title].filter(Boolean).join(': '), rows })
        }
      }
    }
  }
  return [...views.values()].filter((v) => v.sections.length)
}

export const unknownLine = 'nicht bekannt'
export const entriesCsv = (views: AnnexView[]): string =>
  csv(['Anlage', 'Abschnitt', 'Zeile', 'Kennzahl', 'Bezeichnung', 'Wert'], views.flatMap((v) => v.sections.flatMap((s) => s.rows.map((r) => [r.at?.form ? `Anlage ${r.at.form}` : v.title, s.title, r.at?.line ?? unknownLine, r.at?.kz, r.label, r.text]))))

const tag = (text: string) => text.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss').replace(/[^A-Za-z0-9]+/g, '_').replace(/^(?=\d)/, '_').replace(/_$/, '')
/** The same values as XML in plain words. The field codes of the official schema come only with ERiC, so this cannot be sent. */
export const entriesXml = (views: AnnexView[]): XmlNode[] => views.map((v) => el(`Anlage_${tag(v.id)}`, null, v.sections.map((s) => el('Abschnitt', { name: s.title }, s.rows.map((r) => el(tag(r.label), r.at ? { zeile: r.at.line, kennzahl: r.at.kz } : null, r.text))))))
