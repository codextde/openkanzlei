import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import type { Gap } from '../../../core/payroll/payGap.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { letterPdf, plainTable, reportPdf } from '../../pdf.ts'
import { xlsx } from '../../xlsx.ts'
import { type PayGapYear, payGapYear, payRequest, type RequestInput } from './payGap.ts'

const percent = (n: number | null) => (n === null ? 'zu wenige' : `${n.toLocaleString('de-DE', { minimumFractionDigits: 1 }).replace('-', '−')} %`)
const count = (n: number) => n.toLocaleString('de-DE')
const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
const right = (text: string): TableCell => ({ text, alignment: 'right' })

const measures = (y: PayGapYear): [string, Gap][] => [['Gesamtes Entgelt', y.report.total], ['Grundentgelt', y.report.basic], ['Ergänzendes und variables Entgelt, unter denen, die es bekommen', y.report.variable]]
const staffRows = (y: PayGapYear): [string, ...number[]][] => [['Alle', y.staff.all, y.staff.women.all, y.staff.men.all], ['Vollzeit', y.staff.women.fullTime + y.staff.men.fullTime, y.staff.women.fullTime, y.staff.men.fullTime], ['Teilzeit', y.staff.women.partTime + y.staff.men.partTime, y.staff.women.partTime, y.staff.men.partTime]]

/** What is law and what is not yet, in the words of 29.12.2026. */
export const legalState = [
  'In Kraft ist das Entgelttransparenzgesetz vom 30.06.2017. Beschäftigte in Betrieben mit mehr als 200 Beschäftigten können Auskunft über das Entgelt des anderen Geschlechts verlangen (§§ 10 bis 16). Arbeitgeber mit mehr als 500 Beschäftigten, die einen Lagebericht aufstellen, berichten über Gleichstellung und Entgeltgleichheit (§ 21). Kennzahlen zum Entgeltgefälle verlangt dieses Gesetz nicht.',
  'Die Richtlinie (EU) 2023/970 verlangt solche Kennzahlen. Deutschland hätte sie bis 07.06.2026 umsetzen müssen und hat das nicht getan: Der Gesetzentwurf ist nach Auskunft der Bundesregierung vom 03.12.2026 in Vorbereitung (BT-Drs. 21/9572). Nach der Richtlinie berichten Arbeitgeber ab 150 Beschäftigten zum ersten Mal bis 07.06.2027, ab 100 bis 07.06.2031. Dieser Bericht folgt Artikel 9 der Richtlinie und ist bis zu einem Gesetz freiwillig.',
]
const method = (y: PayGapYear) =>
  `Verglichen wird das Entgelt je bezahlter Stunde aus den festgeschriebenen Abrechnungen, so zählen Teilzeit und angefangene Monate nicht als weniger Entgelt. Das Gefälle ist die Differenz in Prozent des Entgelts der Männer, ein Minus heißt: Frauen bekommen mehr. Ergänzend und variabel ist alles neben Gehalt und Stundenlohn, auch Überstunden, Sachbezüge und die Altersversorgung vom Arbeitgeber. Ohne beherrschende Geschäftsführer, Pflichtpraktikanten und Betriebsrentner. Eine Kennzahl steht nur da, wenn mindestens ${y.fewest} Frauen und ${y.fewest} Männer dahinter stehen, damit sich niemand erkennen lässt. Die Zahl kommt aus § 12 Abs. 3 EntgTranspG, die Richtlinie nennt keine.${y.report.others ? ` ${y.report.others} Personen ohne Angabe weiblich oder männlich sind nicht enthalten.` : ''}`

export function payGapPdf(db: Db, client: Client, year: number): Promise<Uint8Array> {
  const y = payGapYear(db, client, year)
  const r = y.report
  return reportPdf(db, client, {
    title: 'Entgelt von Frauen und Männern', subtitle: `Jahr ${year}, ${y.months === 1 ? 'ein abgerechneter Monat' : `${y.months} abgerechnete Monate`}`,
    content: [
      { table: { headerRows: 1, widths: ['*', 90, 90], body: [[th('Entgeltgefälle'), th('Durchschnitt', true), th('Median', true)], ...measures(y).map(([name, g]): TableCell[] => [name, right(percent(g.mean)), right(percent(g.median))])] }, layout: plainTable },
      { table: { headerRows: 1, widths: ['*', 90, 90], body: [[th('Anteil'), th('Frauen', true), th('Männer', true)], ['Mit ergänzendem oder variablem Entgelt', right(percent(r.withVariable.women)), right(percent(r.withVariable.men))], ...(r.quartiles ?? []).map((q, i): TableCell[] => [`${['Unteres', 'Zweites', 'Drittes', 'Oberstes'][i]} Viertel der Entgelte, ${q.people} Personen`, right(percent(q.women)), right(percent(q.men))])] }, layout: plainTable, margin: [0, 14, 0, 0] },
      { text: 'Gruppen mit gleicher oder gleichwertiger Arbeit', style: 'h2' },
      {
        fontSize: 8, layout: plainTable,
        table: {
          headerRows: 1, widths: ['*', 34, 34, 42, 38, 42, 38, 48, 38],
          body: [
            [th('Gruppe'), th('Frauen', true), th('Männer', true), th('Gesamt Ø', true), th('Median', true), th('Grund Ø', true), th('Median', true), th('Variabel Ø', true), th('Median', true)],
            ...r.groups.map((g): TableCell[] => (g.hidden ? [g.name, right(String(g.women)), right(String(g.men)), { text: 'zu wenige Personen', colSpan: 6, style: 'muted', alignment: 'right' }, '', '', '', '', ''] : [g.name, right(String(g.women)), right(String(g.men)), ...[g.total, g.basic, g.variable].flatMap((x) => [right(percent(x.mean)), right(percent(x.median))])])),
          ],
        },
      },
      { text: 'Beschäftigte im Durchschnitt des Jahres (§ 21 Abs. 2 EntgTranspG)', style: 'h2' },
      { table: { headerRows: 1, widths: ['*', 90, 90, 90], body: [[th(''), th('Alle', true), th('Frauen', true), th('Männer', true)], ...staffRows(y).map(([name, ...n]): TableCell[] => [name, ...n.map((x) => right(count(x)))])] }, layout: plainTable },
      { text: 'So ist gerechnet', style: 'h2' }, { text: method(y) },
      { unbreakable: true, stack: [{ text: 'Was gilt (Stand 29.12.2026)', style: 'h2' }, ...legalState.map((text): Content => ({ text, margin: [0, 0, 0, 4] }))] },
    ],
  })
}

