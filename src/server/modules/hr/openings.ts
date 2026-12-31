import { z } from 'zod'
import { addMonths, formatDate, today } from '../../../core/dates.ts'
import { cleanName, sniff } from '../../../core/fileKind.ts'
import { type Employment, employments, jobFeedXml, type Opening, jobPosting, type SalaryUnit, salaryUnits } from '../../../core/hr/openings.ts'
import { escapeXml } from '../../../core/xml.ts'
import { getClient, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, open, zCents, zDate, zId } from '../../module.ts'
import { newToken } from '../system/auth.ts'
import { giveBack, takeTry } from '../system/limits.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { tellEmployer } from './absences.ts'
import { addApplicantFile, event, keepMonths, maxFile, stages } from './applicants.ts'

const MB = 1024 * 1024
/** What strangers may send. Everything beyond is refused before it is stored. */
export const limits = {
  files: 5, bytes: 15 * MB,
  /** Applications from one address in 15 minutes and in a day. */
  perAddress: 5, perAddressDay: 10,
  /** Applications for one opening in a day: so many with files, then only without, then none. */
  withFiles: 40, perDay: 400,
  /** Files in a day for one opening and for all of this installation. Sealed in the database they take 1.8 times as much. */
  bytesPerDay: 200 * MB, bytesPerDayAll: 500 * MB,
}
const day = 86_400_000
/** Months the papers stay when the applicant agrees. */
const consentMonths = 12

interface Row extends Omit<Opening, 'employer' | 'remote' | 'publishedAt'> {
  clientId: number
  positionId: number | null
  remote: number
  contact: string | null
  phone: string | null
  email: string | null
  token: string | null
  publishedAt: string | null
  closedAt: string | null
}
const columns = 'id, clientId, positionId, title, text, employment, street, zip, city, remote, salaryFrom, salaryTo, salaryUnit, start, until, contact, phone, email, token, publishedAt, closedAt'
const isOpen = (r: Row): boolean => r.publishedAt !== null && r.closedAt === null && (!r.until || r.until >= today())
const shown = (r: Row, employer: string): Opening => ({ ...r, remote: Boolean(r.remote), publishedAt: r.publishedAt!, employer })

function getOpening(db: Db, clientId: number, id: number): Row {
  const row = db.one<Row>(`SELECT ${columns} FROM hrOpenings WHERE id = ? AND clientId = ?`, [id, clientId])
  if (!row) throw new AppError('Diese Stelle gibt es nicht.', undefined, 404)
  return row
}
/** The opening behind a public address; null unless people can apply for it. */
function published(db: Db, token: string): Row | null {
  const row = db.one<Row>(`SELECT ${columns} FROM hrOpenings WHERE token = ? AND clientId IN (SELECT id FROM clients WHERE archived = 0)`, [token])
  return row && isOpen(row) ? row : null
}

const text = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable().default(null)
const zOpening = {
  positionId: zId.nullable().default(null), title: z.string().trim().min(3, 'Die Bezeichnung fehlt').max(120), text: z.string().trim().max(10_000).default(''), employment: z.enum(Object.keys(employments) as [Employment]), street: text(120), zip: text(12), city: text(80), remote: z.boolean().default(false),
  salaryFrom: zCents.positive().nullable().default(null), salaryTo: zCents.positive().nullable().default(null), salaryUnit: z.enum(Object.keys(salaryUnits) as [SalaryUnit]).default('month'), start: zDate.nullable().default(null), until: zDate.nullable().default(null), contact: text(80), phone: text(40),
  email: z.preprocess((v) => v || null, z.email('Diese E-Mail-Adresse stimmt nicht').nullable()).default(null),
}
/** Text from strangers: no control characters, so that no line of a mail or a file can be forged with it. */
const line = (max: number) => z.string().trim().max(max).transform((v) => v.replace(/[\p{Cc}\p{Cf}]+/gu, ' '))
const zToken = z.string().regex(/^[\w-]{20,100}$/)
const gone = 'Diese Stelle ist nicht mehr ausgeschrieben.'

