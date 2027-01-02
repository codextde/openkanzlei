import { z } from 'zod'
import { diffDays, localDay, makeDate, today, year } from '../../../core/dates.ts'
import { claimStatement } from '../../../core/legal/claim.ts'
import { covers, matterAreas, type NoteKind, noteKinds, partyRoles, type PartyRole, sides } from '../../../core/legal/labels.ts'
import { moneyState } from '../../../core/legal/money.ts'
import { getClient, visibleClients } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, zCents, zDate, zId } from '../../module.ts'
import { openTo } from '../files/service.ts'
import { feeSettings } from '../practice/feeData.ts'
import { mustBeStaff, mustSee } from '../practice/rights.ts'
import type { DeadlineRow } from '../practice/service.ts'
import { desk, firmState, legalSettings, matterOf, type MatterRow, nextNumber, openMatter, partOf, refundableVat } from './base.ts'
import { claimEntries, type ClaimRow } from './claimData.ts'
import { type Conflict, findConflicts } from './conflicts.ts'
import { inputTaxOf } from './inputTax.ts'
import { moneyEntries } from './moneyData.ts'
import { receivedOf } from './receivedData.ts'

const keys = <K extends string>(record: Record<K, unknown>) => Object.keys(record) as [K, ...K[]]
const text = (max: number) => z.string().trim().max(max).nullable()
export const zState = z.enum(['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH'])
export const zParty = z.object({ role: z.enum(keys(partyRoles)), name: z.string().trim().min(2, 'Name fehlt').max(200), represented: text(200).optional(), street: text(120).optional(), zip: text(12).optional(), city: text(80).optional(), email: text(200).optional(), phone: text(60).optional(), ref: text(80).optional(), note: text(1000).optional() })
export const matterFields = {
  title: z.string().trim().min(2, 'Bitte benennen').max(160), area: z.enum(keys(matterAreas)), side: z.enum(keys(sides)), value: zCents.nonnegative().nullable(), court: text(160), courtRef: text(60), state: zState.nullable(), userId: zId.nullable(), summary: text(8000),
  insurer: text(160), insurerNumber: text(60), cover: z.enum(keys(covers)), inputTax: z.union([z.literal(0), z.literal(1)]).nullable(),
}

export interface PartyRow {
  id: number
  matterId: number
  role: PartyRole
  name: string
  represented: string | null
  street: string | null
  zip: string | null
  city: string | null
  email: string | null
  phone: string | null
  ref: string | null
  note: string | null
}
export const partiesOf = (db: Db, matterId: number) => db.all<PartyRow>("SELECT * FROM legalParties WHERE matterId = ? ORDER BY role <> 'opponent', id", [matterId])
export const addNote = (db: Db, matterId: number, kind: NoteKind, noteText: string, userId: number | null, at = new Date().toISOString()): number => db.insert('legalNotes', { matterId, at, kind, text: noteText, userId })

export interface MatterDeadline extends Pick<DeadlineRow, 'id' | 'title' | 'due' | 'notice' | 'strict' | 'status' | 'received' | 'note' | 'userId'> {
  userName: string | null
}
export const deadlinesOf = (db: Db, matterId: number) => db.all<MatterDeadline>("SELECT d.id, d.title, d.due, d.notice, d.strict, d.status, d.received, d.note, d.userId, u.name AS userName FROM deadlines d LEFT JOIN users u ON u.id = d.userId WHERE d.ref LIKE $ref ORDER BY d.due", { ref: `legal:${matterId}:%` })

export interface MatterView extends MatterRow {
  clientName: string
  clientNumber: number
  userName: string | null
  opponent: string | null
  nextDeadline: string | null
  nextHearing: string | null
}
const listSql = `SELECT m.*, c.name AS clientName, c.number AS clientNumber, u.name AS userName, (SELECT name FROM legalParties p WHERE p.matterId = m.id AND p.role = 'opponent' ORDER BY p.id LIMIT 1) AS opponent,
  (SELECT MIN(due) FROM deadlines d WHERE d.ref LIKE 'legal:' || m.id || ':%' AND d.status = 'open') AS nextDeadline, (SELECT MIN(at) FROM legalHearings h WHERE h.matterId = m.id AND h.state = 'planned' AND h.at >= $day) AS nextHearing
  FROM legalMatters m JOIN clients c ON c.id = m.clientId LEFT JOIN users u ON u.id = m.userId`

