import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../../core/dates.ts'
import { formatCents } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, fileResponse, type RouteCtx } from '../../module.ts'
import { moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { type Sheet, xlsx, xlsxMime } from '../../xlsx.ts'
import { type FiscalYear, fiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { balances, entryPostings } from '../ledger/service.ts'
import { journal, type JournalQuery } from './journal.ts'
import { type AccountSheet, accountSheet } from './sheet.ts'

/** A PDF beyond this takes minutes and nobody reads it. */
const maxPdfRows = 6000
const tooLong = () => new AppError('Das sind zu viele Zeilen für ein PDF. Bitte einen Monat wählen oder als Excel speichern.')
const saldo = (cents: number) => (cents === 0 ? '0,00' : `${formatCents(Math.abs(cents))} ${cents > 0 ? 'S' : 'H'}`)
const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
const file = (client: Client, title: string, period: string, ending: string) => `${client.number}_${title}_${period}.${ending}`

interface Range {
  client: Client
  year: FiscalYear
  from: string
  to: string
}
function range(c: RouteCtx): Range {
  const client = c.requireClient(Number(c.params.clientId), 'rewe:read')
  const year = fiscalYear(c.db, client.id, Number(c.url.searchParams.get('year')))
  const day = (name: string, fallback: string) => (/^\d{4}-\d\d-\d\d$/.test(c.url.searchParams.get(name) ?? '') ? c.url.searchParams.get(name)! : fallback)
  return { client, year, from: day('from', year.start), to: day('to', year.end) }
}

export async function journalFile(c: RouteCtx): Promise<Response> {
  const { client, year, from, to } = range(c)
  const get = (name: string) => c.url.searchParams.get(name) || undefined
  const query: JournalQuery = { fiscalYearId: year.id, from, to, search: get('search'), account: get('account'), batchId: Number(get('batch')) || undefined, state: (['open', 'locked'] as const).find((s) => s === get('state')) }
  const pdf = c.params.format === 'pdf'
  const { rows, count, amount } = journal(c.db, client, query, { limit: pdf ? maxPdfRows + 1 : 1_000_000, oldestFirst: true })
  const period = `${from}_${to}`
  if (!pdf) return fileResponse(xlsx(journalSheets(c.db, client, rows, `Journal ${formatDate(from)} bis ${formatDate(to)}`)), file(client, 'Journal', period, 'xlsx'), xlsxMime)
  if (rows.length > maxPdfRows) throw tooLong()
  const body: TableCell[][] = [
    [th('Nr.'), th('Datum'), th('Umsatz', true), th(''), th('Konto'), th('BU'), th('Gegenkonto'), th('Belegfeld 1'), th('Belegfeld 2'), th('Buchungstext')],
    ...rows.map((r): TableCell[] => [r.journalNo ?? 'offen', { text: formatDate(r.date), noWrap: true }, moneyCell(r.reversal ? -r.amount : r.amount), r.side, r.account, r.taxKey ?? '', r.contra, r.doc1 ?? '', r.dueDate ? formatDate(r.dueDate) : (r.doc2 ?? ''), r.text ?? '']),
    [{ text: `${count} Buchungen`, colSpan: 2, style: 'sum' }, '', moneyCell(amount, { style: 'sum' }), '', '', '', '', '', '', ''],
  ]
  const content: Content = { table: { headerRows: 1, widths: [32, 50, 62, 8, 42, 22, 50, 82, 56, '*'], body }, layout: plainTable, fontSize: 8 }
  return fileResponse(await reportPdf(c.db, client, { title: 'Journal', subtitle: `${formatDate(from)} bis ${formatDate(to)}`, content, landscape: true }), file(client, 'Journal', period, 'pdf'), 'application/pdf', true)
}

function journalSheets(db: Db, client: Client, rows: ReturnType<typeof journal>['rows'], title: string): Sheet[] {
  const chart = getChart(db, client)
  const name = (nr: string) => chart.get(nr)?.name ?? ''
  const day = { type: 'date' } as const
  return [
    {
      name: 'Journal', title: [title, `${client.name}, Mandant ${client.number}`],
      columns: [
        { label: 'Nr.', type: 'number', width: 8 }, { label: 'Datum', ...day }, { label: 'Umsatz', type: 'money' }, { label: 'S/H', width: 5 }, { label: 'Konto', width: 10 }, { label: 'Kontobezeichnung', width: 30 }, { label: 'BU', width: 6 }, { label: 'Gegenkonto', width: 11 }, { label: 'Bezeichnung Gegenkonto', width: 30 },
        { label: 'Belegfeld 1', width: 18 }, { label: 'Belegfeld 2', width: 14 }, { label: 'Fällig', ...day }, { label: 'Skonto', type: 'money' }, { label: 'Kost1', width: 8 }, { label: 'Kost2', width: 8 }, { label: 'Buchungstext', width: 40 }, { label: 'Stapel', width: 26 }, { label: 'Festgeschrieben', width: 15 },
      ],
      rows: rows.map((r) => [r.journalNo, r.date, r.reversal ? -r.amount : r.amount, r.side, r.account, name(r.account), r.taxKey, r.contra, name(r.contra), r.doc1, r.doc2, r.dueDate, r.discount, r.cost1, r.cost2, r.text, r.batch, r.journalNo ? 'ja' : 'nein']),
    },
    {
      name: 'Soll und Haben',
      columns: [{ label: 'Nr.', type: 'number', width: 8 }, { label: 'Datum', ...day }, { label: 'Belegfeld 1', width: 18 }, { label: 'Konto', width: 10 }, { label: 'Bezeichnung', width: 34 }, { label: 'Soll', type: 'money' }, { label: 'Haben', type: 'money' }, { label: 'Buchungstext', width: 40 }],
      rows: rows.flatMap((r) => entryPostings(db, r.id).map((p) => [r.journalNo, r.date, r.doc1, p.account, name(p.account), p.debit || null, p.credit || null, r.text])),
    },
  ]
}

/** One account, or with ?nr= missing every account that moved. */
export async function sheetFile(c: RouteCtx): Promise<Response> {
  const { client, year, from, to } = range(c)
  const chart = getChart(c.db, client)
  const single = c.url.searchParams.get('nr')
  const numbers = single ? [single] : [...balances(c.db, client.id, year, { to }).keys()].sort((a, b) => a.length - b.length || a.localeCompare(b))
  const sheets = numbers.map((nr) => accountSheet(c.db, client, chart, year, nr, from, to))
  const title = single ? `Konto_${single}` : 'Kontenblätter'
  const period = `${from}_${to}`
  const subtitle = `${formatDate(from)} bis ${formatDate(to)}`
  if (c.params.format !== 'pdf') return fileResponse(xlsx([sheetTable(sheets, client, subtitle)]), file(client, title, period, 'xlsx'), xlsxMime)
  if (sheets.reduce((n, s) => n + s.rows.length, 0) > maxPdfRows) throw tooLong()
  const content = sheets.flatMap((s, i) => sheetPages(s, i > 0))
  return fileResponse(await reportPdf(c.db, client, { title: single ? `Konto ${sheets[0]!.account.nr}` : 'Kontenblätter', subtitle: single ? `${sheets[0]!.account.name}, ${subtitle}` : subtitle, content }), file(client, title, period, 'pdf'), 'application/pdf', true)
}

function sheetPages(s: AccountSheet, gap: boolean): Content[] {
  const line = (label: string, debit: number | null, credit: number | null, balance: number): TableCell[] => [{ text: label, colSpan: 4, style: 'sum' }, '', '', '', moneyCell(debit, { style: 'sum' }), moneyCell(credit, { style: 'sum' }), { text: saldo(balance), alignment: 'right', style: 'sum', noWrap: true }]
  return [
    { text: `${s.account.nr}  ${s.account.name}`, style: 'h2', margin: [0, gap ? 16 : 0, 0, 4], headlineLevel: 1 },
    {
      table: {
        headerRows: 1, widths: [48, 70, '*', 44, 58, 58, 66],
        body: [
          [th('Datum'), th('Beleg'), th('Buchungstext'), th('Gegenkonto'), th('Soll', true), th('Haben', true), th('Saldo', true)],
          line('Anfangssaldo', null, null, s.opening),
          ...s.rows.map((r): TableCell[] => [{ text: formatDate(r.date), noWrap: true }, r.doc1 ?? '', r.text ?? '', r.contra, moneyCell(r.debit || null), moneyCell(r.credit || null), { text: saldo(r.balance), alignment: 'right', noWrap: true }]),
          line('Summen und Saldo', s.debit, s.credit, s.closing),
        ],
      },
      layout: plainTable, fontSize: 8,
    },
  ]
}

function sheetTable(sheets: AccountSheet[], client: Client, subtitle: string): Sheet {
  const rows: Sheet['rows'] = []
  const bold: number[] = []
  const sum = (row: Sheet['rows'][number]) => (bold.push(rows.length), rows.push(row))
  for (const s of sheets) {
    sum([s.account.nr, s.account.name, null, null, null, 'Anfangssaldo', null, null, null, s.opening])
    for (const r of s.rows) rows.push([s.account.nr, s.account.name, r.date, r.journalNo, r.doc1, r.text, r.contra, r.debit || null, r.credit || null, r.balance])
    sum([s.account.nr, s.account.name, null, null, null, 'Summen und Saldo', null, s.debit, s.credit, s.closing])
  }
  return {
    name: 'Kontenblätter', title: [`Kontenblätter ${subtitle}`, `${client.name}, Mandant ${client.number}`],
    columns: [{ label: 'Konto', width: 10 }, { label: 'Bezeichnung', width: 32 }, { label: 'Datum', type: 'date' }, { label: 'Nr.', type: 'number', width: 8 }, { label: 'Belegfeld 1', width: 18 }, { label: 'Buchungstext', width: 40 }, { label: 'Gegenkonto', width: 11 }, { label: 'Soll', type: 'money' }, { label: 'Haben', type: 'money' }, { label: 'Saldo', type: 'money' }],
    rows, bold,
  }
}