export function payGapSheet(db: Db, client: Client, year: number): Uint8Array {
  const y = payGapYear(db, client, year)
  const title = [`Entgelt von Frauen und Männern ${year}`, client.name]
  const col = (label: string) => ({ label, type: 'number' as const, width: 16 })
  return xlsx([
    { name: 'Kennzahlen', title, columns: [{ label: 'Entgeltgefälle in Prozent', width: 60 }, col('Durchschnitt'), col('Median')], rows: measures(y).map(([name, g]) => [name, g.mean, g.median]) },
    { name: 'Anteile', title, columns: [{ label: 'Anteil in Prozent', width: 46 }, col('Frauen'), col('Männer')], rows: [['Mit ergänzendem oder variablem Entgelt', y.report.withVariable.women, y.report.withVariable.men], ...(y.report.quartiles ?? []).map((q, i) => [`Viertel ${i + 1} von unten`, q.women, q.men])] },
    { name: 'Gruppen', title, columns: [{ label: 'Gruppe', width: 40 }, col('Frauen'), col('Männer'), col('Gesamt Ø'), col('Gesamt Median'), col('Grund Ø'), col('Grund Median'), col('Variabel Ø'), col('Variabel Median')], rows: y.report.groups.map((g) => [g.name, g.women, g.men, g.total.mean, g.total.median, g.basic.mean, g.basic.median, g.variable.mean, g.variable.median]) },
    { name: 'Beschäftigte', title, columns: [{ label: 'Durchschnitt des Jahres', width: 30 }, col('Alle'), col('Frauen'), col('Männer')], rows: staffRows(y) },
    { name: 'Hinweise', columns: [{ label: 'Hinweise', width: 120 }], rows: [[method(y)], ...legalState.map((t) => [t])] },
  ])
}

export function payRequestPdf(db: Db, client: Client, input: RequestInput): Promise<Uint8Array> {
  const a = payRequest(db, client, input)
  const others = a.other === 'm' ? 'Männer' : 'Frauen'
  const head = (text: string): Content => ({ text, bold: true, margin: [0, 10, 0, 2] })
  return letterPdf(db, {
    from: { name: client.name, street: client.street, zip: client.zip, city: client.city, email: client.email, phone: client.phone },
    to: { name: a.name, street: a.street, zip: a.zip, city: a.city }, subject: 'Auskunft nach dem Entgelttransparenzgesetz', facts: [['Personalnummer', String(a.number)], ['Ihre Anfrage vom', formatDate(a.received)]],
    content: [
      { text: 'Sie haben Auskunft nach § 10 EntgTranspG verlangt. Unsere Antwort:' },
      head('Vergleichstätigkeit'),
      { text: `${a.group}. Diese Tätigkeit wird ${a.mostlyOther ? '' : 'nicht '}überwiegend von ${a.other === 'm' ? 'Männern' : 'Frauen'} ausgeübt.` },
      head('Kriterien und Verfahren der Entgeltfindung'),
      { text: a.criteria ?? (a.table ? `Das Entgelt richtet sich nach ${a.table}. Die Regelungen können Sie bei uns einsehen.` : 'Das Entgelt ist im Arbeitsvertrag vereinbart.') },
      head('Vergleichsentgelt'),
      a.answer
        ? {
            stack: [
              { table: { widths: ['*', 100], body: [['Durchschnittliches Bruttoentgelt im Monat', a.answer.gross] as [string, number], ...a.answer.parts.map((p): [string, number] => [`Darin ${p.name}`, p.amount])].map(([k, v]): TableCell[] => [k, right(formatEuro(v))]) }, layout: plainTable },
              { text: `Angegeben ist der Median der ${a.people} ${others} mit dieser Tätigkeit im Kalenderjahr ${a.year}, hochgerechnet auf Vollzeit mit ${count(a.fullWeek)} Wochenstunden (§ 11 Abs. 3 EntgTranspG).${a.answer.parts.length ? ' Wer einen Bestandteil nicht bekommt, zählt dabei mit 0 €.' : ''}`, style: 'muted', margin: [0, 4, 0, 0] },
            ],
          }
        : { text: `Ein Vergleichsentgelt geben wir nicht an: Weniger als sechs ${others} üben diese Tätigkeit aus. Zum Schutz ihrer Daten sieht § 12 Abs. 3 EntgTranspG das so vor.` },
      { stack: [{ text: 'Mit freundlichen Grüßen' }, { text: client.name, margin: [0, 34, 0, 0] }], margin: [0, 18, 0, 0] },
    ],
  })
}
