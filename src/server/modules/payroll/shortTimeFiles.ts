import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate, formatMonth } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { forms, shortTimeKinds } from '../../../core/payroll/shortTime.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, type Module, type RouteCtx } from '../../module.ts'
import { ink, moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { xlsx, type SheetColumn } from '../../xlsx.ts'
import { clientOf, file, month, sheet } from './files.ts'
import { payrollSettings } from './settings.ts'
import { type Claim, type ClaimPerson, claims } from './shortTime.ts'

const hours = (n: number) => (n ? n.toLocaleString('de-DE', { maximumFractionDigits: 2 }) : '')
const taxAndRate = (p: ClaimPerson) => (p.figures ? `${['', 'I', 'II', 'III', 'IV', 'V', 'VI'][p.figures.taxClass]} / ${p.figures.rate}` : '')
const perHour = (p: ClaimPerson) => (p.figures && p.hours ? Math.round((p.figures.high - p.figures.low) / (p.hours + (p.figures.sickHours ?? 0))) : null)

interface Column {
  label: string
  width: number | '*'
  type: 'text' | 'number' | 'money'
  value: (p: ClaimPerson, i: number) => string | number | null
  sum?: (c: Claim) => number
}
const person: Column[] = [
  { label: 'Nr.', width: 16, type: 'number', value: (_, i) => i + 1 },
  { label: 'Name, Personalveränderung', width: '*', type: 'text', value: (p) => [p.name, p.change].filter(Boolean).join('\n') },
  { label: 'SV-Nummer', width: 74, type: 'text', value: (p) => p.svNumber },
  { label: 'Faktor', width: 28, type: 'number', value: (p) => p.figures?.factor ?? null },
  { label: 'Ausfall Std.', width: 38, type: 'number', value: (p) => p.hours, sum: (c) => c.sums.hours },
]
const pay: Column[] = [
  { label: 'Soll-Entgelt', width: 52, type: 'money', value: (p) => p.figures?.target ?? null, sum: (c) => c.sums.target },
  { label: 'Ist-Entgelt', width: 52, type: 'money', value: (p) => p.figures?.actual ?? null, sum: (c) => c.sums.actual },
  { label: 'Steuerkl. / Satz', width: 40, type: 'text', value: taxAndRate },
  { label: 'Leistungssatz Soll', width: 50, type: 'money', value: (p) => p.figures?.high ?? null },
  { label: 'Leistungssatz Ist', width: 50, type: 'money', value: (p) => p.figures?.low ?? null },
  { label: 'Je Stunde', width: 38, type: 'money', value: perHour },
]
const benefit: Column = { label: 'Kurzarbeitergeld', width: 68, type: 'money', value: (p) => p.benefit, sum: (c) => c.sums.benefit }
/** Columns of the settlement list, in the order of the official forms Kug 108 and Kug 308. */
const columns = (c: Claim): Column[] =>
  c.kind === 'normal'
    ? [...person, ...pay, benefit]
    : [
        ...person,
        { label: 'MWG Std.', width: 28, type: 'number', value: (p) => p.extra.hours || null, sum: (x) => x.people.reduce((n, p) => n + p.extra.hours, 0) }, { label: 'MWG', width: 38, type: 'money', value: (p) => p.extra.amount || null, sum: (x) => x.sums.extra },
        { label: 'ZWG Std.', width: 28, type: 'number', value: (p) => p.bonus.hours || null, sum: (x) => x.people.reduce((n, p) => n + p.bonus.hours, 0) }, { label: 'ZWG', width: 38, type: 'money', value: (p) => p.bonus.amount || null, sum: (x) => x.sums.bonus },
        ...pay, { label: 'Zusatz-beitrag %', width: 32, type: 'number', value: (p) => p.supplement }, { ...benefit, label: 'S-Kug', width: 48 }, { label: 'SV-Erstattung', width: 48, type: 'money', value: (p) => p.refund, sum: (x) => x.sums.refund },
      ]

const th = (text: string, right: boolean, fontSize?: number): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left', ...(fontSize && { fontSize }) })
/** Eighteen columns on one landscape page. */
const seasonalWidths = [12, '*', 54, 24, 26, 22, 30, 22, 30, 41, 41, 30, 43, 43, 26, 28, 40, 43]
function listTable(c: Claim): Content {
  const all = columns(c)
  const cell = (col: Column, v: string | number | null): TableCell => (col.type === 'money' ? moneyCell(v as number | null) : { text: typeof v === 'number' ? hours(v) : (v ?? ''), alignment: col.type === 'number' ? 'right' : 'left' })
  const sums = all.map((col): TableCell => (col.sum ? (col.type === 'money' ? moneyCell(col.sum(c), { bold: true }) : { text: hours(col.sum(c)), bold: true, alignment: 'right' }) : ''))
  sums[1] = { text: 'Summe', bold: true }
  return { fontSize: c.kind === 'normal' ? 8 : 6.8, table: { headerRows: 1, widths: c.kind === 'normal' ? all.map((col) => col.width) : seasonalWidths, body: [all.map((col) => th(col.label, col.type !== 'text', c.kind === 'normal' ? undefined : 6.5)), ...c.people.map((p, i) => all.map((col) => cell(col, col.value(p, i)))), sums] }, layout: plainTable }
}

const declarations = (c: Claim) => [
  `${shortTimeKinds[c.kind]}${c.kind === 'seasonal' ? ' und ergänzende Leistungen sind' : ' ist'} an die Berechtigten ausgezahlt und die Beiträge sind an die Einzugsstelle abgeführt, oder beides ist veranlasst. Nachzahlungen gehen unverzüglich weiter.`,
  'Erholungsurlaub und verwertbare Arbeitszeitguthaben sind vorrangig eingebracht, um die Kurzarbeit zu vermeiden.',
  ...(c.kind === 'seasonal' ? ['Arbeitszeitguthaben sind in der Schlechtwetterzeit aufgelöst. Seit der letzten Schlechtwetterzeit wurden sie nur für verstetigten Monatslohn, Ausfall durch Witterung oder Qualifizierung verwendet.'] : []),
  'Die Liste enthält nur Personen mit Anspruch. Der Entgeltausfall beruht allein auf den Gründen, die zum Bezug berechtigen.',
  'Die Auszahlung ist bargeldlos oder gegen Einzelquittung erfolgt. Bestreitet jemand die Auszahlung und ist sie nicht nachweisbar, ersetzt der Arbeitgeber der Agentur für Arbeit den Betrag.',
  'Zu Unrecht erhaltene Beträge sind zu erstatten, wenn die Prüfung der Arbeitszeit- und Lohnunterlagen das ergibt.',
  'Die Angaben sind nach bestem Wissen und sorgfältiger Prüfung gemacht. Die Abrechnungsliste ist Teil des Antrags.',
]

function claimPdf(db: Db, client: Client, c: Claim): Promise<Uint8Array> {
  const s = payrollSettings(client)
  const seasonal = c.kind === 'seasonal'
  const working = c.people.filter((p) => p.hours > 0)
  const by = (sex: ClaimPerson['sex']) => String(working.filter((p) => p.sex === sex).length)
  const facts = (rows: [string, string | null | undefined][], label = 190): Content => ({ table: { widths: [label, '*'], body: rows.map(([name, value]) => [{ text: name, color: ink.muted }, value || '–']) }, layout: plainTable, margin: [0, 0, 0, 12] })
  const head = (text: string): Content => ({ text, bold: true, margin: [0, 4, 0, 4] })
  const line = (label: string): Content => ({ stack: [{ text: '\n\n' }, { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 215, y2: 0, lineWidth: 0.6 }] }, { text: label, style: 'muted', fontSize: 7.5 }] })
  const content: Content = [
    { text: c.case?.agency || 'Agentur für Arbeit', margin: [0, 0, 0, 12] },
    { columnGap: 20, columns: [[head('Antrag'), facts([['Kug-Nummer', c.case?.kugNumber], ['Arbeitsausfall-Nummer', c.case?.caseNumber], ['Betriebsnummer', c.case?.companyNumber || s.companyNumber], ...(seasonal ? [['Betriebskontonummer der Umlage', s.construction.account] as [string, string]] : []), ['Art', c.corrected || c.claimed !== null ? 'Korrekturantrag' : 'Erster Antrag für den Monat'], ['Beantragt für', c.case?.department ? `Betriebsabteilung ${c.case.department}` : 'Betrieb']], 100)], [head('Arbeitgeber'), facts([['Name', client.name], ['Anschrift', [client.street, [client.zip, client.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')], ['Telefon', s.phone || client.phone], ['E-Mail', client.email], ['IBAN', client.iban], ['Kreditinstitut', client.bankName], ['Ansprechperson', s.contact || client.contact]], 75)]] },
    head('Angaben zur Leistung'),
    facts([
      ['Abrechnungsmonat', formatMonth(c.month)], ['Beschäftigte insgesamt', String(c.employed)], ['Kurzarbeitende', `${working.length} (männlich ${by('m')}, weiblich ${by('w')}, divers ${by('d')}, ohne Angabe ${by('x')})`],
      ['Summe Soll-Entgelt', formatEuro(c.sums.target)], ['Summe Ist-Entgelt', formatEuro(c.sums.actual)], [seasonal ? 'Saison-Kurzarbeitergeld' : 'Kurzarbeitergeld', formatEuro(c.sums.benefit)],
      ...(seasonal ? ([['Erstattung der Beiträge zur Sozialversicherung', formatEuro(c.sums.refund)], ['Mehraufwands-Wintergeld', formatEuro(c.sums.extra)], ['Zuschuss-Wintergeld', formatEuro(c.sums.bonus)], ['Gesamtbetrag', formatEuro(c.sums.total)]] as [string, string][]) : []),
      ['Eingang bei der Agentur spätestens', formatDate(c.deadline)],
    ]),
    head('Erklärung des Arbeitgebers'),
    { ul: declarations(c), fontSize: 8, margin: [0, 0, 0, 4] },
    { columns: [line('Ort, Datum'), line('Unterschrift des Arbeitgebers')], columnGap: 24, unbreakable: true },
    ...(c.case?.council ? [{ columns: [{ text: '\n\nDer Antrag wird befürwortet.', fontSize: 8 }, line('Unterschrift der Betriebsvertretung')], columnGap: 24, unbreakable: true } as Content] : []),
    { text: 'Abrechnungsliste', style: 'title', fontSize: 12, bold: true, pageBreak: 'before', pageOrientation: 'landscape', margin: [0, 0, 0, 2] },
    { text: [`${formatMonth(c.month)}, Kug-Nummer ${c.case?.kugNumber || '–'}, Arbeitsausfall-Nummer ${c.case?.caseNumber || '–'}, Betriebsnummer ${c.case?.companyNumber || s.companyNumber || '–'}`], style: 'muted', margin: [0, 0, 0, 8] },
    listTable(c),
    { text: `Satz 1: 67 % mit Kind, Satz 2: 60 %. Soll-Entgelt ohne Mehrarbeit, Ist-Entgelt mit Mehrarbeit, beide ohne Einmalzahlungen und nicht gerundet. Inhalt nach ${seasonal ? `${forms.saisonAntrag}, und ${forms.saisonListe}` : `${forms.antrag}, und ${forms.liste}`}.`, style: 'muted', fontSize: 7.5, margin: [0, 8, 0, 0] },
  ]
  return reportPdf(db, client, { title: `Antrag auf ${shortTimeKinds[c.kind]}`, subtitle: formatMonth(c.month), content })
}

function claimSheet(client: Client, c: Claim): Uint8Array {
  const all = columns(c)
  const cols: SheetColumn[] = all.map((col) => ({ label: col.label.replace('-beitrag', 'beitrag'), type: col.type, width: col.label.startsWith('Name') ? 34 : col.type === 'text' ? 18 : 14 }))
  const rows = c.people.map((p, i) => all.map((col) => { const v = col.value(p, i); return typeof v === 'string' ? v.replace('\n', ', ') : v }))
  return xlsx([{ name: 'Abrechnungsliste', title: [`Abrechnungsliste ${shortTimeKinds[c.kind]} ${formatMonth(c.month)}`, client.name, `Kug-Nummer ${c.case?.kugNumber ?? '–'}, Betriebsnummer ${c.case?.companyNumber ?? '–'}`], columns: cols, rows: [...rows, all.map((col, i) => (i === 1 ? 'Summe' : (col.sum?.(c) ?? null)))], bold: [rows.length] }])
}

export const shortTimeRoutes: NonNullable<Module['routes']> = {
  'GET /payroll/:clientId/short-time': (c: RouteCtx) => {
    const client = clientOf(c)
    const m = month(c)
    const key = c.url.searchParams.get('key')
    const claim = claims(c.db, client, m, m).find((x) => x.key === key)
    if (!claim) throw new AppError('Für diesen Monat gibt es keinen Anspruch.', undefined, 404)
    const name = `${shortTimeKinds[claim.kind]} ${m} ${client.name}`
    return c.url.searchParams.get('format') === 'xlsx' ? sheet(claimSheet(client, claim), `${name}.xlsx`) : file(claimPdf(c.db, client, claim), `${name}.pdf`)
  },
}
