import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { atSite, colleague, isChief, known, leads, loadUser } from '../../access.ts'
import { AppError, type Ctx, self, zDate, zId } from '../../module.ts'
import { notify } from '../portal/service.ts'

interface Named {
  id: number
  name: string
}
export interface Substitute {
  id: number
  userId: number
  name: string
  substituteId: number
  substituteName: string
  from: string
  until: string
  note: string | null
}
const sql = 'SELECT s.id, s.userId, u.name, s.substituteId, v.name AS substituteName, s.start AS "from", s."end" AS until, s.note FROM substitutes s JOIN users u ON u.id = s.userId JOIN users v ON v.id = s.substituteId'

/** Colleagues for staff, people of the same companies for a client. */
function choices(c: Ctx, userId: number): Named[] {
  const user = loadUser(c.db, userId)
  if (!user) return []
  if (user.kind === 'staff') return c.db.all<Named>(`SELECT id, name FROM users WHERE active = 1 AND kind = 'staff' AND id <> ? AND ${known(user)} ORDER BY name`, [userId])
  return c.db.all<Named>("SELECT DISTINCT u.id, u.name FROM users u JOIN clientAccess a ON a.userId = u.id WHERE u.active = 1 AND u.kind = 'client' AND u.id <> $id AND a.clientId IN (SELECT clientId FROM clientAccess WHERE userId = $id) ORDER BY u.name", { id: userId })
}

export const substituteApi = {
  /** Own absences, those one stands in for, and all of them for the head of the firm. */
  substitutes: self({}, (c) => {
    const chief = isChief(c.user)
    const rows = c.db.all<Substitute>(`${sql} WHERE s."end" >= $day AND (($all AND ${atSite(c.user, 'u')} AND ${colleague(c.user, 'v')}) OR s.userId = $me OR s.substituteId = $me) ORDER BY s.start, s.id`, { day: today(), all: chief, me: c.user.id })
    return { rows: rows.map((r) => ({ ...r, mine: r.userId === c.user.id || leads(c.db, c.user, r.userId) })), choices: choices(c, c.user.id), people: chief ? c.db.all<Named>("SELECT id, name FROM users WHERE active = 1 AND kind = 'staff' AND ($site IS NULL OR siteId = $site) ORDER BY name", { site: c.user.siteId }) : [] }
  }),
  saveSubstitute: self({ userId: zId.optional(), substituteId: zId, from: zDate, until: zDate, note: z.string().trim().max(200).nullable().default(null) }, (c, i) => {
    const userId = i.userId ?? c.user.id
    if (userId !== c.user.id && !leads(c.db, c.user, userId)) throw new AppError('Eine Vertretung für andere trägt die Kanzleileitung ein.', undefined, 403)
    if (i.from > i.until) throw new AppError('Das Ende liegt vor dem Anfang.', 'until')
    if (i.until < today()) throw new AppError('Dieser Zeitraum ist schon vorbei.', 'until')
    if (i.substituteId === userId) throw new AppError('Bitte eine andere Person wählen.', 'substituteId')
    if (!choices(c, userId).some((p) => p.id === i.substituteId)) throw new AppError('Diese Person kann hier nicht vertreten.', 'substituteId')
    const id = c.db.insert('substitutes', { userId, substituteId: i.substituteId, start: i.from, end: i.until, note: i.note || null, createdAt: new Date().toISOString(), createdBy: c.user.id })
    const name = c.db.value<string>('SELECT name FROM users WHERE id = ?', [userId])
    notify(c.db, { userId: i.substituteId, title: `Sie vertreten ${name} vom ${formatDate(i.from)} bis ${formatDate(i.until)}`, text: 'Aufgaben, Fristen und Freigaben dieser Person sehen Sie in dieser Zeit auch.', href: '/ich/zugang?ansicht=vertretung', except: c.user.id })
    c.audit('save', 'substitute', id, { userId, substituteId: i.substituteId, from: i.from, until: i.until })
    return id
  }),
  removeSubstitute: self({ id: zId }, (c, i) => {
    const row = c.db.one<{ userId: number }>('SELECT userId FROM substitutes WHERE id = ?', [i.id])
    if (!row || (row.userId !== c.user.id && !leads(c.db, c.user, row.userId))) throw new AppError('Diese Vertretung gibt es nicht.', undefined, 404)
    c.audit('delete', 'substitute', i.id, row)
    return c.db.remove('substitutes', i.id) > 0
  }),
}
