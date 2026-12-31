import type { Content, TableCell } from 'pdfmake/interfaces'
import { z } from 'zod'
import { addDays, formatDate, today, year as yearOf } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { type OfferLine, offerLine, offerTotals, rhythms } from '../../../core/practice/offer.ts'
import { getClient, writeAudit } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { mailReady, sendMail } from '../../mail.ts'
import { AppError, type Client, type Ctx, fileResponse, firm, type RouteCtx, zCents, zDate, zId } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { ink, letterPdf, plainTable } from '../../pdf.ts'
import { type DocumentRow, readDocument, saveDocument } from '../files/service.ts'
import { type Approval, approvers, notify, onApprovalAnswered, requestApproval } from '../portal/service.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { addEngagement } from './engagements.ts'
import { feeClient, feeSettings } from './feeData.ts'
import { billingKinds, engagementKinds, type EngagementKind, type offerStates } from './kinds.ts'
import { type Address, clientAddress, letterContent, letterTemplate, letterValues } from './letters.ts'
import { startTypeProcedure, zServices } from './orderTypes.ts'
import { createPapers } from './papers.ts'
import { inOffice, inSight, mustSee, rowOf, seen } from './rights.ts'

export const offerSchema = `
  CREATE TABLE offers (
    id INTEGER PRIMARY KEY, number TEXT NOT NULL UNIQUE, clientId INTEGER REFERENCES clients(id), recipient TEXT NOT NULL, email TEXT, date TEXT NOT NULL, validUntil TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','declined')),
    title TEXT NOT NULL, intro TEXT NOT NULL, closing TEXT NOT NULL, vatRate REAL NOT NULL DEFAULT 19, lines TEXT NOT NULL, yearly INTEGER NOT NULL DEFAULT 0, once INTEGER NOT NULL DEFAULT 0,
    documentId INTEGER, sentAt TEXT, decidedAt TEXT, reason TEXT, orderedAt TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX offersByClient ON offers(clientId);
  CREATE TRIGGER offersNoChange BEFORE UPDATE OF lines, recipient, title, intro, closing, vatRate, date ON offers WHEN OLD.status <> 'draft' BEGIN SELECT RAISE(ABORT, 'Dieses Angebot ist verschickt. Bitte ein neues anlegen.'); END;
  CREATE TRIGGER offersNoDelete BEFORE DELETE ON offers WHEN OLD.status <> 'draft' BEGIN SELECT RAISE(ABORT, 'Verschickte Angebote bleiben erhalten.'); END;`

export interface OfferRow {
  id: number
  number: string
  /** Empty while the recipient is no client yet. */
  clientId: number | null
  recipient: string
  email: string | null
  date: string
  validUntil: string
  status: keyof typeof offerStates
  title: string
  intro: string
  closing: string
  vatRate: number
  lines: string
  yearly: number
  once: number
  documentId: number | null
  sentAt: string | null
  decidedAt: string | null
  reason: string | null
  /** When the orders were made from it. */
  orderedAt: string | null
  createdBy: number | null
}
const load = (c: Ctx, id: number, level: 'read' | 'write' = 'write') => rowOf<OfferRow>(c, 'offers', id, 'Dieses Angebot', level)
const linesOf = (o: Pick<OfferRow, 'lines'>) => json<OfferLine[]>(o.lines, [])

const nextNumber = (db: Db, date: string) => {
  const prefix = `A${date.slice(0, 4)}-`
  return `${prefix}${String((db.value<number>('SELECT MAX(CAST(substr(number, 7) AS INTEGER)) FROM offers WHERE number LIKE ?', [`${prefix}%`]) ?? 0) + 1).padStart(3, '0')}`
}
export const offerTexts = {
  intro: 'vielen Dank für Ihre Anfrage. Wir bieten Ihnen folgende Leistungen an:',
  closing: 'Wir freuen uns auf die Zusammenarbeit.',
}