export function addMatter(db: Db, i: Partial<MatterRow> & Pick<MatterRow, 'clientId' | 'title' | 'area'>, parties: z.input<typeof zParty>[], userId: number | null): number {
  const id = db.insert('legalMatters', { side: 'claimant', cover: 'none', ...i, state: i.state ?? firmState(db), number: i.number ?? nextNumber(db, i.opened ?? today()), userId: i.userId === undefined ? userId : i.userId, opened: i.opened ?? today(), createdAt: new Date().toISOString(), createdBy: userId })
  for (const p of parties) db.insert('legalParties', { matterId: id, ...p })
  return id
}

const show = (hit: Conflict) => `${hit.query}: ${hit.name ?? hit.as}${hit.name ? ` (${hit.as}${hit.matter ? `, Akte ${hit.matter.number}` : ''})` : ''}`

export const matterApi = {
  matters: desk('read', { state: z.enum(['open', 'closed', 'all']).default('open') }, (c, i) =>
    c.db.all<MatterView>(`${listSql} WHERE m.clientId IN (SELECT value FROM json_each($seen)) AND ($state = 'all' OR (m.status = 'closed') = ($state = 'closed')) ORDER BY m.id DESC LIMIT 3000`, { day: today(), seen: JSON.stringify(visibleClients(c.db, c.user, 'kanzlei:read')), state: i.state })),
  matter: desk('read', { id: zId }, (c, i) => {
    const row = matterOf(c, i.id, 'read')
    const { db } = c
    const client = getClient(db, row.clientId)
    const { deducts } = inputTaxOf(db, client, row)
    const usual = inputTaxOf(db, client, { ...row, inputTax: null })
    const claims = db.all<Pick<ClaimRow, 'id' | 'title' | 'status' | 'creditOrder' | 'titleKind' | 'debtorId'>>('SELECT id, title, status, creditOrder, titleKind, debtorId FROM legalClaims WHERE matterId = ? ORDER BY id', [row.id])
    return {
      ...db.one<MatterView>(`${listSql} WHERE m.id = $id`, { id: row.id, day: today() })!,
      clientState: client.state, clientForm: client.legalForm, deducts, deductsByDefault: usual.deducts, inputTaxDoubt: usual.doubt, costVat: refundableVat(db, deducts), firmVat: feeSettings(db).vatRate,
      conflictList: JSON.parse(row.conflicts ?? '[]') as string[],
      parties: partiesOf(db, row.id), deadlines: deadlinesOf(db, row.id),
      hearings: db.all<{ id: number; at: string; kind: string; place: string | null; note: string | null; result: string | null; state: 'planned' | 'done' | 'cancelled'; userId: number | null; userName: string | null }>('SELECT h.*, u.name AS userName FROM legalHearings h LEFT JOIN users u ON u.id = h.userId WHERE h.matterId = ? ORDER BY h.at', [row.id]),
      notes: db.all<{ id: number; at: string; kind: NoteKind; text: string; userId: number | null; userName: string | null }>('SELECT n.*, u.name AS userName FROM legalNotes n LEFT JOIN users u ON u.id = n.userId WHERE n.matterId = ? ORDER BY n.at DESC, n.id DESC', [row.id]),
      documents: db.all<{ id: number; name: string; title: string | null; mime: string; size: number; date: string | null }>(`SELECT d.id, d.name, d.title, d.mime, d.size, d.date FROM legalDocuments l JOIN documents d ON d.id = l.documentId WHERE l.matterId = ? AND d.deletedAt IS NULL AND ${openTo(c.user.id)} ORDER BY COALESCE(d.date, l.addedAt) DESC, d.id DESC`, [row.id]),
      times: db.all<{ id: number; date: string; minutes: number; text: string | null; billable: number; rate: number; invoiceId: number | null; userName: string }>('SELECT w.id, w.date, w.minutes, w.text, w.billable, w.rate, w.invoiceId, u.name AS userName FROM legalTimes l JOIN workTimes w ON w.id = l.timeId JOIN users u ON u.id = w.userId WHERE l.matterId = ? ORDER BY w.date DESC, w.id DESC', [row.id]),
      tasks: db.all<{ id: number; title: string; due: string | null; status: string; userName: string | null }>("SELECT t.id, t.title, t.due, t.status, u.name AS userName FROM firmTasks t LEFT JOIN users u ON u.id = t.userId WHERE t.ref LIKE $ref ORDER BY t.status = 'done', t.due", { ref: `legal:${row.id}:%` }),
      money: { entries: moneyEntries(db, row.id), ...moneyState(moneyEntries(db, row.id), today()) },
      claims: claims.map((x) => ({ id: x.id, title: x.title, status: x.status, titleKind: x.titleKind, debtorId: x.debtorId, total: claimStatement(claimEntries(db, x.id), today(), x.creditOrder).total })),
      messages: db.all<{ id: number; recipient: string; subject: string; sentAt: string | null; createdAt: string; record: number }>('SELECT id, recipient, subject, sentAt, createdAt, record IS NOT NULL AS record FROM legalMessages WHERE matterId = ? ORDER BY id DESC', [row.id]),
      received: receivedOf(db, row.id),
    }
  }),
  nextMatterNumber: desk('read', {}, (c) => nextNumber(c.db)),
  /** Free check, and the one before a matter is opened. */
  conflicts: desk('read', { names: z.array(z.object({ name: z.string().trim().max(200), side: z.enum(['client', 'opponent']) })).max(20), clientId: zId.optional(), matterId: zId.optional() }, (c, i) => findConflicts(c, i.names.filter((n) => n.name.length > 1), i)),

  addMatter: desk('write', { clientId: zId, ...z.object(matterFields).partial().required({ title: true, area: true }).shape, parties: z.array(zParty).max(30).default([]), conflictNote: z.string().trim().max(1000).optional() }, (c, { parties, conflictNote, ...i }) => {
    mustSee(c, i.clientId)
    mustBeStaff(c, i.userId)
    const name = c.db.value<string>('SELECT name FROM clients WHERE id = ?', [i.clientId])!
    const hits = findConflicts(c, [{ name, side: 'client' }, ...parties.filter((p) => p.role === 'opponent').map((p) => ({ name: p.name, side: 'opponent' as const }))], { clientId: i.clientId }).filter((h) => h.opposite)
    const serious = hits.filter((h) => h.match === 'same')
    if (serious.length && (conflictNote?.length ?? 0) < 5) throw new AppError(`Möglicher Interessenkonflikt: ${show(serious[0]!)}. Bitte prüfen und das Ergebnis eintragen.`, 'conflictNote', 409)
    return c.db.tx(() => {
      const id = addMatter(c.db, { ...i, state: i.state ?? undefined, conflicts: JSON.stringify(hits.map(show)), conflictNote: conflictNote || null, conflictBy: c.user.id }, parties, c.user.id)
      c.audit('create', 'legalMatter', id, { clientId: i.clientId, title: i.title, conflicts: hits.length, conflictNote })
      return { id }
    })
  }),
  saveMatter: desk('write', { id: zId, ...z.object(matterFields).partial().shape }, (c, { id, ...i }) => {
    openMatter(c, id)
    mustBeStaff(c, i.userId)
    c.db.update('legalMatters', id, { ...i, state: i.state ?? undefined })
    c.audit('update', 'legalMatter', id, i)
    return true
  }),
  setMatterStatus: desk('write', { id: zId, status: z.enum(['open', 'waiting', 'closed']) }, (c, i) => {
    const row = matterOf(c, i.id)
    if (i.status === 'closed') {
      const open = deadlinesOf(c.db, row.id).filter((d) => d.status === 'open' || d.status === 'check')
      if (open.length) throw new AppError(`Es sind noch ${open.length === 1 ? 'eine Frist' : `${open.length} Fristen`} offen. Bitte zuerst erledigen oder streichen.`)
      const { balance } = moneyState(moneyEntries(c.db, row.id), today())
      if (balance !== 0) throw new AppError('Auf dem Anderkonto liegt noch Geld für diese Akte. Bitte zuerst auszahlen.')
    }
    c.db.update('legalMatters', row.id, i.status === 'closed' ? { status: 'closed', closed: today(), keepUntil: makeDate(year(today()) + 6, 12, 31) } : { status: i.status, closed: null, keepUntil: null })
    c.audit(i.status === 'closed' ? 'close' : 'open', 'legalMatter', row.id)
    return true
  }),

  saveParty: desk('write', { id: zId.optional(), matterId: zId, ...zParty.shape }, (c, { id, ...i }) => {
    const matter = openMatter(c, i.matterId)
    if (id) {
      if (partOf<PartyRow>(c, 'legalParties', id, 'Diesen Beteiligten').matterId !== matter.id) throw new AppError('Dieser Beteiligte gehört zu einer anderen Akte.')
      c.db.update('legalParties', id, i)
    } else id = c.db.insert('legalParties', i)
    c.audit('saveParty', 'legalMatter', matter.id, { id, name: i.name, role: i.role })
    const conflicts = i.role === 'opponent' ? findConflicts(c, [{ name: i.name, side: 'opponent' }], { matterId: matter.id }).filter((h) => h.opposite) : []
    return { id, conflicts }
  }),
  removeParty: desk('write', { id: zId }, (c, i) => {
    const row = partOf<PartyRow>(c, 'legalParties', i.id, 'Diesen Beteiligten')
    if (c.db.value('SELECT id FROM legalClaims WHERE debtorId = ?', [row.id])) throw new AppError('Gegen diese Person läuft ein Forderungskonto. Sie lässt sich nicht entfernen.')
    c.db.remove('legalParties', row.id)
    c.audit('removeParty', 'legalMatter', row.matterId, { name: row.name, role: row.role })
    return true
  }),
  addNote: desk('write', { matterId: zId, kind: z.enum(keys(noteKinds)), text: z.string().trim().min(1, 'Text fehlt').max(8000), day: zDate.optional() }, (c, i) => {
    openMatter(c, i.matterId)
    const now = new Date().toISOString()
    return { id: addNote(c.db, i.matterId, i.kind, i.text, c.user.id, i.day && i.day !== today() ? `${i.day}T12:00:00.000Z` : now) }
  }),
  /** Own notes of the last day; older ones are part of the file. */
  removeNote: desk('write', { id: zId }, (c, i) => {
    const row = partOf<{ id: number; matterId: number; userId: number | null; at: string }>(c, 'legalNotes', i.id, 'Diesen Vermerk')
    if (row.userId !== c.user.id || diffDays(localDay(row.at), today()) > 1) throw new AppError('Löschen lassen sich nur eigene Vermerke von heute und gestern.')
    c.db.remove('legalNotes', row.id)
    c.audit('removeNote', 'legalMatter', row.matterId)
    return true
  }),
  overview: desk('read', {}, (c) => {
    const seen = JSON.stringify(visibleClients(c.db, c.user, 'kanzlei:read'))
    const matters = c.db.all<{ id: number }>("SELECT id FROM legalMatters WHERE status <> 'closed' AND clientId IN (SELECT value FROM json_each($seen))", { seen })
    const days = legalSettings(c.db).moneyDays
    const money = matters.map((m) => moneyState(moneyEntries(c.db, m.id), today()))
    return { open: matters.length, money: money.reduce((n, m) => n + m.balance, 0), moneyLate: money.filter((m) => m.days > days).length }
  }),
}
