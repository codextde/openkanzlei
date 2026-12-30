import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { addDays, formatDate, today } from '../../../core/dates.ts'
import { calendar } from '../../../core/practice/ics.ts'
import { allowed, loadUser, visibleClients } from '../../access.ts'
import { inSight, seen } from './rights.ts'
import type { Db } from '../../db.ts'
import { fileResponse, firm } from '../../module.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { deadlineKinds, type DeadlineRow, feedEvents } from './service.ts'

export const feedSchema = `CREATE TABLE calendarFeeds (userId INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, token TEXT NOT NULL UNIQUE, scope TEXT NOT NULL CHECK (scope IN ('own','all')), names INTEGER NOT NULL, createdAt TEXT NOT NULL, usedAt TEXT);`

interface FeedRow {
  userId: number
  scope: 'own' | 'all'
  names: number
  createdAt: string
  usedAt: string | null
}
const hash = (token: string) => createHash('sha256').update(token).digest('hex')

export const feedApi = {
  calendarFeed: firm('kanzlei:read', {}, (c) => c.db.one<FeedRow>('SELECT userId, scope, names, createdAt, usedAt FROM calendarFeeds WHERE userId = ?', [c.user.id])),
  /** The link is shown once; only its hash is kept. A new one ends the old one. */
  renewCalendar: firm('kanzlei:read', { scope: z.enum(['own', 'all']), names: z.boolean() }, (c, i) => {
    const token = randomBytes(32).toString('base64url')
    c.db.run('INSERT OR REPLACE INTO calendarFeeds (userId, token, scope, names, createdAt) VALUES (?, ?, ?, ?, ?)', [c.user.id, hash(token), i.scope, i.names, new Date().toISOString()])
    c.audit('renew', 'calendarFeed', c.user.id, i)
    return { path: `/api/practice/calendar/${token}.ics` }
  }),
  stopCalendar: firm('kanzlei:read', {}, (c) => {
    c.audit('delete', 'calendarFeed', c.user.id)
    return c.db.run('DELETE FROM calendarFeeds WHERE userId = ?', [c.user.id]).changes > 0
  }),
}

function feed({ db, params }: { db: Db; params: Record<string, string> }): Response {
  const row = db.one<FeedRow>('SELECT * FROM calendarFeeds WHERE token = ?', [hash((params.token ?? '').replace(/\.ics$/, ''))])
  const user = row && loadUser(db, row.userId)
  if (!row || !user || user.kind !== 'staff' || !allowed(db, user, 'kanzlei:read')) return new Response('Diesen Kalender gibt es nicht mehr.', { status: 404 })
  const clientIds = visibleClients(db, user, 'kanzlei:read')
  const names = Boolean(row.names)
  const deadlines = db.all<DeadlineRow & { clientName: string | null; clientNumber: number | null }>(
    `SELECT d.*, c.name AS clientName, c.number AS clientNumber FROM deadlines d LEFT JOIN clients c ON c.id = d.clientId
     WHERE d.status IN ('open','check') AND d.due >= $from AND ($all OR d.userId = $userId) AND ${inSight('d.clientId', 'd.userId, d.createdBy')} ORDER BY d.due LIMIT 5000`,
    { from: addDays(today(), -60), all: row.scope === 'all', userId: user.id, seen: seen({ db, user }) })
  const events = deadlines.map((d) => {
    const client = !d.clientId ? 'Kanzlei' : names ? d.clientName! : `Mandant ${d.clientNumber}`
    // Titles from the courts carry the names of the parties.
    const title = names || d.kind !== 'court' ? d.title : deadlineKinds.court
    return { uid: `deadline-${d.id}@openkanzlei`, at: d.due, title: `${client}: ${title}`, text: [`Vorfrist ${formatDate(d.notice)}`, d.strict ? 'Ausschlussfrist' : '', d.status === 'check' ? 'Erledigt, zweite Prüfung fehlt' : ''].filter(Boolean).join('\n'), remind: d.status === 'open' && d.notice >= today() ? d.notice : null }
  })
  db.run('UPDATE calendarFeeds SET usedAt = ? WHERE userId = ?', [new Date().toISOString(), row.userId])
  return fileResponse(calendar(`Fristen ${getSetting<FirmProfile>(db, 'firm', { name: '' }).name}`.trim(), [...events, ...feedEvents(db, { user, clientIds, all: row.scope === 'all', names })], new Date().toISOString()), 'Fristen.ics', 'text/calendar; charset=utf-8', true)
}
export const feedRoutes = { 'GET /practice/calendar/:token': feed }