const zAddress = z.object({ name: z.string().trim().min(2, 'Empfänger fehlt').max(200), contact: z.string().max(120).nullable().optional(), street: z.string().max(120).nullable().optional(), zip: z.string().max(12).nullable().optional(), city: z.string().max(80).nullable().optional() })
const zLine = z.object({ title: z.string().trim().min(3, 'Bitte die Leistung benennen').max(160), kind: z.enum(Object.keys(engagementKinds) as [EngagementKind]), orderTypeId: zId.nullable().optional(), billing: z.enum(Object.keys(billingKinds) as [OfferLine['billing']]), rhythm: z.enum(['month', 'year', 'once']), fee: zCents.nonnegative().nullable(), hourlyRate: zCents.nonnegative().nullable(), minutes: z.number().int().min(0).max(1_000_000), services: zServices })

/** The page the client gets; amounts are worked out anew from the inputs. */
function render(db: Db, o: OfferRow): Promise<Uint8Array> {
  const client = o.clientId ? getClient(db, o.clientId) : null
  const lines = linesOf(o)
  const t = offerTotals(lines, o.date, o.vatRate)
  const small = (text: string): Content => ({ text, style: 'muted', fontSize: 8 })
  const body = lines.map((l): TableCell[] => {
    const x = offerLine(l, o.date)
    const how = l.billing === 'hours' ? `geschätzt ${(l.minutes / 60).toLocaleString('de-DE')} Stunden zu ${formatEuro(l.hourlyRate ?? 0)}, berechnet nach Aufwand` : l.billing === 'flat' || l.billing === 'monthly' ? 'Pauschale' : ''
    return [{ stack: [l.title, ...(how ? [small(how)] : []), ...x.parts.map((p) => small(`${p.text}: ${p.law}, ${p.detail}`))] }, { text: formatEuro(x.each), alignment: 'right' }, { text: rhythms[l.rhythm], style: 'muted' }]
  })
  const sums: [string, number][] = [
    ...(t.yearly ? ([['Laufende Leistungen im Jahr, netto', t.yearly], [`mit ${o.vatRate.toLocaleString('de-DE')} % Umsatzsteuer`, t.yearlyGross]] as [string, number][]) : []),
    ...(t.once ? ([['Einmalige Leistungen, netto', t.once], [`mit ${o.vatRate.toLocaleString('de-DE')} % Umsatzsteuer`, t.onceGross]] as [string, number][]) : []),
  ]
  const byLaw = lines.some((l) => l.billing === 'stbvv')
  const agreed = lines.some((l) => l.billing !== 'stbvv' && l.billing !== 'none')
  const notes = [
    byLaw && 'Gebühren nach der Steuerberatervergütungsverordnung richten sich nach dem Gegenstandswert. Er ist hier geschätzt, abgerechnet wird nach den Zahlen des jeweiligen Jahres.',
    agreed && 'Pauschalen und Stundensätze sind eine Vergütungsvereinbarung nach § 4 StBVV.',
    'Eine höhere oder niedrigere als die gesetzliche Vergütung kann in Textform vereinbart werden (§ 4 Abs. 3 StBVV). Auslagen kommen nach §§ 16 bis 18 StBVV hinzu.',
    `An dieses Angebot halten wir uns bis zum ${formatDate(o.validUntil)}.`,
  ].filter((n): n is string => Boolean(n))
  const greeting = letterValues(db, client, '').anrede!
  return letterPdf(db, {
    to: readRow('Angebot', o, (r) => JSON.parse(r.recipient) as Address), date: o.date, subject: `${o.title}`, facts: [['Angebot', o.number], ...(client ? [['Mandant', String(client.number)] as [string, string]] : [])],
    content: { fontSize: 10, stack: [
      { stack: [letterContent(`${greeting},\n\n${o.intro}`)].flat() },
      { table: { headerRows: 1, widths: ['*', 80, 55], dontBreakRows: true, body: [[{ text: 'Leistung', style: 'th' }, { text: 'Betrag netto', style: 'th', alignment: 'right' }, { text: '', style: 'th' }], ...body] }, layout: plainTable, margin: [0, 4, 0, 6] },
      { table: { widths: ['*', 80, 55], body: sums.map(([k, v], n) => [{ text: k, alignment: 'right', bold: n % 2 === 0 }, { text: formatEuro(v), alignment: 'right', bold: n % 2 === 0 }, '']) }, layout: 'noBorders', margin: [0, 0, 0, 10], unbreakable: true },
      { ul: notes, margin: [0, 0, 0, 10], color: ink.muted, fontSize: 9 } as Content,
      { stack: [letterContent(`${o.closing}\n\nMit freundlichen Grüßen\n\n${letterValues(db, client, '').unterzeichner}`)].flat() },
      { stack: [letterContent(`Ich nehme das Angebot ${o.number} vom ${formatDate(o.date)} an.\n\n[Unterschriftszeilen]`)].flat(), unbreakable: true, margin: [0, 8, 0, 0] },
    ] },
  })
}

