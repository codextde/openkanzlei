import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate, formatMonth } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { regions } from '../../../core/payroll/constructionRates.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, type Module, type RouteCtx } from '../../module.ts'
import { moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { type Sheet, type SheetColumn, xlsx } from '../../xlsx.ts'
import { type FundReport, type FundRow, fundReport, holidayAccounts, type HolidayRow } from './construction.ts'
import { trainingRefunds } from './constructionTraining.ts'
import { clientOf, file, month, sheet, yearOf } from './files.ts'
import { payrollSettings } from './settings.ts'

type Kind = NonNullable<SheetColumn['type']>
type Column<T> = [label: string, type: Kind, width: number | '*', value: (r: T) => string | number | null]
const inMonth = (date: string | null, r: FundRow) => (date?.startsWith(r.month) ? date : null)
const withMonth = (r: FundRow, report: FundReport) => (r.month === report.month ? r.name : `${r.name} (Korrektur ${r.month.slice(5)}/${r.month.slice(0, 4)})`)
const base = (report: FundReport): Column<FundRow>[] => [
  ['Name', 'text', '*', (r) => withMonth(r, report)], ['Arbeitnehmer-Nr.', 'text', 57, (r) => r.data.number], ['Eintritt', 'date', 41, (r) => inMonth(r.person.start, r)], ['Austritt', 'date', 41, (r) => inMonth(r.person.end, r)],
]
/** What § 6 Abs. 1 VTV wants to know about blue-collar people every month. */
const workers = (report: FundReport): Column<FundRow>[] => [
  ...base(report), ['Lohngruppe', 'text', 40, (r) => r.data.wageGroup], ['Stundenlohn', 'money', 42, (r) => r.data.rate], ['Bruttolohn', 'money', 42, (r) => r.data.gross], ['Lohnstunden', 'number', 43, (r) => r.data.hours],
  ['Beschäft.-Tage', 'number', 36, (r) => (r.data.whole && r.data.days === 30 ? null : r.data.days)], ['Urlaubstage', 'number', 50, (r) => r.data.vacation.days || null], ['Urlaubsvergütung', 'money', 59, (r) => r.data.vacation.pay || null],
  ...([...report.rows, ...report.corrections].some((r) => r.data.settled) ? [['Abgeltung Altersteilzeit Tage', 'number', 48, (r) => r.data.settled?.days ?? null], ['Abgeltung Altersteilzeit', 'money', 48, (r) => r.data.settled?.paid ?? null]] satisfies Column<FundRow>[] : []),
  ['Krank ohne Lohn Std.', 'number', 40, (r) => r.data.lost.sick || null], ['Kug Std.', 'number', 26, (r) => r.data.lost.short || null], ['S-Kug Std.', 'number', 26, (r) => r.data.lost.season || null],
]
const clerks = (report: FundReport): Column<FundRow>[] => [...base(report), ['Beitrag', 'money', 60, (r) => r.contribution]]
const trainees = (report: FundReport): Column<FundRow>[] => [...base(report), ['Ausbildungsvergütung', 'money', 80, (r) => r.data.gross], ['Urlaubstage', 'number', 50, (r) => r.data.vacation.days || null]]

const groups = (report: FundReport): [string, Column<FundRow>[], FundRow[]][] => {
  const all = [...report.rows, ...report.corrections]
  return ([['Gewerbliche Arbeitnehmer', workers(report), 'worker'], ['Angestellte', clerks(report), 'clerk'], ['Auszubildende', trainees(report), 'trainee']] as const).map(([title, columns, staff]) => [title, columns, all.filter((r) => r.data.staff === staff)])
}
const text = (type: Kind, v: string | number | null): TableCell => (type === 'money' ? moneyCell(v as number | null) : { text: type === 'date' ? formatDate(v as string | null) : typeof v === 'number' ? v.toLocaleString('de-DE') : (v ?? ''), alignment: type === 'number' ? 'right' : 'left' })
const table = <T>(columns: Column<T>[], rows: T[]): Content => ({
  fontSize: 7.5, layout: plainTable, margin: [0, 0, 0, 12],
  table: { headerRows: 1, widths: columns.map((c) => c[2]), body: [columns.map(([label, type]): TableCell => ({ text: label, style: 'th', fontSize: 7, alignment: type === 'money' || type === 'number' ? 'right' : 'left' })), ...rows.map((r) => columns.map(([, type, , value]) => text(type, value(r))))] },
})
const spread = <T>(name: string, title: string[], columns: Column<T>[], rows: T[]): Sheet => ({ name, title, columns: columns.map(([label, type]) => ({ label, type, width: label === 'Name' ? 28 : 16 })), rows: rows.map((r) => columns.map(([, , , value]) => value(r))) })

function needed(db: Db, client: Client, m: string): FundReport {
  const report = fundReport(db, client, m)
  if (!report) throw new AppError('Dieser Betrieb gehört zu keiner Sozialkasse. Sie wählen sie in den Lohn-Einstellungen.')
  if (!report.final) throw new AppError(`${formatMonth(m)} ist noch nicht festgeschrieben.`)
  return report
}
function reportFile(db: Db, client: Client, r: FundReport): Promise<Uint8Array> {
  const s = payrollSettings(client).construction
  const t = r.totals
  const facts: [string, TableCell][] = [
    ['Betriebskontonummer', r.account || '–'], ['Tarifgebiet', regions[s.region]], ['Melden bis', formatDate(r.due.due)], ['Zahlen bis', formatDate(r.payable.due)], ['Bruttolohnsumme gewerblich', moneyCell(t.gross, { alignment: 'left' })],
    ['Sozialkassenbeitrag', moneyCell(t.contribution, { alignment: 'left' })], ...(t.refund ? [['Erstattung Urlaubsvergütung', moneyCell(-t.refund, { alignment: 'left' })] as [string, TableCell], ['Verbleibt', moneyCell(t.contribution - t.refund, { alignment: 'left', bold: true })] as [string, TableCell]] : []), ...(t.levy ? [['Winterbeschäftigungs-Umlage', moneyCell(t.levy, { alignment: 'left' })] as [string, TableCell]] : []),
  ]
  return reportPdf(db, client, {
    title: `Monatsmeldung ${r.fund}`, subtitle: formatMonth(r.month), landscape: true,
    content: [
      { columns: [0, 1].map((side) => ({ layout: plainTable, table: { widths: [150, '*'], body: facts.filter((_, i) => i % 2 === side).map(([label, value]) => [{ text: label, style: 'muted' } as TableCell, value]) } })), columnGap: 24, margin: [0, 0, 0, 14] },
      ...groups(r).filter(([, , rows]) => rows.length).flatMap(([title, columns, rows]): Content[] => [{ text: title, bold: true, margin: [0, 0, 0, 4] }, table(columns, rows)]),
      { text: 'Lohnstunden: bezahlte Stunden mit Überstunden, Feiertagen und Entgeltfortzahlung, ohne Urlaub und Kurzarbeit. Beschäftigungstage stehen nur bei angefangenen Monaten.', style: 'muted', fontSize: 7.5 },
    ],
  })
}

const holidayColumns: Column<HolidayRow>[] = [
  ['Name', 'text', '*', (r) => r.name], ['Rest Vorjahr Tage', 'number', 44, (r) => r.account.last.days], ['Rest Vorjahr', 'money', 52, (r) => r.account.last.pay], ['Beschäft.-Tage', 'number', 44, (r) => r.account.employmentDays], ['Bruttolohn', 'money', 56, (r) => r.account.gross],
  ['Mindestvergütung', 'money', 68, (r) => r.account.minimum], ['Erworben Tage', 'number', 44, (r) => r.account.earned.days], ['Erworben', 'money', 54, (r) => r.account.earned.pay], ['Genommen Tage', 'number', 46, (r) => r.account.taken.days + r.account.lastTaken.days], ['Genommen', 'money', 54, (r) => r.account.taken.pay + r.account.lastTaken.pay],
  ['Offen Tage', 'number', 38, (r) => r.account.open.days + r.account.lastOpen.days], ['Offen', 'money', 54, (r) => r.account.open.pay + r.account.lastOpen.pay],
]

type Refund = { name: string; at: string; year: number; pay: number; tariff: number | null; refund: number }
const refundColumns: Column<Refund>[] = [
  ['Name', 'text', '*', (r) => r.name], ['Monat', 'text', 90, (r) => formatMonth(r.at)], ['Ausbildungsjahr', 'number', 80, (r) => r.year], ['Ausbildungsvergütung', 'money', 100, (r) => r.pay], ['Tarif', 'money', 80, (r) => r.tariff], ['Erstattung', 'money', 100, (r) => r.refund || null],
]

export const constructionRoutes: NonNullable<Module['routes']> = {
  'GET /payroll/:clientId/building-training': (c: RouteCtx) => {
    const client = clientOf(c)
    const y = yearOf(c)
    const { rows: people, scheme } = trainingRefunds(c.db, client, y)
    const rows = people.flatMap((p) => p.months.map((m) => ({ name: p.name, ...m })))
    const name = `Erstattung Ausbildung ${y} ${client.name}`
    if (c.url.searchParams.get('format') === 'xlsx') return sheet(xlsx([spread('Erstattung', [`Erstattung der Ausbildungsvergütung ${y}`, client.name], refundColumns, rows)]), `${name}.xlsx`)
    return file(reportPdf(c.db, client, { title: 'Erstattung der Ausbildungsvergütung', subtitle: String(y), content: [table(refundColumns, rows), { text: `Erstattung zusammen ${formatEuro(rows.reduce((n, r) => n + r.refund, 0))}${scheme ? ` (${scheme.law}${scheme.extra ? `, mit ${scheme.extra} % Sozialaufwand` : ''})` : ''}.`, bold: true }, ...(scheme ? [{ text: scheme.text }] : [])] }), `${name}.pdf`)
  },
  'GET /payroll/:clientId/building-fund': (c: RouteCtx) => {
    const client = clientOf(c)
    const m = month(c)
    const report = needed(c.db, client, m)
    const name = `Monatsmeldung ${report.fund} ${m} ${client.name}`
    if (c.url.searchParams.get('format') !== 'xlsx') return file(reportFile(c.db, client, report), `${name}.pdf`)
    return sheet(xlsx(groups(report).filter(([, , rows], i) => rows.length || i === 0).map(([title, columns, rows]) => spread(title, [`${title}, ${formatMonth(m)}`, client.name], columns, rows))), `${name}.xlsx`)
  },
  'GET /payroll/:clientId/building-holiday': (c: RouteCtx) => {
    const client = clientOf(c)
    const y = yearOf(c)
    const rows = holidayAccounts(c.db, client, y)
    const name = `Urlaubskonten ${y} ${client.name}`
    if (c.url.searchParams.get('format') === 'xlsx') return sheet(xlsx([spread('Urlaubskonten', [`Urlaubskonten ${y}`, client.name], holidayColumns, rows)]), `${name}.xlsx`)
    return file(reportPdf(c.db, client, { title: 'Urlaubskonten', subtitle: String(y), landscape: true, content: table(holidayColumns, rows) }), `${name}.pdf`)
  },
}
