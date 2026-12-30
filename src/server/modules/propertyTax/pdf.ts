import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../../core/dates.ts'
import { formatCents, formatEuro } from '../../../core/money.ts'
import { entryAid, type FormPart, NO_SEND } from '../../../core/tax/property/form.ts'
import { hardships, REASONS, remissionLaw, RHYTHMS } from '../../../core/tax/property/procedure.ts'
import { decimals, number } from '../../../core/tax/property/tables.ts'
import { KINDS, modelOf, MODELS } from '../../../core/tax/property/types.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { letterPdf, moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { csv } from '../system/csv.ts'
import { registerRow } from './register.ts'
import { compare, getProperty, notices, properties, type Property, remissions, type Statement, statements, yearView } from './store.ts'
import { NOTICES } from './money.ts'

const cell = (text: string, more: Record<string, unknown> = {}): TableCell => ({ text, ...more })
const th = (text: string, right = false): TableCell => cell(text, { style: 'th', alignment: right ? 'right' : 'left' })

export function statementOf(db: Db, property: Property, id: number): Statement {
  const row = statements(db, property.id).find((s) => s.id === id)
  if (!row) throw new AppError('Diese Feststellung gibt es nicht.', undefined, 404)
  return row
}

const formTable = (part: FormPart): Content => {
  const numbered = part.rows.some((r) => r.line)
  return {
    stack: [
      { text: part.title, style: 'h2', margin: [0, 8, 0, 4] },
      { table: { headerRows: 1, widths: numbered ? [30, 200, '*'] : [230, '*'], body: [numbered ? [th('Zeile'), th('Angabe'), th('Wert')] : [th('Angabe'), th('Wert')], ...part.rows.map((r) => [...(numbered ? [cell(r.line ?? '', { style: 'muted' })] : []), cell(r.label), cell(r.value, { bold: r.value !== '–' })])] }, layout: plainTable },
    ],
    unbreakable: part.rows.length < 14,
  }
}

/** Figures in the order of the official form */
export function declarationPdf(db: Db, owner: Client, property: Property, s: Statement): Promise<Uint8Array> {
  return reportPdf(db, owner, {
    title: `Eingabehilfe ${REASONS[s.reason].label}`, subtitle: `${property.name}, auf den ${formatDate(s.date)}${s.due && !s.filedOn ? `, abzugeben bis ${formatDate(s.due)}` : ''}`,
    content: [{ text: NO_SEND, style: 'muted', margin: [0, 0, 0, 6] }, ...entryAid(property.state, property, s.facts, s).map(formTable)],
  })
}
export const declarationCsv = (property: Property, s: Statement): string => csv(['Abschnitt', 'Zeile', 'Angabe', 'Wert'], entryAid(property.state, property, s.facts, s).flatMap((p) => p.rows.map((r) => [p.title, r.line, r.label, r.value])))

/** Value, Messbetrag, tax, payments and the notices of one year */
export function calculationPdf(db: Db, owner: Client, property: Property, year: number): Promise<Uint8Array> {
  const v = yearView(db, property, year)
  if (!v.assessment) throw new AppError(`Für ${year} gibt es zu diesem Grundstück keine Berechnung.`, undefined, 404)
  const table = (lines: { label: string; value: string; strong?: boolean }[]): Content => ({ table: { widths: ['*', 130], body: lines.map((l) => [cell(l.label, { bold: l.strong }), cell(l.value, { alignment: 'right', bold: l.strong })]) }, layout: plainTable })
  const found = notices(db, property.id).filter((n) => n.year <= year).map((n) => ({ n, c: compare(db, property, n) }))
  return reportPdf(db, owner, {
    title: `Grundsteuer ${year}`, subtitle: `${property.name}, ${KINDS[v.statement!.facts.kind]}, ${MODELS[modelOf(property.state)]}`,
    content: [
      ...v.assessment.groups.map((g): Content => ({ unbreakable: true, margin: [0, 0, 0, 8], stack: [{ columns: [{ text: g.title, style: 'h2', margin: [0, 0, 0, 4] }, { text: g.law, style: 'muted', alignment: 'right', margin: [0, 2, 0, 0] }] }, table(g.lines)] })),
      { stack: [{ text: 'Grundsteuer', style: 'h2' }, table([{ label: 'Messbetrag', value: formatEuro(v.assessment.base) }, { label: 'Hebesatz', value: v.rate === null ? 'fehlt' : `${decimals(v.rate / 100, 2)} %` }, { label: `Grundsteuer ${year}`, value: v.tax === null ? '–' : formatEuro(v.tax), strong: true }, ...v.planned.map((p) => ({ label: `Fällig am ${formatDate(p.due)} (${RHYTHMS[v.rhythm]})`, value: formatEuro(p.amount) }))])], unbreakable: true },
      ...(found.length ? [{ margin: [0, 10, 0, 0], unbreakable: true, stack: [{ text: 'Vergleich mit den Bescheiden', style: 'h2' }, { table: { headerRows: 1, widths: ['*', 70, 70, 70], body: [[th('Bescheid'), th('Laut Bescheid', true), th('Eigene Berechnung', true), th('Unterschied', true)], ...found.map(({ n, c }) => [cell(`${NOTICES[n.kind]} ${n.year} vom ${formatDate(n.date)}`), moneyCell(n.amount), moneyCell(c.own), moneyCell(c.agrees ? 0 : c.difference)])] }, layout: plainTable }] } as Content] : []),
      ...v.assessment.notes.map((text): Content => ({ text, style: 'muted', margin: [0, 6, 0, 0] })),
    ],
  })
}