const view = `SELECT o.*, c.name AS clientName, c.number AS clientNumber, u.name AS userName FROM offers o LEFT JOIN clients c ON c.id = o.clientId LEFT JOIN users u ON u.id = o.createdBy`
export type OfferView = OfferRow & { clientName: string | null; clientNumber: number | null; userName: string | null }

/** Orders and papers grow out of what was offered. */
function order(c: Ctx, o: OfferRow, clientId: number, i: { year: number; start: string; papers: string[]; userId: number | null }): { orders: number; letters: number[] } {
  let orders = 0
  for (const l of linesOf(o)) {
    const twin = c.db.value('SELECT id FROM engagements WHERE clientId = ? AND year = ? AND title = ?', [clientId, i.year, `${l.title} ${i.year}`])
    if (twin) continue
    const billing = l.billing === 'flat' && l.rhythm === 'month' ? 'monthly' : l.billing
    const row = { clientId, year: i.year, kind: l.kind as EngagementKind, title: `${l.title} ${i.year}`, orderTypeId: l.orderTypeId ?? null, userId: i.userId, ordered: today(), billing, fee: l.fee, hourlyRate: l.hourlyRate, budgetMinutes: l.rhythm === 'month' ? l.minutes * 12 : l.minutes, services: JSON.stringify(l.services), renews: Number(l.rhythm !== 'once'), createdBy: c.user.id, ...(l.rhythm === 'month' ? { start: i.start } : {}) }
    startTypeProcedure(c.db, { ...row, id: addEngagement(c.db, row) }, c.user.id)
    orders++
  }
  c.db.update('offers', o.id, { orderedAt: new Date().toISOString() })
  const letters = i.papers.length ? createPapers(c, { clientId, keys: i.papers, values: { beginn: formatDate(i.start), leistungen: linesOf(o).map((l) => `- ${l.title}`).join('\n') } }) : []
  return { orders, letters }
}

