import type { Db } from '../../db.ts'
import { mailReady, sendMail } from '../../mail.ts'
import { inviteLink } from './security.ts'
import { type FirmProfile, getSetting } from './settings.ts'

export type MailLanguage = 'de' | 'en'

const texts = {
  de: {
    invite: { subject: (firm: string) => `Ihr Zugang bei ${firm}`, text: (firm: string) => `${firm} hat einen Zugang für Sie angelegt. Über diesen Link wählen Sie Ihr Passwort. Er gilt 14 Tage und nur einmal:` },
    reset: { subject: (firm: string) => `Neues Passwort für ${firm}`, text: () => 'Über diesen Link wählen Sie ein neues Passwort. Er gilt nur kurze Zeit und nur einmal. Wenn Sie ihn nicht angefordert haben, ist nichts zu tun:' },
    further: { subject: (firm: string) => `Weiterer Zugang bei ${firm}`, text: (firm: string) => `${firm} gibt Ihnen einen weiteren Zugang. Er beginnt, wenn Sie über diesen Link ein neues Passwort wählen. Das bisherige Passwort und eingerichtete Passkeys gelten danach nicht mehr. Der Link gilt 14 Tage und nur einmal:` },
    hello: (name: string) => `Guten Tag ${name},`,
    bye: 'Mit freundlichen Grüßen',
  },
  en: {
    invite: { subject: (firm: string) => `Your access to ${firm}`, text: (firm: string) => `${firm} has set up an access for you. Use this link to choose your password. It is valid for 14 days and works once:` },
    reset: { subject: (firm: string) => `New password for ${firm}`, text: () => 'Use this link to choose a new password. It is valid for a short time and works once. If you did not ask for it, there is nothing to do:' },
    further: { subject: (firm: string) => `Further access at ${firm}`, text: (firm: string) => `${firm} gives you a further access. It starts when you use this link to choose a new password. Your present password and passkeys stop working then. The link is valid for 14 days and works once:` },
    hello: (name: string) => `Dear ${name},`,
    bye: 'Kind regards',
  },
}

/** Where mailed links begin; null when there is no mail server or the firm has not set its address. Never take it from whoever invites: a link to another site would hand over the account. */
export const mailBase = (db: Db): string | null => (mailReady(db) ? getSetting<string | null>(db, 'url', null) : null)

/** Sends the link for a new or forgotten password. */
export async function mailAccess(db: Db, userId: number, base: string, token: string, kind: 'invite' | 'reset' | 'further'): Promise<void> {
  const user = db.one<{ name: string; email: string; mailLanguage: MailLanguage }>('SELECT name, email, mailLanguage FROM users WHERE id = ?', [userId])!
  const firm = getSetting<FirmProfile>(db, 'firm', { name: 'Kanzlei' }).name
  const t = texts[user.mailLanguage]
  await sendMail(db, { to: user.email, subject: t[kind].subject(firm), text: [t.hello(user.name), '', t[kind].text(firm), '', inviteLink(base, token), '', t.bye, firm].join('\n') })
}
