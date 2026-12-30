import { today } from '../../../core/dates.ts'
import { billKinds, type Circle, circles, type SalesKind, salesKinds } from '../../../core/einvoice/sales.ts'
import type { Db } from '../../db.ts'
import { paymentStates, type PaymentState, signOf } from './booking.ts'
import { isBilled, progressOf } from './convert.ts'
import { getDoc, type SalesDocRow, type SalesStatus } from './docs.ts'

export interface DocListRow {
  id: number
  kind: SalesKind
  status: SalesStatus
  number: string | null
  date: string
  dueDate: string | null
  validUntil: string | null
  partnerId: number | null
  customer: string
  subject: string | null
  currency: string
  net: number
  gross: number
  /** In euros with sign, for sums. */
  netEuro: number
  grossEuro: number
  sentAt: string | null
  /** draft, open, partial, overdue, paid, cancelled; for other kinds draft, open, accepted, rejected, expired, partly, done. */
  state: 'draft' | PaymentState['state'] | 'cancelled' | 'accepted' | 'rejected' | 'expired' | 'partly' | 'done'
  open: number
}

export function listDocs(db: Db, clientId: number, q: { kinds: SalesKind[]; from?: string; to?: string; partnerId?: number }): DocListRow[] {
  const day = today()
  const states = paymentStates(db, clientId, day)
  const rows = db.all<SalesDocRow & { account: string | null; customer: string | null; subject: string | null }>(
    `SELECT d.*, p.account, p.name AS customer, (SELECT l.name FROM salesLines l WHERE l.docId = d.id AND l.type = 'item' ORDER BY l.position LIMIT 1) AS subject
     FROM salesDocs d LEFT JOIN partners p ON p.id = d.partnerId
     WHERE d.clientId = $clientId AND d.kind IN (SELECT value FROM json_each($kinds)) AND ($from IS NULL OR d.date >= $from) AND ($to IS NULL OR d.date <= $to) AND ($partnerId IS NULL OR d.partnerId = $partnerId)
     ORDER BY d.date DESC, d.id DESC`, { clientId, kinds: JSON.stringify(q.kinds), from: q.from, to: q.to, partnerId: q.partnerId })
  return rows.map((d) => {
    const pay = states(d)
    const sign = signOf(d.kind)
    const state = (): DocListRow['state'] => {
      if (d.status === 'draft' || d.status === 'cancelled') return d.status
      if (pay) return d.kind === 'cancel' ? 'done' : pay.state
      if (d.status !== 'final') return d.status
      if (d.kind === 'quote') return d.validUntil && d.validUntil < day ? 'expired' : 'open'
      if (d.kind === 'order') return progressOf(db, d.id).some((p) => p.delivered > 0 || p.invoiced > 0) ? 'partly' : 'open'
      if (d.kind === 'delivery') return isBilled(db, getDoc(db, clientId, d.id)) ? 'done' : 'open'
      return 'open'
    }
    return {
      id: d.id, kind: d.kind, status: d.status, number: d.number, date: d.date, dueDate: d.dueDate, validUntil: d.validUntil, partnerId: d.partnerId, customer: d.customer ?? '', subject: d.subject, currency: d.currency, net: d.net * sign, gross: d.gross * sign,
      netEuro: d.netEuro * sign, grossEuro: Math.round((d.gross * sign) / (d.fxRate ?? 1)), sentAt: d.sentAt, state: state(), open: pay?.open ?? 0,
    }
  })
}

export interface Summary {
  drafts: number
  open: number
  openCount: number
  overdue: number
  overdueCount: number
  /** Net turnover of the running and the last month. */
  month: number
  lastMonth: number
}
export function summary(db: Db, clientId: number, day = today()): Summary {
  const rows = listDocs(db, clientId, { kinds: billKinds })
  const month = day.slice(0, 7)
  const before = month.endsWith('-01') ? `${Number(month.slice(0, 4)) - 1}-12` : `${month.slice(0, 5)}${String(Number(month.slice(5)) - 1).padStart(2, '0')}`
  const open = rows.filter((r) => ['open', 'partial', 'overdue'].includes(r.state))
  const overdue = open.filter((r) => r.state === 'overdue')
  const turnover = (m: string) => rows.filter((r) => r.status !== 'draft' && r.kind !== 'advance' && r.date.startsWith(m)).reduce((n, r) => n + r.netEuro, 0)
  const total = (list: DocListRow[]) => list.reduce((n, r) => n + r.open, 0)
  return { drafts: rows.filter((r) => r.state === 'draft').length, open: total(open), openCount: open.length, overdue: total(overdue), overdueCount: overdue.length, month: turnover(month), lastMonth: turnover(before) }
}

export interface TurnoverRow {
  key: string
  label: string
  /** Second line: number of the customer or article. */
  note: string | null
  quantity: number | null
  invoices: number
  net: number
  /** Same span one year earlier. */
  before: number
  /** Net less purchase price, where the article has one. */
  margin: number | null
}
const years = (date: string, n: number) => `${Number(date.slice(0, 4)) + n}${date.slice(4)}`.replace(/-02-29$/, '-02-28')

