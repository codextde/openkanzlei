import { z } from 'zod'
import { addDays, formatDate, today } from '../../../core/dates.ts'
import { type Db, json } from '../../db.ts'
import { writeAudit } from '../../access.ts'
import { AppError, client, type Client, type Ctx, type RouteCtx, self, zDate, zId, fileResponse } from '../../module.ts'
import { berlinDay } from '../../rows.ts'
import { fiscalYears } from '../clients/index.ts'
import { type DocumentRow, documentKinds, readDocument } from '../files/service.ts'
import { getChart } from '../ledger/chart.ts'
import { balances, type EntryRow, type Partner } from '../ledger/service.ts'
import { openItems } from '../opos/service.ts'
import { admit, type Grant, mayShowLink } from '../system/admission.ts'
import { zOrigin } from '../system/people.ts'
import { endSessions, inviteLink, newInvite } from '../system/security.ts'
import { getSetting } from '../system/settings.ts'
import { originNames } from './auditTables.ts'

/**
 * Access of a tax auditor in the firm's program (§ 147 Abs. 6 Satz 1 Nr. 1 AO, "Z1"). The person is a user without any
 * client rights, so nothing else in the program opens; the procedures below hand out one client and one period, read only.
 */
interface Room {
  id: number
  clientId: number
  userId: number
  office: string | null
  start: string
  end: string
  validFrom: string
  validUntil: string
  documents: number
  note: string | null
  endedAt: string | null
  createdAt: string
}
const liveRooms = (db: Db, userId: number) => db.value<number>('SELECT COUNT(*) FROM exchangeAuditors WHERE userId = ? AND endedAt IS NULL AND validUntil >= ?', [userId, today()]) ?? 0

/** Closes access whose last day has passed; somebody with no other access cannot sign in any more. */
export function expireAuditors(db: Db): number {
  const old = db.all<Room>('SELECT * FROM exchangeAuditors WHERE endedAt IS NULL AND validUntil < ?', [today()])
  for (const room of old) close(db, room, null)
  return old.length
}
function close(db: Db, room: Room, userId: number | null): void {
  db.update('exchangeAuditors', room.id, { endedAt: new Date().toISOString() })
  if (!liveRooms(db, room.userId) && !db.value('SELECT 1 FROM clientAccess WHERE userId = ?', [room.userId])) {
    db.update('users', room.userId, { active: 0 })
    endSessions(db, room.userId)
    db.run('DELETE FROM apiTokens WHERE userId = ?', [room.userId])
  }
  writeAudit(db, userId, room.clientId, 'endAuditor', 'auditor', room.id)
}

/** Invited, but the person has not confirmed the address yet: nothing is open. */
const waitingRows = (db: Db, clientId: number) =>
  db
    .all<{ id: number; userId: number; name: string; email: string; data: string }>("SELECT t.id, t.userId, t.data, u.name, u.email FROM waitingAccess t JOIN users u ON u.id = t.userId WHERE t.clientId = ? AND t.kind = 'auditor' ORDER BY t.id DESC", [clientId])
    .map(({ data, ...r }) => ({ ...r, ...json<Extract<Grant, { kind: 'auditor' }>['data']>(data, null as never) }))
    .map(({ office = null, note = null, ...r }) => ({ ...r, office, note, clientId, endedAt: null, invited: true, lastLogin: null, visits: 0, downloads: 0, live: r.validUntil >= today(), canLink: false, waiting: true }))

