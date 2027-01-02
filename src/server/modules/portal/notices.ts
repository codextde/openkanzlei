import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { mailReady, sendMail } from '../../mail.ts'
import { self } from '../../module.ts'
import { berlinDay } from '../../rows.ts'
import type { MailLanguage } from '../system/invites.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'

export interface NoticeRow {
  id: number
  clientId: number | null
  clientName: string | null
  title: string
  text: string | null
  href: string | null
  createdAt: string
  readAt: string | null
}

export const noticeApi = {
  notices: self({ unread: z.boolean().default(false), limit: z.number().int().min(1).max(300).default(100) }, (c, i) => ({
    rows: c.db.all<NoticeRow>(
      `SELECT n.id, n.clientId, c.name AS clientName, n.title, n.text, n.href, n.createdAt, n.readAt FROM notices n LEFT JOIN clients c ON c.id = n.clientId
       WHERE n.userId = ? AND (n.readAt IS NULL OR NOT ?) ORDER BY n.id DESC LIMIT ?`,
      [c.user.id, i.unread, i.limit],
    ),
    unread: c.db.value<number>('SELECT COUNT(*) FROM notices WHERE userId = ? AND readAt IS NULL', [c.user.id]) ?? 0,
  })),
  /** Marks one line, or all, as read or unread. */
  readNotices: self({ id: z.number().optional(), read: z.boolean().default(true) }, (c, i) =>
    c.db.run('UPDATE notices SET readAt = CASE WHEN $read THEN COALESCE(readAt, $at) END WHERE userId = $userId AND ($id IS NULL OR id = $id)', { userId: c.user.id, id: i.id, read: i.read, at: new Date().toISOString() }).changes),
}

const texts: Record<MailLanguage, { subject: (firm: string) => string; body: (name: string, count: number, firm: string, link: string | null) => string }> = {
  de: {
    subject: (firm) => `Neues in Ihrem Portal bei ${firm}`,
    body: (name, count, firm, link) => [
      `Guten Tag ${name},`, '', count === 1 ? 'im Portal wartet eine neue Mitteilung auf Sie.' : `im Portal warten ${count} neue Mitteilungen auf Sie.`,
      'Worum es geht, steht aus Gründen der Verschwiegenheit nicht in dieser E-Mail.', '', link ? `Zur Anmeldung: ${link}` : 'Bitte melden Sie sich wie gewohnt an.', '',
      'Wie oft Sie solche E-Mails bekommen, stellen Sie unter „Mein Zugang“ ein.', '', 'Mit freundlichen Grüßen', firm,
    ].join('\n'),
  },
  en: {
    subject: (firm) => `News in your portal at ${firm}`,
    body: (name, count, firm, link) => [
      `Dear ${name},`, '', count === 1 ? 'there is a new notice for you in the portal.' : `there are ${count} new notices for you in the portal.`,
      'For reasons of confidentiality this e-mail does not say what they are about.', '', link ? `Sign in: ${link}` : 'Please sign in as usual.', '',
      'You can choose how often you get these e-mails under “Mein Zugang”.', '', 'Kind regards', firm,
    ].join('\n'),
  },
}

type Send = typeof sendMail

/** One mail for everything unread since the last one; it says that there is news, never what. */
export async function mailNotices(db: Db, send: Send = sendMail): Promise<number> {
  if (!mailReady(db)) return 0
  const quiet = new Date(Date.now() - 5 * 60_000).toISOString()
  const people = db.all<{ id: number; name: string; email: string; mailLanguage: MailLanguage; count: number; last: number }>(
    `SELECT u.id, u.name, u.email, u.mailLanguage, COUNT(*) AS count, MAX(n.id) AS last FROM notices n JOIN users u ON u.id = n.userId
     WHERE n.readAt IS NULL AND n.mailedAt IS NULL AND n.createdAt < $quiet AND u.active = 1 AND u.passwordHash IS NOT NULL AND u.mailNotices <> 'never'
       AND (u.mailNotices = 'soon' OR NOT EXISTS (SELECT 1 FROM notices m WHERE m.userId = u.id AND ${berlinDay('m.mailedAt')} >= $today))
     GROUP BY u.id`,
    { quiet, today: today() },
  )
  const firm = getSetting<FirmProfile>(db, 'firm', { name: 'Kanzlei' }).name
  const url = getSetting<string | null>(db, 'url', null)
  const failures: string[] = []
  for (const p of people) {
    try {
      await send(db, { to: p.email, subject: texts[p.mailLanguage].subject(firm), text: texts[p.mailLanguage].body(p.name, p.count, firm, url) })
      db.run('UPDATE notices SET mailedAt = ? WHERE userId = ? AND id <= ? AND mailedAt IS NULL', [new Date().toISOString(), p.id, p.last])
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error))
    }
  }
  if (failures.length) throw new Error(`${failures.length} von ${people.length} Mitteilungen gingen nicht raus. ${failures[0]}`)
  return people.length
}
