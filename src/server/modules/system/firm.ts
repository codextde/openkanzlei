import { z } from 'zod'
import { isBic, isIban, isVatId } from '../../../core/checks.ts'
import type { Db } from '../../db.ts'
import { type MailSettings, sendMail } from '../../mail.ts'
import { admin, AppError, fileResponse, type RouteCtx } from '../../module.ts'
import { letterPdf } from '../../pdf.ts'
import { seal } from '../../secrets.ts'
import { zOrigin } from './people.ts'
import { type FirmProfile, getSetting, setSetting } from './settings.ts'

/** Setting "firm.logo": picture for the letterhead as data URL. */
const zLogo = z.string().max(1_500_000).regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/, 'Nur PNG oder JPG')

const mailOf = (db: Db) => getSetting<MailSettings | null>(db, 'mail', null)

export const firmApi = {
  firmSettings: admin({}, (c) => {
    const mail = mailOf(c.db)
    return {
      firm: getSetting<FirmProfile>(c.db, 'firm', { name: '' }), logo: getSetting<string | null>(c.db, 'firm.logo', null), url: getSetting<string | null>(c.db, 'url', null),
      mail: mail && { host: mail.host, port: mail.port, user: mail.user, from: mail.from }, stepsHidden: getSetting<boolean>(c.db, 'firstSteps.hidden', false),
    }
  }),
  saveFirm: admin({ firm: z.record(z.string().max(40), z.union([z.string().trim().max(300), z.number(), z.null()])) }, (c, i) => {
    const before = getSetting<FirmProfile>(c.db, 'firm', { name: 'Kanzlei' })
    const text = (key: string) => (typeof i.firm[key] === 'string' ? (i.firm[key] as string) : '')
    if (text('iban') && !isIban(text('iban'))) throw new AppError('Diese IBAN stimmt nicht.', 'iban')
    if (text('bic') && !isBic(text('bic'))) throw new AppError('Diese BIC stimmt nicht.', 'bic')
    if (text('vatId') && !isVatId(text('vatId'))) throw new AppError('Diese USt-IdNr. stimmt nicht.', 'vatId')
    if ('name' in i.firm && !text('name')) throw new AppError('Der Name der Kanzlei fehlt.', 'name')
    setSetting(c.db, 'firm', { ...before, ...i.firm })
    c.audit('update', 'firm', null, i.firm)
    return true
  }),
  saveLogo: admin({ logo: zLogo.nullable() }, (c, i) => {
    setSetting(c.db, 'firm.logo', i.logo)
    c.audit(i.logo ? 'update' : 'delete', 'logo', null)
    return true
  }),
  /** Address people type into the browser. Links in mails start with it. */
  saveUrl: admin({ url: zOrigin.nullable() }, (c, i) => {
    setSetting(c.db, 'url', i.url)
    c.audit('update', 'url', null, i)
    return true
  }),

  /** An empty password keeps the stored one. */
  saveMail: admin({ mail: z.object({ host: z.string().trim().regex(/^[a-zA-Z0-9.-]+$/, 'Servername'), port: z.number().int().min(1).max(65535), user: z.string().trim().min(1).max(200), password: z.string().max(500).optional(), from: z.string().trim().regex(/^([^<>\r\n]*<[^\s@<>]+@[^\s@<>]+>|[^\s@<>]+@[^\s@<>]+)$/, 'Adresse') }).nullable() }, (c, i) => {
    if (i.mail) {
      const password = i.mail.password ? seal(c.db, i.mail.password) : mailOf(c.db)?.password
      if (!password) throw new AppError('Das Passwort fehlt.', 'password')
      setSetting(c.db, 'mail', { ...i.mail, password } satisfies MailSettings)
    } else c.db.run("DELETE FROM settings WHERE key = 'mail'")
    c.audit(i.mail ? 'update' : 'delete', 'mail', null, i.mail && { host: i.mail.host, port: i.mail.port, user: i.mail.user, from: i.mail.from })
    return true
  }),
  testMail: admin({ to: z.email() }, async (c, i) => {
    const firm = getSetting<FirmProfile>(c.db, 'firm', { name: 'Kanzlei' }).name
    await sendMail(c.db, { to: i.to, subject: 'Test aus OpenKanzlei', text: `Der Postausgang von ${firm} funktioniert.` })
    return { to: i.to }
  }),
  hideFirstSteps: admin({}, (c) => {
    setSetting(c.db, 'firstSteps.hidden', true)
    return true
  }),
}

export function requireAdmin(c: RouteCtx): void {
  if (c.user.role !== 'admin') throw new AppError('Das darf nur die Administration.', undefined, 403)
}

/** Also the administration of one site; the caller keeps to `c.user.siteId`. */
export function requireSiteAdmin(c: RouteCtx): void {
  if (!c.user.siteAdmin) requireAdmin(c)
}

/** A sample letter, to see how the letterhead looks. */
export async function letterhead(c: RouteCtx): Promise<Response> {
  requireAdmin(c)
  const firm = getSetting<FirmProfile>(c.db, 'firm', { name: '' })
  const pdf = await letterPdf(c.db, {
    to: { name: 'Muster GmbH', contact: 'Erika Beispiel', street: 'Beispielweg 1', zip: '12345', city: 'Musterstadt' },
    subject: 'Muster für den Briefbogen',
    content: [
      { text: 'Sehr geehrte Frau Beispiel,', margin: [0, 0, 0, 8] },
      { text: 'so sehen Briefe, Rechnungen und Bescheinigungen aus, die OpenKanzlei für Sie schreibt. Die Angaben oben und unten kommen aus den Kanzleidaten.', margin: [0, 0, 0, 16] },
      { text: 'Mit freundlichen Grüßen', margin: [0, 0, 0, 24] },
      { text: firm.owner ?? firm.name },
    ],
  })
  return fileResponse(pdf, 'Briefbogen.pdf', 'application/pdf', true)
}
