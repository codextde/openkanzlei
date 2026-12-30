import { z } from 'zod'
import { addDays, addMonths, diffDays, formatDate, today } from '../../../core/dates.ts'
import { formatEuro, round } from '../../../core/money.ts'
import { formatMinutes } from '../../../core/practice/schedule.ts'
import { isWorkday } from '../../../core/tax/deadlines.ts'
import { loadUser, visibleClients } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, firm, type User, zDate } from '../../module.ts'
import { notify } from '../portal/service.ts'
import { getSetting, setSetting } from '../system/settings.ts'
import { engagementSql, type EngagementView } from './engagements.ts'
import { wipSql } from './feeData.ts'
import { openSql } from './fees.ts'
import { monthlyKinds, type watchKinds } from './kinds.ts'
import { placeOf } from './place.ts'
import { mustLeadFirm } from './rights.ts'
import type { DeadlineRow } from './service.ts'
import { standInFor } from './standIn.ts'

export const watchSchema = `CREATE TABLE watchMutes (key TEXT PRIMARY KEY, until TEXT NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL, by INTEGER);`

export interface WatchSettings {
  /** Percent of the planned hours. */
  budget: number
  /** Age of work that nobody has billed. */
  unbilledDays: number
  /** Days an invoice is overdue. */
  feeDays: number
  /** How far ahead deadlines are looked at. */
  deadlineDays: number
  /** Lowest share of the fee that remains after the cost of the hours, in percent. */
  margin: number
  /** Tell the management every morning about what is new. */
  tell: boolean
}
export const usualWatch: WatchSettings = { budget: 90, unbilledDays: 60, feeDays: 14, deadlineDays: 7, margin: 25, tell: true }
export const watchSettings = (db: Db): WatchSettings => ({ ...usualWatch, ...getSetting<Partial<WatchSettings>>(db, 'practice.watch', {}) })

export interface Warning {
  /** Stays the same as long as the matter is the same, so that it can be put aside. */
  key: string
  kind: keyof typeof watchKinds
  level: 'warn' | 'bad'
  clientId: number | null
  client: string
  title: string
  detail: string
  /** Money at stake, where there is any. */
  amount: number | null
  href: string
}

const all = (list: number[]) => JSON.stringify(list)

/** Hours: work of a whole year is measured against the part of the year that has passed. */
function budgets(db: Db, clients: string, s: WatchSettings, now: string): Warning[] {
  const month = Number(now.slice(5, 7))
  const year = Number(now.slice(0, 4))
  return db.all<EngagementView>(`${engagementSql} WHERE e.status <> 'done' AND e.budgetMinutes > 0 AND e.year <= ? AND e.clientId IN (SELECT value FROM json_each(?))`, [year, clients]).flatMap((e): Warning[] => {
    const monthly = monthlyKinds.includes(e.kind) && e.year === year
    const planned = monthly ? (e.budgetMinutes * month) / 12 : e.budgetMinutes
    const share = (e.minutes / planned) * 100
    const over = e.minutes > e.budgetMinutes
    if (!(over || (monthly ? share > 100 : share >= s.budget))) return []
    const lost = e.billing === 'hours' ? null : round(((e.minutes - planned) * e.cost) / Math.max(1, e.minutes))
    return [{ key: `budget:${e.id}`, kind: 'budget', level: over ? 'bad' : 'warn', clientId: e.clientId, client: e.clientName, title: e.title, detail: `${formatMinutes(e.minutes)} von ${formatMinutes(round(planned))} Stunden${monthly ? ' bis heute geplant' : ''}, ${Math.floor(share)} %`, amount: lost !== null && lost > 0 ? lost : null, href: `/auftraege?id=${e.id}` }]
  })
}

function unbilled(db: Db, clients: string, s: WatchSettings, now: string): Warning[] {
  const before = addDays(now, -s.unbilledDays)
  return db
    .all<{ clientId: number; name: string; value: number; oldest: string }>(`SELECT w.clientId, c.name, CAST(ROUND(SUM(w.minutes * w.rate / 60.0)) AS INTEGER) AS value, MIN(w.date) AS oldest FROM workTimes w JOIN clients c ON c.id = w.clientId LEFT JOIN engagements e ON e.id = w.engagementId
      WHERE ${wipSql} AND w.clientId IN (SELECT value FROM json_each(?)) GROUP BY w.clientId HAVING oldest < ? AND value > 0`, [clients, before])
    .map((r) => ({ key: `unbilled:${r.clientId}`, kind: 'unbilled', level: diffDays(r.oldest, now) > 2 * s.unbilledDays ? 'bad' : 'warn', clientId: r.clientId, client: r.name, title: 'Arbeit nicht abgerechnet', detail: `älteste Stunde vom ${formatDate(r.oldest)}`, amount: r.value, href: '/honorare?ansicht=laufend' }))
}