export const offerApi = {
  offers: firm('kanzlei:read', { clientId: zId.optional() }, (c, i) => readRows('Angebot', c.db.all<OfferView>(`${view} WHERE ${inSight('o.clientId', 'o.createdBy')} AND ($clientId IS NULL OR o.clientId = $clientId) ORDER BY o.date DESC, o.id DESC LIMIT 2000`, { seen: seen(c), clientId: i.clientId }), ({ lines: _, ...o }) => ({ ...o, name: (readRow('Angebot', o, (r) => JSON.parse(r.recipient) as Address)).name }))),
  offer: firm('kanzlei:read', { id: zId }, (c, i) => {
    load(c, i.id, 'read')
    const { lines, recipient, ...o } = c.db.one<OfferView>(`${view} WHERE o.id = ?`, [i.id])!
    return { ...o, recipient: JSON.parse(recipient) as Address, lines: linesOf({ lines }), mailReady: mailReady(c.db), portal: o.clientId ? approvers(c.db, o.clientId, 'stammdaten').length > 0 : false }
  }),
  /** What a new offer starts with. */
  offerDefaults: firm('kanzlei:read', { clientId: zId.nullable() }, (c, i) => {
    if (i.clientId) mustSee(c, i.clientId, 'read')
    const client: Client | null = i.clientId ? getClient(c.db, i.clientId) : null
    return { ...offerTexts, fees: client && feeClient(c.db, client, Number(today().slice(0, 4))), vatRate: feeSettings(c.db).vatRate, validUntil: addDays(today(), 30), recipient: client ? clientAddress(client) : { name: '' }, email: client?.email ?? null }
  }),
  saveOffer: firm('kanzlei:write', { id: zId.optional(), clientId: zId.nullable(), recipient: zAddress, email: z.email('Die E-Mail-Adresse stimmt nicht.').nullable(), date: zDate, validUntil: zDate, title: z.string().trim().min(3, 'Betreff fehlt').max(160), intro: z.string().trim().max(2000), closing: z.string().trim().max(2000), lines: z.array(zLine).min(1, 'Bitte mindestens eine Leistung anbieten').max(40) }, (c, { id, lines, recipient, ...i }) => {
    mustSee(c, i.clientId)
    if (i.validUntil < i.date) throw new AppError('Das Angebot wäre schon abgelaufen.', 'validUntil')
    const vatRate = feeSettings(c.db).vatRate
    const { yearly, once } = offerTotals(lines, i.date, vatRate)
    const row = { ...i, vatRate, recipient: JSON.stringify(recipient), lines: JSON.stringify(lines), yearly, once }
    if (id) {
      if (load(c, id).status !== 'draft') throw new AppError('Dieses Angebot ist verschickt. Bitte ein neues anlegen.')
      c.db.update('offers', id, row)
    } else id = c.db.insert('offers', { ...row, number: nextNumber(c.db, i.date), createdAt: new Date().toISOString(), createdBy: c.user.id })
    c.audit('save', 'offer', id, { yearly, once })
    return { id }
  }),
  copyOffer: firm('kanzlei:write', { id: zId }, (c, i) => {
    const { id: _, number: _n, status: _s, documentId: _d, sentAt: _a, decidedAt: _e, reason: _r, orderedAt: _o, ...o } = load(c, i.id)
    const date = today()
    return { id: c.db.insert('offers', { ...o, number: nextNumber(c.db, date), date, validUntil: addDays(date, 30), createdAt: new Date().toISOString(), createdBy: c.user.id }) }
  }),
  removeOffer: firm('kanzlei:write', { id: zId }, (c, i) => {
    if (load(c, i.id).status !== 'draft') throw new AppError('Verschickte Angebote bleiben erhalten.')
    c.audit('delete', 'offer', i.id)
    return c.db.remove('offers', i.id) > 0
  }),
  /** Final from here on; the page is filed and entered in the post book. */
  sendOffer: firm('kanzlei:write', { id: zId, channel: z.enum(['email', 'post', 'portal']), to: z.email('Die E-Mail-Adresse stimmt nicht.').optional() }, async (c, i) => {
    const o = load(c, i.id)
    if (o.status !== 'draft') throw new AppError('Dieses Angebot ist schon verschickt.')
    const gap = linesOf(o).flatMap((l) => offerLine(l, o.date).warnings)[0]
    if (gap) throw new AppError(gap)
    if (i.channel === 'portal' && (!o.clientId || approvers(c.db, o.clientId, 'stammdaten').length === 0)) throw new AppError('Beim Empfänger darf noch niemand im Portal freigeben. Bitte per Post oder E-Mail schicken.')
    if (i.channel === 'email' && !i.to) throw new AppError('An welche Adresse?', 'to')
    const bytes = await render(c.db, o)
    const name = `Angebot ${o.number}.pdf`
    const own = getSetting<FirmProfile>(c.db, 'firm', { name: '' })
    if (i.channel === 'email') await sendMail(c.db, { to: i.to!, subject: `${o.title} (${o.number})`, text: `Guten Tag,\n\nanbei unser Angebot. Es gilt bis zum ${formatDate(o.validUntil)}.\n\n${own.name}`, fromName: own.name, replyTo: own.email, attachments: [{ name, mime: 'application/pdf', bytes }] })
    c.db.tx(() => {
      const now = new Date().toISOString()
      const address = readRow('Angebot', o, (r) => JSON.parse(r.recipient) as Address)
      const documentId = saveDocument(c.db, { clientId: o.clientId, name, mime: 'application/pdf', bytes, kind: 'contract', status: 'filed', title: `${o.title} (${o.number})`, date: today(), partnerName: address.name, source: 'practice', userId: c.user.id })
      c.db.insert('postItems', { direction: 'out', date: today(), clientId: o.clientId, kind: 'contract', channel: i.channel, partner: address.name, address: o.recipient, email: i.to ?? o.email, subject: `${o.title} (${o.number})`, status: 'done', documentId, userId: c.user.id, sentAt: now, doneAt: now, doneBy: c.user.id, createdAt: now, createdBy: c.user.id })
      c.db.update('offers', o.id, { status: 'sent', sentAt: now, documentId, email: i.to ?? o.email })
      if (i.channel === 'portal') requestApproval(c.db, { clientId: o.clientId!, ref: `offer:${o.id}`, area: 'stammdaten', title: o.title, message: `Unser Angebot ${o.number}. Mit der Freigabe nehmen Sie es an.`, documentId, due: o.validUntil, userId: c.user.id, needed: 1 })
      c.audit('send', 'offer', o.id, { channel: i.channel })
    })
    return true
  }),
  decideOffer: firm('kanzlei:write', { id: zId, accepted: z.boolean(), reason: z.string().trim().max(500).optional() }, (c, i) => {
    const o = load(c, i.id)
    if (o.status === 'draft') throw new AppError('Dieses Angebot ist noch nicht verschickt.')
    if (o.orderedAt) throw new AppError('Aus diesem Angebot sind schon Aufträge geworden.')
    c.db.update('offers', o.id, { status: i.accepted ? 'accepted' : 'declined', decidedAt: new Date().toISOString(), reason: i.reason })
    c.audit(i.accepted ? 'accept' : 'decline', 'offer', o.id, { reason: i.reason })
    return true
  }),
  orderOffer: firm('kanzlei:write', { id: zId, clientId: zId, year: z.number().int().min(2000).max(2100), start: zDate, papers: z.array(z.string().max(60)).max(10), userId: zId.nullable() }, (c, i) => {
    const o = load(c, i.id)
    mustSee(c, i.clientId)
    if (o.status !== 'accepted') throw new AppError('Bitte zuerst die Annahme eintragen.')
    if (o.orderedAt) throw new AppError('Aus diesem Angebot sind schon Aufträge geworden.')
    if (yearOf(i.start) !== i.year) throw new AppError('Der Beginn liegt nicht in diesem Jahr.', 'start')
    for (const key of i.papers) letterTemplate(c.db, key)
    if (o.clientId === null) {
      c.db.update('offers', o.id, { clientId: i.clientId })
      if (o.documentId) c.db.run('UPDATE documents SET clientId = ? WHERE id = ? AND clientId IS NULL', [i.clientId, o.documentId])
      c.db.run('UPDATE postItems SET clientId = ? WHERE documentId = ? AND clientId IS NULL', [i.clientId, o.documentId])
    } else if (o.clientId !== i.clientId) throw new AppError('Das Angebot ging an einen anderen Mandanten.', 'clientId')
    const result = order(c, o, i.clientId, i)
    c.audit('order', 'offer', o.id, result)
    return result
  }),
}

