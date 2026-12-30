import { z } from 'zod'
import { addDays, today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { fileResponse, type RouteCtx, siteAdmin, type User, zDate, zId } from '../../module.ts'
import { csv } from './csv.ts'
import { requireSiteAdmin } from './firm.ts'

/**
 * Who has looked at a document, a payslip or a report. app.ts calls noteFile() for every file it hands out and noteScreen() for the
 * pages below, so that no module has to think of it. One line for a person, a thing and a day.
 */
export const viewKinds = { document: 'Dokument', payslip: 'Lohn und Personal', report: 'Auswertung' } as const
export type ViewKind = keyof typeof viewKinds
/** A year is enough to answer who has seen something; longer would be a record of how people work. */
export const viewDays = 365

const screens: Record<string, [ViewKind, string]> = {
  'payroll.slip': ['payslip', 'Lohnabrechnung'], 'hr.myPay': ['payslip', 'Eigene Lohnabrechnungen'],
  'reports.bwa': ['report', 'Betriebswirtschaftliche Auswertung'], 'reports.trial': ['report', 'Summen und Salden'], 'reports.statement': ['report', 'Bilanz und GuV'], 'reports.eur': ['report', 'Einnahmen-Überschuss-Rechnung'], 'closing.report': ['report', 'Jahresabschluss'],
}
/** First part of the address of a file. What is not here is a report; null stays out, there is nothing of a client in it. */
const parts: Record<string, ViewKind | null> = {
  files: 'document', documents: 'document', portal: 'document', exchange: 'document', legal: 'document', practice: 'document', clients: 'document', payroll: 'payslip', hr: 'payslip', system: null, assistant: null, ledger: null,
}
/** Files whose address does not name the client. */
const owners: [prefix: string, sql: string, param: string][] = [
  ['/hr/me/', 'SELECT clientId FROM employees WHERE id = ?', 'job'], ['/exchange/room/', 'SELECT clientId FROM exchangeAuditors WHERE id = ?', 'room'], ['/legal/matters/', 'SELECT clientId FROM legalMatters WHERE id = ?', 'id'],
  ['/practice/invoices/', 'SELECT clientId FROM feeInvoices WHERE id = ?', 'id'], ['/practice/post/', 'SELECT clientId FROM postItems WHERE id = ?', 'id'], ['/practice/offers/', 'SELECT clientId FROM offers WHERE id = ?', 'id'], ['/clients/intakes/', 'SELECT clientId FROM intakes WHERE id = ?', 'id'],
]

function note(db: Db, user: User, clientId: number | null, kind: ViewKind, entityId: string, title: string): void {
  const now = new Date().toISOString()
  db.run(
    'INSERT INTO viewLog (day, at, lastAt, userId, clientId, entity, entityId, title) VALUES ($day, $now, $now, $userId, $clientId, $kind, $entityId, $title) ON CONFLICT DO UPDATE SET count = count + 1, lastAt = excluded.lastAt, title = excluded.title',
    { day: today(), now, userId: user.id, clientId, kind, entityId: entityId.slice(0, 200), title: title.slice(0, 200) })
}

export function noteFile(db: Db, user: User, pattern: string, params: Record<string, string>, response: Response): void {
  const path = pattern.slice(pattern.indexOf('/'))
  const part = path.split('/')[1]!
  const kind = part in parts ? parts[part] : 'report'
  if (!kind || path.endsWith('/logo')) return
  const name = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get('content-disposition') ?? '')?.[1]
  const owner = owners.find(([prefix]) => path.startsWith(prefix))
  const clientId = Number(params.clientId ?? params.client) || (owner ? db.value<number>(owner[1], [params[owner[2]]!]) : null)
  const rest = Object.entries(params).filter(([key]) => key !== 'clientId' && key !== 'client').map(([, value]) => value).join('/')
  // The same document counts as one, wherever it is opened.
  const id = ['/files/', '/documents/', '/portal/', '/exchange/room/'].some((x) => path.startsWith(x)) && params.id ? params.id : `${path.split('/:')[0]!.slice(1)}/${rest}`
  note(db, user, clientId, kind, id, name ? decodeURIComponent(name) : viewKinds[kind])
}