function fees(db: Db, clients: string, s: WatchSettings, now: string): Warning[] {
  const open = db.all<{ clientId: number; name: string; due: string; open: number; level: number }>(`SELECT i.clientId, c.name, i.due, i.dunningLevel AS level, ${openSql} AS open FROM feeInvoices i JOIN clients c ON c.id = i.clientId WHERE i.status = 'issued' AND i.kind <> 'credit' AND i.due < ? AND open > 0 AND i.clientId IN (SELECT value FROM json_each(?)) ORDER BY i.due`, [addDays(now, -s.feeDays), clients])
  return [...Map.groupBy(open, (r) => r.clientId)].map(([clientId, rows]) => {
    const days = diffDays(rows[0]!.due, now)
    const level = Math.max(...rows.map((r) => r.level))
    return { key: `fees:${clientId}`, kind: 'fees', level: days >= 60 || level >= 2 ? 'bad' : 'warn', clientId, client: rows[0]!.name, title: rows.length === 1 ? 'Eine Rechnung überfällig' : `${rows.length} Rechnungen überfällig`, detail: `seit ${days} Tagen${level ? `, ${level}. Mahnung` : ', noch nicht gemahnt'}`, amount: rows.reduce((n, r) => n + r.open, 0), href: '/honorare?ansicht=mahnen' }
  })
}

/** Overdue, without anybody who does it, or without what it takes. */
function deadlines(db: Db, clients: string, s: WatchSettings, now: string): Warning[] {
  const until = addDays(now, s.deadlineDays)
  const rows = db.all<DeadlineRow & { clientName: string | null; userName: string | null; waiting: number }>(
    `SELECT d.*, c.name AS clientName, u.name AS userName,
       EXISTS (SELECT 1 FROM engagements e LEFT JOIN engagementMonths m ON m.engagementId = e.id WHERE e.clientId = d.clientId AND e.status <> 'done' AND (
         (d.kind IN ('ustva','zm') AND e.kind = 'bookkeeping' AND m.status = 'waiting' AND m.month < substr(d.due, 1, 7) AND m.month >= substr(date(d.due, '-3 months'), 1, 7))
         OR (d.kind IN ('return','accounts') AND e.kind = CASE d.kind WHEN 'return' THEN 'returns' ELSE 'accounts' END AND e.status = 'waiting'))) AS waiting
     FROM deadlines d LEFT JOIN clients c ON c.id = d.clientId LEFT JOIN users u ON u.id = d.userId
     WHERE d.status = 'open' AND d.due <= $until AND (d.clientId IS NULL OR d.clientId IN (SELECT value FROM json_each($clients))) ORDER BY d.due`, { until, clients })
  const away = Map.groupBy(db.all<{ userId: number; start: string; end: string }>('SELECT userId, start, "end" FROM staffAbsences WHERE half = 0 AND "end" >= ? AND start <= ?', [now, until]), (a) => a.userId)
  const place = placeOf(db, null)
  return rows.flatMap((d): Warning[] => {
    const days: string[] = []
    for (let day = now; day <= d.due; day = addDays(day, 1)) if (isWorkday(day, place)) days.push(day)
    const absent = d.userId !== null && days.length > 0 && days.every((day) => away.get(d.userId!)?.some((a) => a.start <= day && a.end >= day))
    const standIn = absent ? days.map((day) => standInFor(db, d.userId!, day)).find((id) => id !== null) ?? null : null
    const reason = d.due < now ? `seit ${diffDays(d.due, now)} Tagen überfällig` : d.userId === null ? 'niemand zuständig' : absent && standIn === null ? `${d.userName} ist bis dahin nicht da` : d.waiting ? 'Unterlagen fehlen noch' : null
    return reason ? [{ key: `deadline:${d.id}`, kind: 'deadline', level: d.due < now || d.strict || (absent && !d.waiting) ? 'bad' : 'warn', clientId: d.clientId, client: d.clientName ?? 'Kanzlei', title: d.title, detail: `${formatDate(d.due)}, ${reason}`, amount: null, href: `/fristen?id=${d.id}` }] : []
  })
}

/** What twelve months brought and cost, with the work that is still to be billed. */
export function margins(db: Db, clients: string, now: string): { clientId: number; name: string; income: number; cost: number; minutes: number }[] {
  const from = addMonths(now, -12)
  return db.all(
    `SELECT c.id AS clientId, c.name, t.minutes, CAST(ROUND(t.cost) AS INTEGER) AS cost, COALESCE((SELECT SUM(net) FROM feeInvoices WHERE clientId = c.id AND status = 'issued' AND kind <> 'advance' AND date > $from), 0)
       + COALESCE((SELECT CAST(ROUND(SUM(w.minutes * w.rate / 60.0)) AS INTEGER) FROM workTimes w LEFT JOIN engagements e ON e.id = w.engagementId WHERE w.clientId = c.id AND w.date > $from AND ${wipSql}), 0) AS income
     FROM clients c JOIN (SELECT clientId, SUM(minutes) AS minutes, SUM(minutes * cost / 60.0) AS cost FROM workTimes WHERE date > $from GROUP BY clientId) t ON t.clientId = c.id WHERE c.id IN (SELECT value FROM json_each($clients))`, { from, clients })
}
const thin = (db: Db, clients: string, s: WatchSettings, now: string): Warning[] =>
  margins(db, clients, now).flatMap((r): Warning[] => {
    // A few hours say nothing about a client.
    if (r.minutes < 600) return []
    const share = r.income > 0 ? Math.round(((r.income - r.cost) / r.income) * 100) : -100
    return share >= s.margin ? [] : [{ key: `margin:${r.clientId}:${now.slice(0, 4)}`, kind: 'margin', level: r.income < r.cost ? 'bad' : 'warn', clientId: r.clientId, client: r.name, title: r.income < r.cost ? 'Honorar deckt die Kosten nicht' : 'Wenig bleibt übrig', detail: `${formatEuro(r.income)} Honorar, ${formatEuro(r.cost)} Kosten in zwölf Monaten`, amount: r.income - r.cost, href: `/mandanten?id=${r.clientId}` }]
  })