/** A line at home gets a whole network of IPv6 addresses, often a /56, so that counts. */
function network(ip: string): string {
  if (ip.includes('.') || !ip.includes(':')) return ip
  const [a, b, c, d = '0'] = expand(ip)
  return `${a}:${b}:${c}:${d.padStart(4, '0').slice(0, 2)}`
}
function expand(ip: string): string[] {
  const [head = '', tail = ''] = ip.split('::')
  const [a, b] = [head, tail].map((part) => part.split(':').filter(Boolean)) as [string[], string[]]
  return ip.includes('::') ? [...a, ...Array<string>(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a
}

const base = (db: Db): string | null => getSetting<string | null>(db, 'url', null)?.replace(/\/$/, '') ?? null

export const openingApi = {
  openings: client('lohn:read', {}, (c) => ({
    list: c.db.all<Row & { applicants: number }>(`SELECT ${columns}, (SELECT COUNT(*) FROM hrApplicants a WHERE a.openingId = o.id) AS applicants FROM hrOpenings o WHERE clientId = ? ORDER BY closedAt IS NOT NULL, id DESC`, [c.clientId])
      .map(({ clientId: _, ...r }) => ({ ...r, remote: Boolean(r.remote), state: r.publishedAt === null ? ('draft' as const) : r.closedAt ? ('closed' as const) : r.until && r.until < today() ? ('over' as const) : ('open' as const) })),
    feed: c.db.value<string>('SELECT token FROM hrJobFeeds WHERE clientId = ?', [c.clientId]), base: base(c.db),
  })),
  saveOpening: client('lohn:write', { id: zId.nullable().default(null), ...zOpening }, (c, { id, ...i }) => {
    if (i.positionId && !c.db.value('SELECT 1 FROM hrPositions WHERE id = ? AND clientId = ?', [i.positionId, c.clientId])) throw new AppError('Diese Stelle gibt es im Stellenplan nicht.', 'positionId')
    if (i.salaryFrom && i.salaryTo && i.salaryTo < i.salaryFrom) throw new AppError('Das Gehalt „bis“ liegt unter „von“.', 'salaryTo')
    if (id) {
      const row = getOpening(c.db, c.clientId, id)
      if (isOpen(row)) requireComplete(i)
      c.db.update('hrOpenings', id, i)
    } else id = c.db.insert('hrOpenings', { ...i, clientId: c.clientId, createdAt: new Date().toISOString(), createdBy: c.user.id })
    c.audit('save', 'hrOpening', id, { title: i.title })
    return { id }
  }),
  publishOpening: client('lohn:write', { id: zId, open: z.boolean() }, (c, i) => {
    const row = getOpening(c.db, c.clientId, i.id)
    if (i.open) {
      requireComplete(row)
      if (row.until && row.until < today()) throw new AppError(`Die Stelle war bis zum ${formatDate(row.until)} ausgeschrieben. Bitte zuerst einen neuen Tag eintragen.`, 'until')
      c.db.run('INSERT OR IGNORE INTO hrJobFeeds (clientId, token) VALUES (?, ?)', [c.clientId, newToken()])
    }
    const token = row.token ?? newToken()
    c.db.update('hrOpenings', i.id, i.open ? { token, publishedAt: row.closedAt || !row.publishedAt ? new Date().toISOString() : row.publishedAt, closedAt: null } : { closedAt: row.closedAt ?? new Date().toISOString() })
    c.audit(i.open ? 'publish' : 'close', 'hrOpening', i.id, { title: row.title })
    return { token }
  }),
  removeOpening: client('lohn:write', { id: zId }, (c, i) => {
    const row = getOpening(c.db, c.clientId, i.id)
    if (isOpen(row)) throw new AppError('Diese Stelle ist noch ausgeschrieben. Bitte zuerst beenden.')
    c.db.remove('hrOpenings', i.id)
    c.audit('delete', 'hrOpening', i.id, { title: row.title })
    return true
  }),

  /** The public page: what anybody may read. */
  jobOpen: open({ token: zToken }, (c, i) => {
    const key = `job:${network(c.ip)}`
    takeTry(c.db, { [key]: 30 })
    const row = published(c.db, i.token)
    if (!row) throw new AppError(gone, undefined, 404)
    giveBack(c.db, [key])
    const employer = getClient(c.db, row.clientId)
    const { title, text: body, employment, street, zip, city, salaryFrom, salaryTo, salaryUnit, start, until, contact } = row
    return {
      title, text: body, employment, street, zip, city, remote: Boolean(row.remote), salaryFrom, salaryTo, salaryUnit, start, until, contact, phone: row.phone ?? employer.phone, email: row.email ?? employer.email,
      employer: employer.name, place: [employer.street, [employer.zip, employer.city].filter(Boolean).join(' ')].filter(Boolean).join(', '), months: keepMonths(employer), firm: getSetting<FirmProfile>(c.db, 'firm', { name: '' }).name,
    }
  }),
  /** An application from a stranger. The answer never says more than that it arrived. */
  jobApply: open({
    token: zToken, name: line(120).pipe(z.string().min(3, 'Bitte Ihren Namen eintragen.')), email: z.email('Diese E-Mail-Adresse stimmt nicht.').max(200), phone: line(40).default(''), message: z.string().trim().max(5000).default(''),
    keep: z.boolean().default(false), privacy: z.literal(true, 'Bitte bestätigen Sie den Hinweis zum Datenschutz.'), /** Stays empty: people do not see it. */ website: z.string().max(500).default(''),
    files: z.array(z.object({ name: z.string().max(300), body: z.base64().max(Math.ceil(maxFile / 3) * 4 + 4, 'Eine Datei ist zu groß (höchstens 10 MB).') })).max(limits.files, 'Höchstens fünf Dateien.').default([]),
  }, (c, i) => {
    takeTry(c.db, { [`apply:${network(c.ip)}`]: limits.perAddress })
    const row = published(c.db, i.token)
    if (!row) throw new AppError(gone, undefined, 404)
    if (i.website) return true
    const files = i.files.map((f) => {
      const bytes = new Uint8Array(Buffer.from(f.body, 'base64'))
      const mime = sniff(bytes)
      if (!mime) throw new AppError(`„${cleanName(f.name)}“ ist kein PDF, JPG oder PNG.`, 'files')
      return { name: cleanName(f.name), mime, bytes }
    })
    const size = files.reduce((n, f) => n + f.bytes.byteLength, 0)
    if (size > limits.bytes) throw new AppError('Die Dateien sind zusammen zu groß (höchstens 15 MB).', 'files')
    const since = new Date(Date.now() - day).toISOString()
    const sent = (where: string, ...values: number[]) =>
      c.db.one<{ n: number; bytes: number }>(`SELECT COUNT(DISTINCT a.id) AS n, COALESCE(SUM(f.size), 0) AS bytes FROM hrApplicants a LEFT JOIN hrApplicantFiles f ON f.applicantId = a.id WHERE a.createdAt > ? AND ${where}`, [since, ...values])!
    const here = sent('a.openingId = ?', row.id)
    if (here.n >= limits.perDay) throw new AppError('Heute sind schon sehr viele Bewerbungen eingegangen. Bitte versuchen Sie es morgen noch einmal.', undefined, 429)
    if (size && (here.n >= limits.withFiles || here.bytes + size > limits.bytesPerDay || sent('a.openingId IS NOT NULL').bytes + size > limits.bytesPerDayAll)) throw new AppError('Heute sind schon sehr viele Unterlagen eingegangen. Bitte schicken Sie die Bewerbung ohne Dateien ab.', 'files', 429)
    takeTry(c.db, { [`applyDay:${network(c.ip)}`]: limits.perAddressDay }, day)

    const id = c.db.insert('hrApplicants', {
      clientId: row.clientId, openingId: row.id, positionId: row.positionId, job: row.title, name: i.name, email: i.email, phone: i.phone || null, source: 'Stellenseite', received: today(), consentUntil: i.keep ? addMonths(today(), consentMonths) : null, createdAt: new Date().toISOString(),
    })
    const own = { id: null, name: 'Stellenseite' }
    event(c.db, { id, clientId: row.clientId }, 'stage', stages.new, own)
    if (i.keep) event(c.db, { id, clientId: row.clientId }, 'note', `Einverstanden, dass wir die Unterlagen bis ${formatDate(addMonths(today(), consentMonths))} behalten`, own)
    if (i.message) event(c.db, { id, clientId: row.clientId }, 'note', `Nachricht zur Bewerbung:\n${i.message.replace(/[^\P{C}\n]+/gu, ' ')}`, own)
    for (const f of files) addApplicantFile(c.db, row.clientId, id, f)
    writeAudit(c.db, null, row.clientId, 'apply', 'hrOpening', row.id, { files: files.length })
    tellEmployer(c.db, row.clientId, `Neue Bewerbung: ${row.title}`, '/eintritte', null)
    return true
  }),
}

function requireComplete(o: Pick<Row, 'text' | 'city'> & { remote: number | boolean }): void {
  if (o.text.trim().length < 40) throw new AppError('Bitte beschreiben Sie die Stelle in ein paar Sätzen. Der Text steht auf der öffentlichen Seite.', 'text')
  if (!o.remote && !o.city) throw new AppError('Bitte den Arbeitsort eintragen.', 'city')
}

const addressOf = (origin: string | null, r: Row) => (origin === null ? null : `${origin}/stelle/${r.token}`)

/** Every opening of one employer people can apply for, for job boards and the own website. */
export function jobFeed({ db, params, url }: { db: Db; params: Record<string, string>; url: URL }): Response {
  const [, token, kind] = params.file?.match(/^([\w-]{20,100})\.(xml|json)$/) ?? []
  const clientId = token ? db.value<number>('SELECT f.clientId FROM hrJobFeeds f JOIN clients c ON c.id = f.clientId WHERE f.token = ? AND c.archived = 0', [token]) : null
  if (!clientId) return new Response('Diese Liste gibt es nicht.', { status: 404 })
  const employer: Client = getClient(db, clientId)
  const own = base(db)
  const origin = own ?? url.origin
  const list = db.all<Row>(`SELECT ${columns} FROM hrOpenings WHERE clientId = ? AND publishedAt IS NOT NULL AND closedAt IS NULL ORDER BY publishedAt DESC LIMIT 500`, [clientId]).filter(isOpen)
  // Links made from the request are only for whoever asked.
  const headers = { 'cache-control': own ? 'public, max-age=600' : 'no-store', 'x-content-type-options': 'nosniff' }
  if (kind === 'xml') return new Response(jobFeedXml(employer.name, list.map((r) => ({ ...shown(r, employer.name), url: addressOf(origin, r)! })), new Date().toISOString()), { headers: { ...headers, 'content-type': 'application/xml; charset=utf-8' } })
  return Response.json({ '@context': 'https://schema.org', '@graph': list.map((r) => { const { '@context': _, ...p } = jobPosting(shown(r, employer.name), addressOf(origin, r)); return p }) }, { headers })
}

/** Search engines find the opening in the head of its page. */
export function jobHead({ db, params }: { db: Db; params: Record<string, string> }): string | null {
  const row = published(db, params.token ?? '')
  if (!row) return null
  const employer = getClient(db, row.clientId).name
  // Inside of a script only "</" could end the block.
  return `<meta name="description" content="${escapeXml(`${row.title}, ${employer}${row.city ? `, ${row.city}` : ''}`)}"><script type="application/ld+json">${JSON.stringify(jobPosting(shown(row, employer), addressOf(base(db), row))).replace(/</g, '\\u003c')}</script>`
}
