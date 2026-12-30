import { z } from 'zod'
import { formatDate } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, type Ctx, zDate, zId } from '../../module.ts'
import { namesFor } from '../documents/access.ts'
import { closedName, openNames } from '../files/service.ts'
import { askClient, finishRequest, requireStaff } from '../portal/service.ts'
import { expectedDocuments } from './expected.ts'
import { figuresOf } from './figures.ts'
import type { Reader } from './forms/types.ts'
import { getReturn, isDone, logReturn, type ReturnRow } from './store.ts'

export interface Paper {
  key: string
  title: string
  /** open: not asked for yet. waived: not needed this year. */
  state: 'open' | 'asked' | 'received' | 'waived'
  askedAt: string | null
  documents: { id: number; name: string; mime: string }[]
  /** Added by hand, not derived from the entries. */
  own: boolean
  /** What the client has collected for it. */
  receipts: { id: number; documentId: number | null; name: string | null; purpose: string | null; date: string | null; amount: Cents | null; part: Cents | null; note: string | null; takenAt: string | null }[]
}
export const refOf = (returnId: number, key: string) => `tax:${returnId}:${key}`

/** The document list of a return: what the entries call for, what was added by hand, and what the client has sent. Files have their names only for a person (`c`), and only those they may open; receipts open for everybody who collects them. */
export function papersOf(db: Db, owner: Client, row: ReturnRow, reader: Reader, c?: Ctx): Paper[] {
  const hidden = () => closedName
  const [named, receiptNamed] = c ? [namesFor(c, owner.id), openNames(c)] : [hidden, hidden]
  const saved = new Map(db.all<{ key: string; title: string; state: Paper['state']; askedAt: string | null }>('SELECT key, title, state, askedAt FROM taxItems WHERE returnId = ? ORDER BY id', [row.id]).map((x) => [x.key, x]))
  const files = db.all<{ key: string; id: number; name: string; mime: string }>(
    `SELECT substr(f.path, 7) AS key, d.id, d.name, d.mime FROM taxFieldDocuments f JOIN documents d ON d.id = f.documentId WHERE f.returnId = $id AND f.path LIKE 'paper:%' AND d.deletedAt IS NULL
     UNION SELECT substr(q.ref, length($prefix) + 1), d.id, d.name, d.mime FROM portalRequests q JOIN portalRequestFiles x ON x.requestId = q.id JOIN documents d ON d.id = x.documentId WHERE q.clientId = $clientId AND q.ref LIKE $prefix || '%' AND d.deletedAt IS NULL`,
    { id: row.id, clientId: owner.id, prefix: refOf(row.id, '') })
  const answered = new Set(db.all<{ ref: string }>("SELECT ref FROM portalRequests WHERE clientId = ? AND ref LIKE ? AND status IN ('answered','done')", [owner.id, `${refOf(row.id, '')}%`]).map((x) => x.ref))
  const receipts = Map.groupBy(db.all<Paper['receipts'][number] & { key: string }>('SELECT x.id, x.key, x.documentId, d.name, x.purpose, x.date, x.amount, x.part, x.note, x.takenAt FROM taxReceipts x LEFT JOIN documents d ON d.id = x.documentId WHERE x.returnId = ? ORDER BY x.id', [row.id]), (x) => x.key)
  const expected = expectedDocuments(row, owner, reader)
  const list = [...expected.map((e) => ({ ...e, own: false })), ...[...saved.values()].filter((s) => !expected.some((e) => e.key === s.key)).map((s) => ({ key: s.key, title: s.title, own: s.key.startsWith('own:') }))]
  return list.map((e): Paper => {
    const documents = files.filter((f) => f.key === e.key).map(({ id, name, mime }) => ({ id, name: named(id, name), mime }))
    const known = saved.get(e.key)
    const state = known?.state === 'waived' ? 'waived' : documents.length || answered.has(refOf(row.id, e.key)) || known?.state === 'received' ? 'received' : (known?.state ?? 'open')
    return { ...e, state, askedAt: known?.askedAt ?? null, documents, receipts: (receipts.get(e.key) ?? []).map(({ key: _, ...x }) => ({ ...x, name: x.name && receiptNamed(x.documentId, x.name) })) }
  })
}

const put = (db: Db, returnId: number, key: string, title: string, state: Paper['state']) =>
  db.run('INSERT INTO taxItems (returnId, key, title, state) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET state = excluded.state', [returnId, key, title, state])

/** Once nothing is missing any more, the return moves on by itself. */
export function settlePapers(db: Db, owner: Client, row: ReturnRow): void {
  if (row.status !== 'requested') return
  if (papersOf(db, owner, row, figuresOf(db, owner, row).reader).some((p) => p.state === 'open' || p.state === 'asked')) return
  db.update('taxReturns', row.id, { status: 'complete' })
  logReturn(db, row.id, 'status', null, 'Unterlagen vollständig')
}

export const paperApi = {
  paper: client('steuern:write', { id: zId, key: z.string().max(80), title: z.string().trim().min(2).max(200), state: z.enum(['open', 'received', 'waived']) }, (c, i) => {
    const row = getReturn(c.db, c.clientId, i.id)
    put(c.db, row.id, i.key, i.title, i.state)
    if (i.state !== 'open') finishRequest(c.db, refOf(row.id, i.key))
    settlePapers(c.db, c.client, row)
    return true
  }),
  addPaper: client('steuern:write', { id: zId, title: z.string().trim().min(2, 'Bitte benennen').max(200) }, (c, i) => {
    const row = getReturn(c.db, c.clientId, i.id)
    put(c.db, row.id, `own:${crypto.randomUUID().slice(0, 8)}`, i.title, 'open')
    return true
  }),
  /** Puts the missing documents on the client's list in the portal. */
  requestPapers: client('steuern:write', { id: zId, keys: z.array(z.string().max(80)).min(1, 'Bitte mindestens eine Unterlage wählen').max(100), due: zDate.nullable(), text: z.string().trim().max(1000).optional() }, (c, i) => {
    requireStaff(c.user)
    const row = getReturn(c.db, c.clientId, i.id)
    if (isDone(row)) throw new AppError('Diese Erklärung ist schon abgegeben.')
    const papers = papersOf(c.db, c.client, row, figuresOf(c.db, c.client, row).reader).filter((p) => i.keys.includes(p.key) && p.state !== 'received')
    for (const p of papers) {
      put(c.db, row.id, p.key, p.title, 'asked')
      c.db.run('UPDATE taxItems SET askedAt = ? WHERE returnId = ? AND key = ?', [new Date().toISOString(), row.id, p.key])
      askClient(c.db, { clientId: c.clientId, kind: 'document', title: p.title, text: i.text || null, due: i.due, area: 'steuern', ref: refOf(row.id, p.key), userId: c.user.id })
    }
    if (row.status === 'open' || row.status === 'complete') c.db.update('taxReturns', row.id, { status: 'requested' })
    logReturn(c.db, row.id, 'requested', c.user.id, `${papers.length} Stück${i.due ? `, bis ${formatDate(i.due)}` : ''}`)
    return { asked: papers.length }
  }),
}