const order = { bad: 0, warn: 1 } as const
export function warnings(db: Db, clientIds: number[], s = watchSettings(db), now = today()): Warning[] {
  const clients = all(clientIds)
  return [deadlines, budgets, fees, unbilled, thin].flatMap((find) => find(db, clients, s, now)).sort((a, b) => order[a.level] - order[b.level])
}
const mutes = (db: Db) => new Map(db.all<{ key: string; until: string; reason: string }>('SELECT key, until, reason FROM watchMutes WHERE until >= ?', [today()]).map((m) => [m.key, m]))

/** Of the firm's own deadlines only whoever works for all sites hears here. */
const warningsFor = (db: Db, user: User): Warning[] => warnings(db, visibleClients(db, user, 'kanzlei:read')).filter((w) => w.clientId !== null || user.siteId === null)

export const watchApi = {
  watch: firm('kanzlei:commit', {}, (c) => {
    const quiet = mutes(c.db)
    const found = warningsFor(c.db, c.user)
    return { settings: watchSettings(c.db), items: found.filter((w) => !quiet.has(w.key)), muted: found.filter((w) => quiet.has(w.key)).map((w) => ({ ...w, ...quiet.get(w.key)! })) }
  }),
  muteWarning: firm('kanzlei:commit', { key: z.string().max(60), until: zDate, reason: z.string().trim().min(3, 'Bitte kurz begründen').max(300) }, (c, i) => {
    if (i.until <= today() || i.until > addMonths(today(), 12)) throw new AppError('Bitte einen Tag in den nächsten zwölf Monaten wählen.', 'until')
    if (!warningsFor(c.db, c.user).some((w) => w.key === i.key)) throw new AppError('Diese Warnung gibt es nicht mehr.', undefined, 404)
    c.db.run('INSERT OR REPLACE INTO watchMutes (key, until, reason, at, by) VALUES (?, ?, ?, ?, ?)', [i.key, i.until, i.reason, new Date().toISOString(), c.user.id])
    c.audit('mute', 'warning', i.key, i)
    return true
  }),
  unmuteWarning: firm('kanzlei:commit', { key: z.string().max(60) }, (c, i) => c.db.run('DELETE FROM watchMutes WHERE key = ?', [i.key]).changes > 0),
  saveWatch: firm('kanzlei:commit', { budget: z.number().int().min(50).max(200), unbilledDays: z.number().int().min(7).max(365), feeDays: z.number().int().min(0).max(180), deadlineDays: z.number().int().min(1).max(60), margin: z.number().int().min(0).max(90), tell: z.boolean() }, (c, i) => {
    mustLeadFirm(c)
    setSetting(c.db, 'practice.watch', i)
    c.audit('save', 'watchSettings', null, i)
    return true
  }),
}

/** Once a morning: what turned bad since the day before. */
export function notifyWarnings(db: Db, hour = Number(new Date().toLocaleString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', hour12: false }).slice(0, 2))): void {
  const now = today()
  const seen = getSetting<{ day: string; keys: string[] }>(db, 'practice.watched', { day: '', keys: [] })
  if (hour < 6 || seen.day === now) return
  const quiet = mutes(db)
  const bad = warnings(db, db.all<{ id: number }>('SELECT id FROM clients WHERE archived = 0').map((r) => r.id)).filter((w) => w.level === 'bad' && !quiet.has(w.key))
  setSetting(db, 'practice.watched', { day: now, keys: bad.map((w) => w.key) })
  const fresh = bad.filter((w) => !seen.keys.includes(w.key))
  if (!fresh.length || !watchSettings(db).tell) return
  for (const { id } of db.all<{ id: number }>("SELECT id FROM users WHERE kind = 'staff' AND active = 1 AND role IN ('admin','partner')")) {
    const user = loadUser(db, id)!
    const clients = new Set(visibleClients(db, user, 'kanzlei:read'))
    const own = fresh.filter((w) => (w.clientId === null ? user.siteId === null : clients.has(w.clientId)))
    if (own.length) notify(db, { userId: id, title: own.length === 1 ? `Frühwarnung: ${own[0]!.client}, ${own[0]!.title}` : `Frühwarnung der Kanzlei: ${own.length} neue Punkte`, href: '/auswertung?ansicht=fruehwarnung' })
  }
}