export function noteScreen(db: Db, user: User, proc: string, clientId: number | undefined, input: unknown): void {
  const [kind, title] = screens[proc] ?? []
  if (!kind || !title) return
  const { id } = (input ?? {}) as { id?: unknown }
  note(db, user, clientId ?? null, kind, typeof id === 'number' ? `${proc}/${id}` : proc, title)
}

export const forgetViews = (db: Db): void => void db.run('DELETE FROM viewLog WHERE day < ?', [addDays(today(), -viewDays)])

const zFilter = { clientId: zId.optional(), userId: zId.optional(), kind: z.enum(Object.keys(viewKinds) as [ViewKind]).optional(), from: zDate.optional(), to: zDate.optional(), text: z.string().max(200).optional() }
type Filter = z.output<z.ZodObject<typeof zFilter>>
export interface ViewRow {
  id: number
  day: string
  at: string
  lastAt: string
  user: string | null
  userKind: User['kind'] | null
  client: string | null
  clientNumber: number | null
  kind: ViewKind
  title: string
  count: number
}
const log = 'viewLog v LEFT JOIN users u ON u.id = v.userId LEFT JOIN clients c ON c.id = v.clientId'
const here = '($site IS NULL OR c.siteId = $site OR (v.clientId IS NULL AND u.siteId = $site))'

const search = (db: Db, site: number | null, f: Filter, limit: number): ViewRow[] =>
  db.all<ViewRow>(
    `SELECT v.id, v.day, v.at, v.lastAt, u.name AS user, u.kind AS userKind, c.name AS client, c.number AS clientNumber, v.entity AS kind, v.title, v.count FROM ${log}
     WHERE ${here} AND ($clientId IS NULL OR v.clientId = $clientId) AND ($userId IS NULL OR v.userId = $userId) AND ($kind IS NULL OR v.entity = $kind) AND ($from IS NULL OR v.day >= $from) AND ($to IS NULL OR v.day <= $to)
       AND ($text IS NULL OR v.title LIKE $text ESCAPE '\\' OR c.name LIKE $text ESCAPE '\\' OR u.name LIKE $text ESCAPE '\\') ORDER BY v.day DESC, v.lastAt DESC LIMIT $limit`,
    { site, clientId: f.clientId, userId: f.userId, kind: f.kind, from: f.from, to: f.to, text: f.text ? `%${f.text.replace(/[\\%_]/g, '\\$&')}%` : null, limit })

export const viewApi = {
  views: siteAdmin({ ...zFilter, limit: z.number().int().min(1).max(1000).default(100) }, (c, { limit, ...f }) => search(c.db, c.user.siteId, f, limit)),
  viewPeople: siteAdmin({}, (c) => c.db.all<{ id: number; name: string }>(`SELECT DISTINCT u.id, u.name FROM ${log} WHERE ${here} AND u.id IS NOT NULL ORDER BY u.name`, { site: c.user.siteId })),
}

export function viewCsv(c: RouteCtx): Response {
  requireSiteAdmin(c)
  const raw = Object.fromEntries([...c.url.searchParams].filter(([, v]) => v !== ''))
  const filter = z.object({ ...zFilter, clientId: z.coerce.number().optional(), userId: z.coerce.number().optional() }).parse(raw)
  const rows = search(c.db, c.user.siteId, filter, 1_000_000)
  c.audit('export', 'viewLog', null, { ...filter, rows: rows.length })
  return fileResponse(csv(['Tag', 'Zuerst (UTC)', 'Zuletzt (UTC)', 'Person', 'Mandantennummer', 'Mandant', 'Art', 'Was', 'Wie oft'], rows.map((r) => [r.day, r.at, r.lastAt, r.user, r.clientNumber, r.client, viewKinds[r.kind], r.title, r.count])), 'Einsicht.csv', 'text/csv; charset=utf-8')
}
