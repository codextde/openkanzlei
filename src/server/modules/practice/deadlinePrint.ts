import type { TableCell } from 'pdfmake/interfaces'
import { addDays, formatDate, today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { AppError, fileResponse, type RouteCtx } from '../../module.ts'
import { notify } from '../portal/service.ts'
import { getSetting, setSetting } from '../system/settings.ts'
import { deadlineSql, type DeadlineView } from './deadlines.ts'
import { firmReport } from './pdf.ts'
import { inOffice, inSight, mustSee, seen } from './rights.ts'
import { deadlineKinds } from './service.ts'
import { standInFor } from './standIn.ts'

const states = { open: 'offen', check: 'zweite Prüfung', done: 'erledigt', void: 'gestrichen' } as const

/** The day's list for the desk: overdue, due today, Vorfristen, the week ahead. */
async function dayList(c: RouteCtx): Promise<Response> {
  inOffice(c)
  const day = c.url.searchParams.get('day') ?? today()
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) throw new AppError('Das Datum stimmt nicht.')
  const userId = Number(c.url.searchParams.get('userId')) || null
  const rows = c.db.all<DeadlineView>(`${deadlineSql} WHERE ${inSight('d.clientId', 'd.userId, d.createdBy')} AND d.status IN ('open','check') AND (d.due <= $week OR d.notice <= $day) AND ($userId IS NULL OR d.userId = $userId) ORDER BY d.due, c.number`, { seen: seen(c), day, week: addDays(day, 7), userId })
  const sections: [string, DeadlineView[]][] = [
    ['Überfällig', rows.filter((r) => r.due < day)], ['Heute fällig', rows.filter((r) => r.due === day)], ['Vorfrist erreicht', rows.filter((r) => r.due > day && r.notice <= day)], ['In den nächsten sieben Tagen', rows.filter((r) => r.due > day && r.notice > day)],
  ]
  const body = sections.flatMap(([title, list]): TableCell[][] =>
    list.length === 0 ? [] : [[{ text: `${title} (${list.length})`, bold: true, colSpan: 6, margin: [0, 8, 0, 2] }, '', '', '', '', ''], ...list.map((r): TableCell[] => [{ text: formatDate(r.due), bold: Boolean(r.strict) }, { text: r.clientName ? `${r.clientNumber} ${r.clientName}` : 'Kanzlei' }, { stack: [r.title, ...(r.strict ? [{ text: 'Ausschlussfrist', style: 'muted', fontSize: 7.5 }] : [])] }, r.userName ?? '', states[r.status], ''])],
  )
  const pdf = await firmReport(c.db, { title: `Fristen am ${formatDate(day)}`, subtitle: `${rows.length} offene Fristen`, landscape: true, head: ['Frist', 'Mandant', 'Wofür', 'Zuständig', 'Stand', 'Erledigt, Zeichen'], widths: [58, 190, '*', 95, 70, 100], rows: body, after: { text: 'Geprüft am Tagesende: ______________________________', margin: [0, 28, 0, 0] } })
  return fileResponse(pdf, `Fristen ${day}.pdf`, 'application/pdf', true)
}

/** The book with its whole history, for the auditor of the firm's own quality. */
async function bookPdf(c: RouteCtx): Promise<Response> {
  inOffice(c)
  const from = c.url.searchParams.get('from') ?? `${today().slice(0, 4)}-01-01`
  const to = c.url.searchParams.get('to') ?? today()
  const clientId = Number(c.url.searchParams.get('clientId')) || null
  mustSee(c, clientId, 'read')
  const rows = c.db.all<DeadlineView>(`${deadlineSql} WHERE ${inSight('d.clientId', 'd.userId, d.createdBy')} AND d.due >= $from AND d.due <= $to AND ($clientId IS NULL OR d.clientId = $clientId) ORDER BY d.due, c.number LIMIT 3000`, { seen: seen(c), from, to, clientId })
  const log = Map.groupBy(c.db.all<{ deadlineId: number; at: string; action: string; reason: string | null; name: string | null }>("SELECT l.*, u.name FROM deadlineLog l JOIN deadlines d ON d.id = l.deadlineId LEFT JOIN users u ON u.id = l.userId WHERE d.due >= ? AND d.due <= ? AND l.action <> 'created' ORDER BY l.id", [from, to]), (l) => l.deadlineId)
  const pdf = await firmReport(c.db, {
    title: 'Fristenkontrollbuch', subtitle: `${formatDate(from)} bis ${formatDate(to)}`, landscape: true, head: ['Frist', 'Vorfrist', 'Mandant', 'Art', 'Wofür', 'Zuständig', 'Stand', 'Verlauf'], widths: [50, 50, 120, 80, '*', 70, 55, 190],
    rows: rows.map((r) => [
      formatDate(r.due), formatDate(r.notice), r.clientName ?? 'Kanzlei', deadlineKinds[r.kind], r.title, r.userName ?? '', states[r.status],
      { fontSize: 7.5, stack: (log.get(r.id) ?? []).map((l) => `${formatDate(l.at.slice(0, 10))} ${logNames[l.action] ?? l.action}${l.name ? `, ${l.name}` : ''}${l.reason ? `: ${l.reason}` : ''}`) },
    ]),
  })
  return fileResponse(pdf, `Fristenbuch ${from} bis ${to}.pdf`, 'application/pdf', true)
}
const logNames: Record<string, string> = { moved: 'verlegt', changed: 'geändert', assigned: 'zugewiesen', done: 'erledigt', checked: 'zweite Prüfung', reopened: 'wieder geöffnet', struck: 'gestrichen', extensionRequested: 'Verlängerung beantragt', extensionGranted: 'Verlängerung bewilligt', extensionRejected: 'Verlängerung abgelehnt' }

export const deadlineRoutes = { 'GET /practice/deadlines/day.pdf': dayList, 'GET /practice/deadlines/book.pdf': bookPdf }

/** Once a morning everybody hears about their own deadlines. */
export function notifyDeadlines(db: Db): void {
  const now = today()
  const hour = Number(new Date().toLocaleString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', hour12: false }).slice(0, 2))
  if (hour < 6 || getSetting(db, 'practice.notified', '') === now) return
  setSetting(db, 'practice.notified', now)
  const rows = db.all<{ userId: number; due: number; late: number; notice: number }>(
    "SELECT userId, SUM(due = $now) AS due, SUM(due < $now) AS late, SUM(notice = $now AND due > $now) AS notice FROM deadlines WHERE status = 'open' AND userId IS NOT NULL AND notice <= $now GROUP BY userId", { now })
  for (const r of rows) {
    const parts = [r.late && `${r.late} überfällig`, r.due && `${r.due} heute fällig`, r.notice && `${r.notice} Vorfristen`].filter(Boolean)
    if (!parts.length) continue
    notify(db, { userId: r.userId, title: `Fristen: ${parts.join(', ')}`, href: '/fristen' })
    const standIn = standInFor(db, r.userId, now)
    if (standIn) notify(db, { userId: standIn, title: `Fristen in Vertretung: ${parts.join(', ')}`, text: db.value<string>('SELECT name FROM users WHERE id = ?', [r.userId]) ?? undefined, href: '/fristen' })
  }
}