/** The client's answer in the portal; making the orders stays with the firm. */
onApprovalAnswered((db: Db, a: Approval) => {
  const id = Number(/^offer:(\d+)$/.exec(a.ref)?.[1])
  const o = id ? db.one<OfferRow>("SELECT * FROM offers WHERE id = ? AND clientId = ? AND status = 'sent'", [id, a.clientId]) : null
  if (!o || !['approved', 'rejected'].includes(a.status)) return
  const accepted = a.status === 'approved'
  db.update('offers', id, { status: accepted ? 'accepted' : 'declined', decidedAt: a.answeredAt, reason: [a.answeredBy, a.comment].filter(Boolean).join(': ') })
  writeAudit(db, null, a.clientId, accepted ? 'accept' : 'decline', 'offer', id, { by: a.answeredBy })
  if (o.createdBy) notify(db, { userId: o.createdBy, clientId: a.clientId, title: `${o.number} ist ${accepted ? 'angenommen' : 'abgelehnt'}`, href: `/auftraege?ansicht=angebote&angebot=${id}` })
})

async function offerFile(c: RouteCtx): Promise<Response> {
  inOffice(c)
  const o = load(c, Number(c.params.id), 'read')
  const doc = o.documentId ? c.db.one<DocumentRow>('SELECT * FROM documents WHERE id = ?', [o.documentId]) : null
  return fileResponse(doc ? readDocument(c.db, doc) : await render(c.db, o), `Angebot ${o.number}.pdf`, 'application/pdf', c.url.searchParams.get('download') !== '1')
}
export const offerRoutes = { 'GET /practice/offers/:id/file': offerFile }