export const auditorApi = {
  auditors: client('rewe:read', {}, (c) => ({
    canEdit: c.user.kind === 'staff' && c.can('rewe:commit'),
    rows: [...waitingRows(c.db, c.clientId), ...c.db
      .all<Room & { name: string; email: string; invited: number; lastLogin: string | null; visits: number; downloads: number }>(
        `SELECT a.*, u.name, u.email, u.passwordHash IS NULL AS invited, u.lastLogin,
           (SELECT COUNT(*) FROM auditLog l WHERE l.clientId = a.clientId AND l.entity = 'auditor' AND l.entityId = CAST(a.id AS TEXT) AND l.action = 'auditorVisit') AS visits,
           (SELECT COUNT(*) FROM auditLog l WHERE l.clientId = a.clientId AND l.entity = 'auditor' AND l.entityId = CAST(a.id AS TEXT) AND l.action = 'auditorDocument') AS downloads
         FROM exchangeAuditors a JOIN users u ON u.id = a.userId WHERE a.clientId = ? ORDER BY a.id DESC`, [c.clientId])
      .map((a) => ({ ...a, documents: Boolean(a.documents), invited: Boolean(a.invited), live: !a.endedAt && a.validUntil >= today(), canLink: mayShowLink(c.db, a.userId, c.clientId), waiting: false }))],
  })),
  addAuditor: client(
    'rewe:commit',
    { name: z.string().trim().min(2).max(120), email: z.email().max(200), office: z.string().trim().max(120).nullable().optional(), start: zDate, end: zDate, validFrom: zDate, validUntil: zDate, documents: z.boolean().default(true), note: z.string().trim().max(500).nullable().optional(), origin: zOrigin },
    async (c, i) => {
      if (c.user.kind !== 'staff') throw new AppError('Diesen Zugang legt Ihre Kanzlei an.', undefined, 403)
      if (i.end < i.start) throw new AppError('Der Prüfungszeitraum endet vor seinem Beginn.', 'end')
      if (i.validUntil < i.validFrom || i.validUntil < today()) throw new AppError('Der Zugang muss mindestens heute noch gelten.', 'validUntil')
      if (i.validUntil > addDays(i.validFrom, 366)) throw new AppError('Ein Zugang gilt höchstens ein Jahr. Danach lässt er sich neu anlegen.', 'validUntil')
      if (!fiscalYears(c.db, c.clientId).some((y) => y.start <= i.end && y.end >= i.start)) throw new AppError('In diesem Zeitraum gibt es kein Wirtschaftsjahr.', 'start')
      const email = i.email.trim().toLowerCase()
      const known = c.db.one<{ id: number; kind: string }>('SELECT id, kind FROM users WHERE email = ?', [email])
      const auditorOnly = known && known.kind === 'client' && !c.db.value('SELECT 1 FROM clientAccess WHERE userId = ?', [known.id]) && c.db.value('SELECT 1 FROM exchangeAuditors WHERE userId = ?', [known.id])
      if (known && !auditorOnly) throw new AppError('Diese E-Mail hat schon einen Zugang zum Programm. Bitte eine andere nehmen.', 'email')
      const userId = known?.id ?? c.db.insert('users', { email, name: i.name, kind: 'client', role: 'client', perms: '{}', createdAt: new Date().toISOString() })
      const { office, start, end, validFrom, validUntil, documents, note } = i
      const here = c.db.value('SELECT 1 FROM exchangeAuditors WHERE userId = ? AND clientId = ? AND endedAt IS NULL AND validUntil >= ?', [userId, c.clientId, today()]) !== null
      const admission = admit(c.db, userId, [{ kind: 'auditor', clientId: c.clientId, data: { office, start, end, validFrom, validUntil, documents, note } }], { by: c.user.id, here })
      const id = admission.ids[0] ?? null
      c.audit('addAuditor', 'auditor', id, { email, start, end, validUntil, documents })
      await admission.send()
      return { id, link: admission.token && inviteLink(getSetting<string>(c.db, 'url', i.origin), admission.token), waiting: !admission.open }
    },
  ),
  /** New link, for example when the first one ran out. */
  auditorLink: client('rewe:commit', { id: zId, origin: zOrigin }, (c, i) => {
    if (c.user.kind !== 'staff') throw new AppError('Dafür fehlt das Recht.', undefined, 403)
    const room = c.db.one<Room>('SELECT * FROM exchangeAuditors WHERE id = ? AND clientId = ? AND endedAt IS NULL', [i.id, c.clientId])
    if (!room) throw new AppError('Diesen Zugang gibt es nicht mehr.', undefined, 404)
    if (!mayShowLink(c.db, room.userId, c.clientId)) throw new AppError('Diese Person hat schon ein Passwort oder prüft auch andere Mandanten. Einen neuen Link holt sie sich selbst über „Passwort vergessen“.')
    c.audit('renewInvite', 'auditor', i.id)
    return { link: inviteLink(getSetting<string>(c.db, 'url', i.origin), newInvite(c.db, room.userId, 14 * 24)) }
  }),
  endAuditor: client('rewe:commit', { id: zId, waiting: z.boolean().default(false) }, (c, i) => {
    if (i.waiting) {
      if (!c.db.run("DELETE FROM waitingAccess WHERE id = ? AND clientId = ? AND kind = 'auditor'", [i.id, c.clientId]).changes) throw new AppError('Diese Einladung gibt es nicht mehr.', undefined, 404)
      c.audit('withdraw', 'auditor', null, { waiting: i.id })
      return true
    }
    const room = c.db.one<Room>('SELECT * FROM exchangeAuditors WHERE id = ? AND clientId = ? AND endedAt IS NULL', [i.id, c.clientId])
    if (!room) throw new AppError('Diesen Zugang gibt es nicht mehr.', undefined, 404)
    close(c.db, room, c.user.id)
    return true
  }),

  /** What the signed-in person may audit. */
  rooms: self({}, (c) =>
    c.db.all<{ id: number; client: string; start: string; end: string; validUntil: string; documents: number }>(
      'SELECT a.id, m.name AS client, a.start, a."end", a.validUntil, a.documents FROM exchangeAuditors a JOIN clients m ON m.id = a.clientId WHERE a.userId = ? AND a.endedAt IS NULL AND a.validFrom <= ? AND a.validUntil >= ? ORDER BY a.id DESC', [c.user.id, today(), today()]),
  ),
  room: self({ id: zId }, (c, i) => {
    const { room, client: m } = enter(c, i.id)
    const day = today()
    if (!c.db.value(`SELECT 1 FROM auditLog WHERE clientId = ? AND entity = 'auditor' AND entityId = ? AND action = 'auditorVisit' AND ${berlinDay('at')} = ?`, [m.id, String(room.id), day])) writeAudit(c.db, c.user.id, m.id, 'auditorVisit', 'auditor', room.id)
    return {
      id: room.id, start: room.start, end: room.end, validUntil: room.validUntil, documents: Boolean(room.documents), office: room.office,
      client: { name: m.name, number: m.number, taxNumber: m.taxNumber, vatId: m.vatId, street: m.street, zip: m.zip, city: m.city, chart: m.chart, profitMethod: m.profitMethod },
      years: fiscalYears(c.db, m.id).filter((y) => y.start <= room.end && y.end >= room.start).map((y) => ({ id: y.id, name: y.name, from: y.start < room.start ? room.start : y.start, to: y.end > room.end ? room.end : y.end })),
    }
  }),
  roomJournal: self({ id: zId, from: zDate, to: zDate, account: z.string().max(9).optional(), search: z.string().trim().max(80).optional(), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(5000).default(200) }, (c, i) => {
    const { room, client: m } = enter(c, i.id)
    const chart = getChart(c.db, m)
    const where = `e.clientId = $clientId AND e.date >= $from AND e.date <= $to AND e.book <> 'calc' AND ($account IS NULL OR e.account = $account OR e.contra = $account)
      AND ($q IS NULL OR e.text LIKE $q ESCAPE '\\' OR e.doc1 LIKE $q ESCAPE '\\')`
    const params = { clientId: m.id, from: later(i.from, room.start), to: earlier(i.to, room.end), account: i.account || null, q: i.search ? `%${i.search.replace(/[\\%_]/g, '\\$&')}%` : null }
    const total = c.db.one<{ n: number; sum: number | null }>(`SELECT COUNT(*) AS n, SUM(CASE WHEN reversal THEN -amount ELSE amount END) AS sum FROM entries e WHERE ${where}`, params)!
    const rows = c.db.all<EntryRow & { origin: keyof typeof originNames; committedAt: string | null; by: string | null }>(
      `SELECT e.id, e.journalNo, e.date, e.amount, e.side, e.account, e.contra, e.taxKey, e.doc1, e.doc2, e.text, e.discount, e.cost1, e.reversal, e.documentId, e.phase, e.createdAt, b.origin, b.committedAt, u.name AS "by"
       FROM entries e JOIN batches b ON b.id = e.batchId LEFT JOIN users u ON u.id = e.createdBy WHERE ${where} ORDER BY e.date, e.id LIMIT $limit OFFSET $offset`, { ...params, limit: i.limit, offset: i.offset })
    return { total: total.n, sum: total.sum ?? 0, rows: rows.map((r) => ({ ...r, reversal: Boolean(r.reversal), origin: originNames[r.origin], accountName: chart.get(r.account)?.name ?? '', contraName: chart.get(r.contra)?.name ?? '', documentId: room.documents ? r.documentId : null })) }
  }),
  /** Trial balance of one of the years, cut to the period. */
  roomAccounts: self({ id: zId, yearId: zId }, (c, i) => {
    const { room, client: m } = enter(c, i.id)
    const fy = fiscalYears(c.db, m.id).find((y) => y.id === i.yearId && y.start <= room.end && y.end >= room.start)
    if (!fy) throw new AppError('Dieses Jahr gehört nicht zum Prüfungszeitraum.', undefined, 403)
    const chart = getChart(c.db, m)
    return [...balances(c.db, m.id, fy, { from: later(fy.start, room.start), to: earlier(fy.end, room.end), book: 'tax' }).values()]
      .map((b) => ({ account: b.account, name: chart.get(b.account)?.name ?? '', opening: b.opening + b.before, debit: b.debit, credit: b.credit, balance: b.balance }))
      .sort((a, b) => a.account.length - b.account.length || a.account.localeCompare(b.account))
  }),
  roomSheet: self({ id: zId, yearId: zId, account: z.string().max(9) }, (c, i) => {
    const { room, client: m } = enter(c, i.id)
    const fy = fiscalYears(c.db, m.id).find((y) => y.id === i.yearId && y.start <= room.end && y.end >= room.start)
    if (!fy) throw new AppError('Dieses Jahr gehört nicht zum Prüfungszeitraum.', undefined, 403)
    const span = { clientId: m.id, fy: fy.id, account: i.account, from: later(fy.start, room.start), to: earlier(fy.end, room.end) }
    let balance = c.db.value<number>("SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = $clientId AND fiscalYearId = $fy AND account = $account AND book <> 'calc' AND (phase = 'open' OR date < $from)", { clientId: m.id, fy: fy.id, account: i.account, from: span.from })!
    const opening = balance
    const rows = c.db
      .all<{ id: number; entryId: number; date: string; journalNo: number | null; doc1: string | null; text: string | null; contra: string; debit: number; credit: number; documentId: number | null }>(
        `SELECT p.id, p.entryId, p.date, e.journalNo, e.doc1, e.text, CASE WHEN e.account = p.account THEN e.contra ELSE e.account END AS contra, p.debit, p.credit, e.documentId FROM postings p JOIN entries e ON e.id = p.entryId
         WHERE p.clientId = $clientId AND p.fiscalYearId = $fy AND p.account = $account AND p.book <> 'calc' AND p.phase <> 'open' AND p.date >= $from AND p.date <= $to ORDER BY p.date, p.id LIMIT 20000`, span)
      .map((r) => ({ ...r, documentId: room.documents ? r.documentId : null, balance: (balance += r.debit - r.credit) }))
    return { name: getChart(c.db, m).get(i.account)?.name ?? '', opening, rows, balance }
  }),
  roomPartners: self({ id: zId }, (c, i) => {
    const { room, client: m } = enter(c, i.id)
    const open = Map.groupBy(openItems(c.db, m.id, { asOf: earlier(room.end, today()) }), (o) => o.account)
    return c.db.all<Partner>('SELECT * FROM partners p WHERE clientId = $c AND EXISTS (SELECT 1 FROM postings x WHERE x.clientId = p.clientId AND x.account = p.account AND x.date >= $from AND x.date <= $to) ORDER BY account', { c: m.id, from: room.start, to: room.end })
      .map((p) => ({ account: p.account, kind: p.kind, name: p.name, address: [p.street, [p.zip, p.city].filter(Boolean).join(' '), p.country === 'DE' ? null : p.country].filter(Boolean).join(', '), vatId: p.vatId, iban: p.iban, open: (open.get(p.account) ?? []).reduce((n, o) => n + o.open, 0) }))
  }),
  roomDocuments: self({ id: zId }, (c, i) => {
    const { room, client: m } = enter(c, i.id)
    if (!room.documents) return []
    return c.db.all<Pick<DocumentRow, 'id' | 'name' | 'kind' | 'number' | 'date' | 'partnerName' | 'amount' | 'mime'>>(`SELECT id, name, kind, number, date, partnerName, amount, mime FROM documents d WHERE ${mayRead} ORDER BY date, id LIMIT 5000`, span(m, room)).map((d) => ({ ...d, kind: documentKinds[d.kind] }))
  }),
}

