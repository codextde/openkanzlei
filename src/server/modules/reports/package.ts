import { zipSync } from 'fflate'
import { endOfMonth, formatMonth, today } from '../../../core/dates.ts'
import { explainBwa } from '../../../core/reports/explain.ts'
import type { Db } from '../../db.ts'
import { reportPdf } from '../../pdf.ts'
import { AppError, type Client } from '../../module.ts'
import { clientSetting, type FiscalYear, fiscalYearAt } from '../clients/index.ts'
import { saveDocument } from '../files/service.ts'
import { monthsOf } from './data.ts'
import { costChart, moneyChart, resultChart, turnoverChart } from './figures.ts'
import { type PrintOptions, printReport, type ReportKind } from './print.ts'
import { chartRows, printoutContent, type Printout } from './render.ts'
import { bwa } from './service.ts'

export interface PackageItem {
  kind: ReportKind
  options?: PrintOptions
}
export interface PackageSettings {
  items: PackageItem[]
  /** First page: what changed most, in words. */
  explain: boolean
  /** First page: turnover, result, costs and money as charts. */
  charts: boolean
  /** Where it goes. Empty: the address of the client. */
  mailTo: string
}
export const defaultPackage = (client: Pick<Client, 'profitMethod'>): PackageSettings => ({
  items: [{ kind: 'bwa' }, { kind: 'bwaCompare' }, { kind: 'bwaMonths' }, { kind: 'trial', options: { people: false } }, { kind: client.profitMethod === 'euer' ? 'eur' : 'ratios' }],
  explain: true,
  charts: true,
  mailTo: '',
})
export const packageSettings = (client: Client): PackageSettings => clientSetting(client, 'reportPackage', defaultPackage(client))

export interface PackageRequest extends Pick<PackageSettings, 'items' | 'explain' | 'charts'> {
  month: string
  comment?: string | null
}

export function yearOfMonth(db: Db, clientId: number, month: string): FiscalYear {
  const fy = fiscalYearAt(db, clientId, `${month}-01`) ?? fiscalYearAt(db, clientId, endOfMonth(`${month}-01`))
  if (!fy || !monthsOf(fy).includes(month)) throw new AppError(`Für ${formatMonth(month)} gibt es kein Wirtschaftsjahr.`, 'month')
  return fy
}

/** One PDF: a first page with comment and explanation, then the chosen reports. */
export function packagePdf(db: Db, client: Client, request: PackageRequest): Promise<Uint8Array> {
  if (request.items.length === 0) throw new AppError('Bitte mindestens einen Bericht wählen.', 'items')
  const fy = yearOfMonth(db, client.id, request.month)
  const parts = request.items.map((i): Printout => printReport(db, client, fy, i.kind, { charts: !request.charts, ...i.options, month: request.month }))
  const b = bwa(db, client.id, fy, { month: request.month })
  const explained = request.explain ? explainBwa(b) : null
  const comment = request.comment?.trim()
  return reportPdf(db, client, {
    title: `Auswertungen ${formatMonth(request.month)}`,
    subtitle: `Wirtschaftsjahr ${fy.name}`,
    content: [
      ...(comment ? [{ text: 'Anmerkung', style: 'h2' }, { text: comment, fontSize: 10, margin: [0, 0, 0, 8] as [number, number, number, number] }] : []),
      ...(explained ? [{ text: 'Das Wichtigste', style: 'h2' }, { text: explained.title, fontSize: 10, bold: true, margin: [0, 0, 0, 4] as [number, number, number, number] }, { ul: explained.points.map((p) => p.text), fontSize: 10, margin: [0, 0, 0, 8] as [number, number, number, number] }] : []),
      ...(request.charts ? [{ text: 'Das Jahr im Bild', style: 'h2' }, ...chartRows([turnoverChart(b), resultChart(b), costChart(b, 6), moneyChart(db, client, fy, b)])] : []),
      { unbreakable: true, stack: [{ text: 'Inhalt', style: 'h2' }, { ol: parts.map((p) => p.title), fontSize: 10 }] },
      ...parts.flatMap((p) => [
        { text: p.title, fontSize: 13, bold: true, pageBreak: 'before' as const, pageOrientation: p.landscape ? ('landscape' as const) : ('portrait' as const) },
        { text: p.subtitle, style: 'muted', margin: [0, 0, 0, 8] as [number, number, number, number] },
        ...printoutContent(p),
      ]),
    ],
  })
}

export const packageName = (month: string) => `Auswertungen ${formatMonth(month)}`

export interface ReportRun {
  id: number
  clientId: number
  fiscalYearId: number
  month: string
  title: string
  comment: string | null
  documentId: number
  sentTo: string | null
  sentAt: string | null
  publishedAt: string | null
  createdAt: string
  createdBy: number | null
}

/** Files the finished PDF with the documents of the client and remembers it. */
export function filePackage(db: Db, client: Client, request: PackageRequest, bytes: Uint8Array, userId: number | null): ReportRun {
  return db.tx(() => {
    const title = packageName(request.month)
    const documentId = saveDocument(db, { clientId: client.id, name: `${title}.pdf`, mime: 'application/pdf', bytes, kind: 'report', status: 'filed', folder: 'Auswertungen', title, date: today(), source: 'reports', data: { month: request.month }, userId })
    const id = db.insert('reportRuns', { clientId: client.id, fiscalYearId: yearOfMonth(db, client.id, request.month).id, month: request.month, title, comment: request.comment?.trim() || null, documentId, createdAt: new Date().toISOString(), createdBy: userId })
    return getRun(db, client.id, id)
  })
}

export function getRun(db: Db, clientId: number, id: number): ReportRun {
  const run = db.one<ReportRun>('SELECT * FROM reportRuns WHERE id = ? AND clientId = ?', [id, clientId])
  if (!run) throw new AppError('Diesen Bericht gibt es nicht.')
  return run
}

export const mailText = (client: Pick<Client, 'name' | 'contact'>, run: Pick<ReportRun, 'month' | 'comment'>, firm: string) =>
  [`Guten Tag${client.contact ? ` ${client.contact}` : ''},`, '', `im Anhang finden Sie die Auswertungen für ${formatMonth(run.month)}.`, ...(run.comment ? ['', run.comment] : []), '', 'Bei Fragen melden Sie sich gern.', '', 'Freundliche Grüße', firm].join('\n')

export const zipOf = (files: { name: string; bytes: Uint8Array }[]): Uint8Array => {
  const seen = new Map<string, number>()
  return zipSync(Object.fromEntries(files.map(({ name, bytes }) => {
    const count = seen.get(name) ?? 0
    seen.set(name, count + 1)
    return [count ? name.replace(/(\.\w+)$/, ` (${count + 1})$1`) : name, bytes]
  })), { level: 0 })
}
export const fileName = (parts: string[], extension: string) => `${parts.join(' ').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()}.${extension}`
