import type { Content, TableCell } from 'pdfmake/interfaces'
import { sum } from '../../../core/money.ts'
import { formatMinutes } from '../../../core/practice/schedule.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { ink, plainTable, renderPdf } from '../../pdf.ts'
import { getPartner } from './docs.ts'
import { amountText, dateText, labels } from './labels.ts'
import { getProject } from './projects.ts'
import type { Language } from './settings.ts'

interface Work {
  times: { projectId: number; project: string; date: string; minutes: number; worker: string; activity: string | null; text: string | null }[]
  expenses: { projectId: number; project: string; date: string; text: string; amount: number }[]
}
function workOf(db: Db, where: string, args: Record<string, string | number>): Work {
  return {
    times: db.all(`SELECT x.projectId, p.name AS project, x.date, x.minutes, w.name AS worker, a.name AS activity, x.text FROM salesTimes x JOIN salesProjects p ON p.id = x.projectId JOIN salesWorkers w ON w.id = x.workerId LEFT JOIN articles a ON a.id = x.articleId WHERE ${where} ORDER BY p.name, x.projectId, x.date, x.id`, args),
    expenses: db.all(`SELECT x.projectId, p.name AS project, x.date, x.text, x.amount FROM salesExpenses x JOIN salesProjects p ON p.id = x.projectId WHERE ${where} ORDER BY p.name, x.projectId, x.date, x.id`, args),
  }
}
export const workOnDoc = (db: Db, docId: number): Work => workOf(db, 'x.docId = $doc', { doc: docId })

/** Who worked when on what, and for how long. No rates: those stand on the invoice. */
function tables({ times, expenses }: Work, language: Language): Content[] {
  const t = labels[language]
  const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
  const right = (text: string, bold = false): TableCell => ({ text, bold, alignment: 'right', noWrap: true })
  const names = new Map([...times, ...expenses].map((x) => [x.projectId, x.project]))
  return [...names].flatMap(([id, name]): Content[] => {
    const [hours, costs] = [times.filter((x) => x.projectId === id), expenses.filter((x) => x.projectId === id)]
    return [
      { text: name, style: 'h2' },
      ...(hours.length ? [{ table: { headerRows: 1, dontBreakRows: true, widths: ['auto', 'auto', '*', 'auto'], body: [
        [th(t.date), th(t.person), th(t.work), th(t.hours, true)],
        ...hours.map((x): TableCell[] => [{ text: dateText(x.date, language), noWrap: true }, x.worker, [x.activity, x.text].filter(Boolean).join(': '), right(formatMinutes(x.minutes))]),
        [{ text: t.sum, bold: true, colSpan: 3 }, '', '', right(formatMinutes(sum(hours.map((x) => x.minutes))), true)],
      ] }, layout: plainTable } as Content] : []),
      ...(costs.length ? [{ margin: [0, hours.length ? 10 : 0, 0, 0], table: { headerRows: 1, dontBreakRows: true, widths: ['auto', '*', 'auto'], body: [
        [th(t.date), th(t.expenses), th(t.amount, true)],
        ...costs.map((x): TableCell[] => [{ text: dateText(x.date, language), noWrap: true }, x.text, right(amountText(x.amount, language))]),
        [{ text: t.sum, bold: true, colSpan: 2 }, '', right(amountText(sum(costs.map((x) => x.amount)), language), true)],
      ] }, layout: plainTable } as Content] : []),
    ]
  })
}

/** Further pages of the invoice. */
export function sheetPages(work: Work, o: { title: string; color: string; language: Language }): Content[] {
  return [{ text: labels[o.language].timeSheet, bold: true, fontSize: 13, color: o.color, pageBreak: 'before' }, { text: o.title, color: ink.muted, margin: [0, 2, 0, 0] }, ...tables(work, o.language)]
}

/** The same on its own: inside an XRechnung, or for the customer to sign. */
export function sheetPdf(client: Client, work: Work, o: { title: string; language: Language; sign?: boolean }): Promise<Uint8Array> {
  const t = labels[o.language]
  return renderPdf({
    info: { title: `${t.timeSheet} ${o.title}`, author: client.name },
    footer: (page: number, pages: number) => ({ margin: [48, 14, 40, 0], text: `${t.page} ${page} / ${pages}`, alignment: 'right', fontSize: 7.5, color: ink.muted }),
    content: [
      { columns: [{ text: t.timeSheet, style: 'title' }, { text: client.name, bold: true, alignment: 'right' }] }, { text: o.title, color: ink.muted, margin: [0, 2, 0, 0] }, ...tables(work, o.language),
      ...(o.sign ? [{ text: t.sign, color: ink.muted, margin: [0, 48, 0, 0] } as Content] : []),
    ],
  })
}

/** Hours and expenses of a project in a span, also what is not billed yet. */
export function projectSheet(db: Db, client: Client, projectId: number, span: { from: string; to: string }): Promise<Uint8Array> {
  const project = getProject(db, client.id, projectId)
  const work = workOf(db, 'x.projectId = $p AND x.billable = 1 AND x.date BETWEEN $from AND $to', { p: projectId, ...span })
  if (work.times.length + work.expenses.length === 0) throw new AppError('In diesem Zeitraum ist nichts erfasst.')
  const days = [...work.times, ...work.expenses].map((x) => x.date).sort()
  const customer = getPartner(db, client.id, project.partnerId)
  const language = db.value<Language>('SELECT language FROM salesCustomers WHERE partnerId = ?', [customer.id]) ?? 'de'
  return sheetPdf(client, work, { title: `${customer.name}, ${dateText(days[0]!, language)} – ${dateText(days.at(-1)!, language)}`, language, sign: true })
}