export const registerCsv = (db: Db, clientId: number, year: number): string =>
  csv(['Bezeichnung', 'Anschrift', 'Land', 'Aktenzeichen', 'Art', 'Nutzung', 'Grundbuch und Flurstücke', 'Eigentümer', 'Wert', 'Messbetrag', 'Hebesatz', `Grundsteuer ${year}`], properties(db, clientId).map((p) => {
    const r = registerRow(db, p, year)
    const money = (n: number | null) => (n === null ? null : formatCents(n))
    return [p.name, r.address, p.state, p.fileNumber, r.kind && KINDS[r.kind], p.usage, p.parcels.map((x) => `${x.district}, Blatt ${x.sheet || '–'}, Flur ${x.field || '–'}, ${x.parcel}, ${x.area} m²`).join(' / '), p.owners.map((o) => `${o.name} ${o.numerator}/${o.denominator}`).join(' / '), money(r.value), money(r.base), r.rate === null ? null : decimals(r.rate / 100, 2), money(r.tax)]
  }))

/** Request under §§ 32 to 35 GrStG or §§ 56 to 58 LGrStG */
export function remissionLetter(db: Db, owner: Client, id: number, remissionId: number): Promise<Uint8Array> {
  const property = getProperty(db, owner.id, id)
  const r = remissions(db, property.id).find((x) => x.id === remissionId)
  if (!r) throw new AppError('Diesen Antrag gibt es nicht.', undefined, 404)
  const kind = r.input.kind
  const figures: [string, string][] = kind === 'hardship'
    ? [['Grund', hardships[r.input.hardship ?? 'other'].label], [property.state === 'HH' ? 'Erlass vom Anteil der Gebäude' : 'Erlass', `${number(r.input.idle)} %`]]
    : kind === 'culture'
    ? [['Jährliche Kosten', formatEuro(r.input.normal)], ['Einnahmen und sonstige Vorteile', formatEuro(r.input.actual)]]
    : [...(kind === 'own' ? [] : [[kind === 'farm' ? 'Normaler Reinertrag' : 'Normaler Rohertrag', formatEuro(r.input.normal)], [kind === 'farm' ? 'Tatsächlicher Reinertrag' : 'Tatsächlicher Rohertrag', formatEuro(r.input.actual)]] as [string, string][]), ...(kind === 'own' || kind === 'mixed' ? [['Minderung der Ausnutzung', `${number(r.input.idle)} %`] as [string, string]] : []), ...(kind === 'mixed' ? [['Anteil der eigengewerblichen Räume am Wert', `${number(r.input.ownShare)} %`] as [string, string]] : [])]
  return letterPdf(db, {
    to: { name: property.state === 'HH' || property.state === 'BE' || property.state === 'HB' ? property.taxOffice || 'Finanzamt' : `Stadt- oder Gemeindeverwaltung ${property.place}`, contact: property.state === 'HH' || property.state === 'BE' || property.state === 'HB' ? null : 'Steueramt', street: '', zip: property.zip, city: property.place },
    subject: `Antrag auf Erlass der Grundsteuer ${r.year}`, facts: [['Aktenzeichen', property.fileNumber || '–'], ['Mandant', owner.name]],
    content: [
      { text: 'Sehr geehrte Damen und Herren,', margin: [0, 0, 0, 8] },
      { text: `für unsere Mandantschaft ${owner.name} beantragen wir, die Grundsteuer ${r.year} für das Grundstück ${[property.street, [property.zip, property.place].filter(Boolean).join(' ')].filter(Boolean).join(', ')} nach ${remissionLaw(property.state, kind)} in Höhe von ${formatEuro(r.amount)} zu erlassen.`, margin: [0, 0, 0, 8] },
      { table: { widths: ['*', 110], body: [['Festgesetzte Grundsteuer', formatEuro(r.tax)], ...figures, ['Beantragter Erlass', formatEuro(r.amount)]].map(([k, v], i, all) => [cell(k!), cell(v!, { alignment: 'right', bold: i === all.length - 1 })]) }, layout: plainTable },
      { text: r.reason || 'Die Nachweise reichen wir auf Anforderung nach.', margin: [0, 10, 0, 8] },
      ...(kind === 'hardship' ? [{ text: property.state === 'HH' ? 'Der Erlass soll gelten, bis der Härtefall wegfällt. Änderungen zeigen wir an.' : 'Wir bitten, auf eine jährliche Wiederholung des Antrags zu verzichten (Art. 8 Abs. 4 Satz 2 BayGrStG).', margin: [0, 0, 0, 8] as [number, number, number, number] }] : []),
      { text: 'Bitte senden Sie den Bescheid an uns.', margin: [0, 0, 0, 14] },
      { text: 'Mit freundlichen Grüßen' },
    ],
  })
}