/** Only papers tied to a posting of the period; everything else (tax files, contracts, payroll) stays closed. */
const mayRead = "d.clientId = $clientId AND d.deletedAt IS NULL AND d.limited = 0 AND EXISTS (SELECT 1 FROM entries e WHERE e.documentId = d.id AND e.clientId = d.clientId AND e.date >= $from AND e.date <= $to AND e.book <> 'calc')"
const span = (m: Client, room: Room) => ({ clientId: m.id, from: room.start, to: room.end })
const later = (a: string, b: string) => (a > b ? a : b)
const earlier = (a: string, b: string) => (a < b ? a : b)

function enter(c: Ctx, id: number): { room: Room; client: Client } {
  const room = c.db.one<Room>('SELECT * FROM exchangeAuditors WHERE id = ? AND userId = ?', [id, c.user.id])
  if (!room) throw new AppError('Diesen Zugang gibt es nicht.', undefined, 404)
  if (room.endedAt || room.validUntil < today()) throw new AppError('Dieser Zugang ist abgelaufen. Bitte wenden Sie sich an die Kanzlei.', undefined, 403)
  if (room.validFrom > today()) throw new AppError(`Dieser Zugang gilt ab dem ${formatDate(room.validFrom)}.`, undefined, 403)
  return { room, client: c.db.one<Client>('SELECT * FROM clients WHERE id = ?', [room.clientId])! }
}

export function auditorDocument(c: RouteCtx): Response {
  const { room, client: m } = enter(c, Number(c.params.room))
  const doc = room.documents ? c.db.one<DocumentRow>(`SELECT * FROM documents d WHERE d.id = $id AND ${mayRead}`, { ...span(m, room), id: Number(c.params.id) }) : null
  if (!doc) throw new AppError('Diesen Beleg gibt es nicht.', undefined, 404)
  writeAudit(c.db, c.user.id, m.id, 'auditorDocument', 'auditor', room.id, { documentId: doc.id })
  return fileResponse(readDocument(c.db, doc), doc.name, doc.mime, /pdf|^image\/(png|jpeg)$/.test(doc.mime) && !c.url.searchParams.has('download'))
}