/** Turnover from finished invoices; down payments count with the final invoice. */
export function turnover(db: Db, clientId: number, by: 'customer' | 'article' | 'category' | 'month', from: string, to: string): TurnoverRow[] {
  const run = (a: string, b: string) =>
    db.all<{ key: string; label: string; note: string | null; quantity: number | null; invoices: number; net: number; margin: number | null }>(
      by === 'customer' || by === 'month'
        ? `SELECT ${by === 'customer' ? "CAST(d.partnerId AS TEXT) AS key, p.name AS label, p.account AS note" : "substr(d.date, 1, 7) AS key, substr(d.date, 1, 7) AS label, NULL AS note"}, NULL AS quantity, COUNT(*) FILTER (WHERE d.kind IN ('invoice','final')) AS invoices,
             SUM(CASE d.kind WHEN 'credit' THEN -d.netEuro ELSE d.netEuro END) AS net, NULL AS margin
           FROM salesDocs d JOIN partners p ON p.id = d.partnerId WHERE d.clientId = $c AND d.kind IN ('invoice','final','credit','cancel') AND d.status IN ('final','cancelled') AND d.date BETWEEN $a AND $b
             AND NOT (d.kind = 'cancel' AND (SELECT kind FROM salesDocs s WHERE s.id = d.sourceId) = 'advance') GROUP BY key`
        : `SELECT ${by === 'article' ? "COALESCE('a' || l.articleId, l.name) AS key, COALESCE(a.name, l.name) AS label, a.number AS note" : "COALESCE(a.category, '') AS key, COALESCE(a.category, 'Ohne Gruppe') AS label, NULL AS note"},
             SUM(CASE d.kind WHEN 'credit' THEN -l.quantity ELSE l.quantity END) AS quantity, COUNT(DISTINCT d.id) AS invoices,
             CAST(ROUND(SUM(CASE d.kind WHEN 'credit' THEN -1 ELSE 1 END * l.net * (1.0 - COALESCE(d.discountPercent, 0) / 100) / COALESCE(d.fxRate, 1))) AS INTEGER) AS net,
             CASE WHEN COUNT(a.cost) = COUNT(*) THEN CAST(ROUND(SUM(CASE d.kind WHEN 'credit' THEN -1 ELSE 1 END * (l.net * (1.0 - COALESCE(d.discountPercent, 0) / 100) / COALESCE(d.fxRate, 1) - l.quantity * a.cost))) AS INTEGER) END AS margin
           FROM salesLines l JOIN salesDocs d ON d.id = l.docId LEFT JOIN articles a ON a.id = l.articleId
           WHERE d.clientId = $c AND l.type = 'item' AND d.kind IN ('invoice','final','credit','cancel') AND d.status IN ('final','cancelled') AND d.date BETWEEN $a AND $b
             AND NOT (d.kind = 'cancel' AND (SELECT kind FROM salesDocs s WHERE s.id = d.sourceId) = 'advance') GROUP BY key`,
      { c: clientId, a, b })
  const shift = (key: string) => (by === 'month' ? years(`${key}-01`, 1).slice(0, 7) : key)
  const before = new Map(run(years(from, -1), years(to, -1)).map((r) => [shift(r.key), r]))
  const now = run(from, to)
  const rows = [...now.map((r) => ({ ...r, before: before.get(r.key)?.net ?? 0 })), ...[...before].filter(([key]) => !now.some((r) => r.key === key)).map(([key, r]) => ({ ...r, key, label: by === 'month' ? key : r.label, quantity: r.quantity === null ? null : 0, invoices: 0, before: r.net, net: 0, margin: r.margin === null ? null : 0 }))]
  return by === 'month' ? rows.sort((a, b) => a.key.localeCompare(b.key)) : rows.sort((a, b) => b.net - a.net || b.before - a.before)
}

/** Numbers used per circle and year, with the gaps a tax audit would ask about. */
export function numberReport(db: Db, clientId: number): { circle: Circle; year: number; first: string; last: string; count: number; missing: number }[] {
  const used = db.all<{ kind: SalesKind; year: number; counter: number; number: string }>('SELECT kind, counterYear AS year, counter, number FROM salesDocs WHERE clientId = ? AND counter IS NOT NULL ORDER BY counterYear DESC, counter', [clientId])
  return [...Map.groupBy(used, (d) => `${salesKinds[d.kind].circle} ${d.year}`).values()]
    .map((list) => ({ circle: salesKinds[list[0]!.kind].circle, year: list[0]!.year, first: list[0]!.number, last: list.at(-1)!.number, count: list.length, missing: list.at(-1)!.counter - list[0]!.counter + 1 - list.length }))
    .sort((a, b) => Object.keys(circles).indexOf(a.circle) - Object.keys(circles).indexOf(b.circle))
}
