import { z } from 'zod'
import { formatDate, today, year as yearOf } from '../../../core/dates.ts'
import { type Cents, sum } from '../../../core/money.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, type ClientCtx, type Ctx, fileResponse, type RouteCtx, zCents, zDate, zId } from '../../module.ts'
import { clientSetting, saveClientSetting } from '../clients/index.ts'
import { typeOf } from '../documents/mime.ts'
import { readFile } from '../documents/read/extract.ts'
import { contextFor } from '../documents/reader.ts'
import { type Doc, removeDoc } from '../documents/store.ts'
import { getDocument, readDocument, requireOpen, saveDocument } from '../files/service.ts'
import { finishRequest, notify, requireStaff } from '../portal/service.ts'
import { comesLater, extraLines, lineKind, topicOrder } from './collectLines.ts'
import { isEstYear } from './est.ts'
import { figuresOf } from './figures.ts'
import { only } from './forms/types.ts'
import { type Paper, papersOf, refOf, settlePapers } from './papers.ts'
import { change, dueOf, ensureReturn, kindsFor } from './returns.ts'
import { getReturn, isDone, logReturn, type ReturnRow } from './store.ts'

/** Private persons may start a year alone; for a business the firm decides. */
export const mayCollect = (db: Db, c: Client): boolean =>
  kindsFor(db, c).includes('est') && clientSetting(getClient(db, c.id), 'taxCollect', { on: c.legalForm === 'privat' }).on

function requireCollecting(c: Ctx, owner: Client): void {
  if (c.user.kind === 'staff' ? !c.can('steuern:write', owner.id) : !mayCollect(c.db, owner)) throw new AppError(c.user.kind === 'staff' ? 'Dafür fehlt das Recht.' : 'Ihre Kanzlei hat das Sammeln von Belegen hier nicht freigeschaltet.')
}
/** The income tax return of a year, still open for receipts. */
function collecting(c: Ctx, owner: Client, id: number): ReturnRow {
  requireCollecting(c, owner)
  const row = getReturn(c.db, owner.id, id)
  if (row.kind !== 'est') throw new AppError('Diese Steuererklärung gibt es nicht.', undefined, 404)
  if (isDone(row)) throw new AppError(`Die Steuererklärung ${row.year} ist abgegeben. Weitere Belege bitte als Nachricht schicken.`)
  return row
}

const linesFor = (db: Db, owner: Client, row: ReturnRow, c?: Ctx): Paper[] => papersOf(db, owner, row, figuresOf(db, owner, row).reader, c)
function requireLine(db: Db, owner: Client, row: ReturnRow, key: string): Paper {
  const found = linesFor(db, owner, row).find((l) => l.key === key)
  if (!found) throw new AppError('Diese Zeile gibt es nicht.', 'key')
  return found
}
function openReceipt(db: Db, row: ReturnRow, id: number) {
  const found = db.one<{ id: number; key: string; documentId: number | null; takenAt: string | null }>('SELECT id, key, documentId, takenAt FROM taxReceipts WHERE id = ? AND returnId = ?', [id, row.id])
  if (!found) throw new AppError('Diesen Beleg gibt es nicht.', undefined, 404)
  if (found.takenAt) throw new AppError('Diesen Beleg hat Ihre Kanzlei schon in die Erklärung übernommen. Schreiben Sie ihr bitte, wenn etwas nicht stimmt.')
  return found
}

/** Something new has come in: the line is needed after all, a request is answered, and the firm hears of it. */
function arrived(c: Ctx, owner: Client, row: ReturnRow, line: Pick<Paper, 'key' | 'title' | 'state'>): void {
  c.db.run("INSERT INTO taxItems (returnId, key, title, state, doneAt) VALUES (?, ?, ?, 'received', ?) ON CONFLICT DO UPDATE SET state = 'received', doneAt = excluded.doneAt", [row.id, line.key, line.title, new Date().toISOString()])
  finishRequest(c.db, refOf(row.id, line.key))
  settlePapers(c.db, owner, row)
  if (c.user.kind !== 'staff') tellFirm(c.db, owner, row, `Neue Belege für die Steuer ${row.year}`)
}
const tellFirm = (db: Db, owner: Client, row: Pick<ReturnRow, 'id'>, title: string) => notify(db, { clientId: owner.id, to: 'firm', permission: 'steuern:read', title, href: `/m/${owner.id}/steuern/${row.id}?ansicht=unterlagen` })

const yearsOpen = (): number[] => [yearOf(today()), yearOf(today()) - 1].filter(isEstYear)
const zNote = z.string().trim().max(200).nullable().default(null)
const zMoney = zCents.nonnegative().max(1e10).nullable().default(null)
const zKey = z.string().max(80)

export const collectApi = {
  /** "Meine Steuern": the years of a client, and what has been collected for one of them. */
  collect: client('steuern:read', { year: z.number().int().optional() }, (c, i) => {
    const rows = c.db.all<ReturnRow>("SELECT * FROM taxReturns WHERE clientId = ? AND kind = 'est' ORDER BY year DESC", [c.clientId])
    const allowed = mayCollect(c.db, c.client)
    const startable = allowed ? yearsOpen().filter((y) => !rows.some((r) => r.year === y)) : []
    const row = i.year === undefined ? (rows.find((r) => !isDone(r)) ?? null) : (rows.find((r) => r.year === i.year) ?? null)
    return { allowed, startable, years: rows.map((r) => ({ year: r.year, closed: isDone(r) })), current: row && currentOf(c, row) }
  }),
  startYear: client('steuern:read', { year: z.number().int() }, (c, i) => {
    requireCollecting(c, c.client)
    const existing = c.db.value<number>("SELECT id FROM taxReturns WHERE clientId = ? AND year = ? AND kind = 'est'", [c.clientId, i.year])
    if (existing) return { id: existing }
    if (!yearsOpen().includes(i.year)) throw new AppError(`Das Jahr ${i.year} kann nur Ihre Kanzlei anlegen.`, 'year')
    const id = ensureReturn(c.db, c.client, i.year, 'est', { userId: c.user.id })
    if (c.user.kind !== 'staff') tellFirm(c.db, c.client, { id }, `${c.client.name} hat das Steuerjahr ${i.year} angefangen`)
    c.audit('startYear', 'taxReturn', id, i)
    return { id }
  }),
  /** "Trifft auf mich nicht zu", or back again. */
  setLine: client('steuern:read', { id: zId, key: zKey, needed: z.boolean() }, (c, i) => {
    const row = collecting(c, c.client, i.id)
    const { key, title, receipts } = requireLine(c.db, c.client, row, i.key)
    if (!i.needed && receipts.length) throw new AppError('Zu dieser Zeile gibt es schon Belege.')
    c.db.run('INSERT INTO taxItems (returnId, key, title, state) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET state = excluded.state', [row.id, key, title, i.needed ? 'open' : 'waived'])
    if (!i.needed) {
      finishRequest(c.db, refOf(row.id, key))
      settlePapers(c.db, c.client, row)
    }
    return true
  }),
  addLine: client('steuern:read', { id: zId, kind: z.enum(Object.keys(extraLines) as [string, ...string[]]) }, (c, i) => {
    const row = collecting(c, c.client, i.id)
    const { key, title } = extraLines[i.kind]!
    if (linesFor(c.db, c.client, row).some((l) => l.key === key)) throw new AppError('Diese Zeile gibt es schon.')
    c.db.insert('taxItems', { returnId: row.id, key, title })
    return { key }
  }),
  /** Amount and purpose of a receipt; without `receiptId` a payment that has no paper. */
  saveReceipt: client('steuern:read', { id: zId, receiptId: zId.optional(), key: zKey, purpose: z.string().max(20).nullable().default(null), date: zDate.nullable().default(null), amount: zMoney, part: zMoney, note: zNote }, (c, i) => {
    const row = collecting(c, c.client, i.id)
    const line = requireLine(c.db, c.client, row, i.key)
    const { purposes, part } = lineKind(line.key)
    if (i.purpose && !purposes?.[i.purpose]) throw new AppError('Bitte auswählen, wofür der Beleg ist.', 'purpose')
    if (i.part && (!part || i.part > (i.amount ?? 0))) throw new AppError('Dieser Teil ist höher als der Betrag.', 'part')
    if (i.date && i.date > today()) throw new AppError('Das Datum liegt in der Zukunft.', 'date')
    if (!i.receiptId && !i.amount && !i.note) throw new AppError('Bitte einen Betrag oder eine Bemerkung eintragen.', 'amount')
    const values = { key: line.key, purpose: i.purpose, date: i.date, amount: i.amount, part: part ? i.part : null, note: i.note || null }
    if (i.receiptId) {
      const old = openReceipt(c.db, row, i.receiptId)
      c.db.update('taxReceipts', old.id, values)
      if (old.documentId) c.db.update('documents', old.documentId, { title: i.note || line.title, date: i.date ?? undefined, amount: i.amount })
      return { id: old.id }
    }
    const id = c.db.insert('taxReceipts', { returnId: row.id, ...values, createdAt: new Date().toISOString(), createdBy: c.user.id })
    arrived(c, c.client, row, line)
    return { id }
  }),
  removeReceipt: client('steuern:read', { id: zId, receiptId: zId }, (c, i) => {
    const row = collecting(c, c.client, i.id)
    const old = openReceipt(c.db, row, i.receiptId)
    c.db.remove('taxReceipts', old.id)
    if (old.documentId) {
      c.db.run('DELETE FROM taxFieldDocuments WHERE returnId = ? AND documentId = ?', [row.id, old.documentId])
      removeDoc(c.db, c.client, getDocument(c.db, c.clientId, old.documentId) as Doc, 'Beim Sammeln für die Steuer zurückgenommen', c.user.id)
    }
    if (!c.db.value('SELECT 1 FROM taxReceipts WHERE returnId = ? AND key = ?', [row.id, old.key])) c.db.run("UPDATE taxItems SET state = 'open', doneAt = NULL WHERE returnId = ? AND key = ? AND state = 'received'", [row.id, old.key])
    c.audit('delete', 'taxReceipt', old.id, old)
    return true
  }),
  /** "Alles da": the firm can begin. */
  finishCollecting: client('steuern:read', { id: zId }, (c, i) => {
    const row = collecting(c, c.client, i.id)
    c.db.update('taxReturns', row.id, { collectedAt: new Date().toISOString(), ...(row.status === 'open' || row.status === 'requested' ? { status: 'complete' } : {}) })
    logReturn(c.db, row.id, 'collected', c.user.id, 'Mandant: alle Belege sind da')
    tellFirm(c.db, c.client, row, `${c.client.name}: alle Belege für die Steuer ${row.year} sind da`)
    return true
  }),

  collecting: client('steuern:read', {}, (c) => ({ possible: kindsFor(c.db, c.client).includes('est'), on: mayCollect(c.db, c.client) })),
  allowCollecting: client('steuern:write', { on: z.boolean() }, (c, i) => {
    requireStaff(c.user)
    if (!kindsFor(c.db, c.client).includes('est')) throw new AppError('Belege sammeln geht nur für die Einkommensteuer.')
    saveClientSetting(c.db, c.clientId, 'taxCollect', { on: i.on })
    c.audit('update', 'client', c.clientId, { taxCollect: i.on })
    return true
  }),
  /** The firm moves the amounts of a line into the fields of the return. */
  takeReceipts: client('steuern:write', { id: zId, key: zKey }, (c, i) => {
    requireStaff(c.user)
    const row = getReturn(c.db, c.clientId, i.id)
    const line = requireLine(c.db, c.client, row, i.key)
    const open = line.receipts.filter((r) => !r.takenAt && r.amount)
    if (!open.length || !lineKind(line.key).purposes) throw new AppError('Hier gibt es nichts zu übernehmen.')
    takeOver(c, row, line, open)
    c.db.run('UPDATE taxReceipts SET takenAt = ?, takenBy = ? WHERE id IN (SELECT value FROM json_each(?))', [new Date().toISOString(), c.user.id, JSON.stringify(open.map((r) => r.id))])
    return { taken: open.length, amount: sum(open.map((r) => r.amount ?? 0)) }
  }),
}

type Receipt = Paper['receipts'][number]
/** Where a line belongs in the return: single fields grow by the sum, lists get one entry for each receipt. */
function takeOver(c: ClientCtx, row: ReturnRow, line: Paper, receipts: Receipt[]): void {
  const [kind = '', ...rest] = (line.key.startsWith('more:') ? line.key.slice(5) : line.key).split(':')
  const first = Object.keys(lineKind(line.key).purposes!)[0]!
  const attached: [path: string, documentId: number][] = []
  change(c, row, (data) => {
    const entry = (group: string, id: string) => {
      const items = (data[group] ??= [])
      let item = items.find((x) => x.id === id)
      if (!item) items.push((item = { id, values: {} }))
      return item.values
    }
    const grow = (group: string, id: string, field: string, amount: Cents, r: Receipt) => {
      const values = entry(group, id)
      values[field] = Number(values[field] ?? 0) + amount
      if (r.documentId) attached.push([`${group}/${id}/${field}`, r.documentId])
    }
    for (const r of receipts) {
      const purpose = r.purpose ?? first
      const amount = r.amount!
      const own = `beleg-${r.id}`
      const list = (group: string, field: string, values: Record<string, string | number | null>) => {
        Object.assign(entry(group, own), Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null)))
        if (r.documentId) attached.push([`${group}/${own}/${field}`, r.documentId])
      }
      if (kind === 'household') list('household', 'labour', { what: r.note ?? 'Rechnung laut Beleg', kind: purpose, total: amount, labour: r.part })
      else if (kind === 'donations') purpose === 'party' ? grow('special', only, 'party', amount, r) : list('donation', 'amount', { recipient: r.note ?? 'Spende laut Beleg', amount, paid: r.date })
      else if (kind === 'health') {
        const id = `beleg-${purpose}`
        Object.assign(entry('burden', id), { what: lineKind(line.key).purposes![purpose]!, kind: purpose })
        grow('burden', id, 'amount', amount, r)
        if (r.part) entry('burden', id).refunded = Number(entry('burden', id).refunded ?? 0) + r.part
      } else if (kind === 'work') grow(`costs:${rest[0] ?? 'A'}`, only, purpose, amount, r)
      else if (kind === 'insurance') grow('insurance:A', only, purpose, amount, r)
      else if (kind === 'child' || kind === 'rental') {
        const id = rest.join(':') || data[kind]?.[0]?.id
        if (!id) throw new AppError(kind === 'child' ? 'Bitte zuerst das Kind in der Erklärung anlegen.' : 'Bitte zuerst das Objekt in der Erklärung anlegen.')
        grow(kind, id, purpose, amount, r)
      }
    }
  }, { receipts: receipts.map((r) => r.id) })
  for (const [path, documentId] of attached) c.db.run('INSERT OR IGNORE INTO taxFieldDocuments (returnId, path, documentId) VALUES (?, ?, ?)', [row.id, path, documentId])
}

function currentOf(c: ClientCtx, row: ReturnRow) {
  const over = yearOf(today()) > row.year
  const lines = linesFor(c.db, c.client, row, c).map((p) => {
    const state = p.state === 'waived' ? 'waived' : p.receipts.length || p.documents.length || p.state === 'received' ? 'here' : p.state === 'asked' ? 'asked' : !over && comesLater(p.key) ? 'later' : 'missing'
    return { key: p.key, title: p.title, state, receipts: p.receipts, sum: sum(p.receipts.map((r) => r.amount ?? 0)) } as const
  })
  const byTopic = Map.groupBy(lines, (l) => lineKind(l.key).topic)
  return {
    id: row.id, year: row.year, due: dueOf(c.db, row), closed: isDone(row), over, finishedAt: row.collectedAt,
    topics: topicOrder.flatMap((title) => (byTopic.has(title) ? [{ title, lines: byTopic.get(title)! }] : [])),
    more: Object.entries(extraLines).filter(([, x]) => !lines.some((l) => l.key === x.key)).map(([kind, x]) => ({ kind, title: x.title })),
  }
}

/** Amount, day and issuer, as far as rules find them; a photo without text gives nothing. */
async function readReceipt(db: Db, owner: Client, bytes: Uint8Array, mime: string): Promise<{ amount: Cents | null; date: string | null; note: string | null }> {
  if (!/^(application\/(pdf|xml)|image\/)/.test(mime)) return { amount: null, date: null, note: null }
  const found = await readFile(bytes, mime, contextFor(db, owner)).catch(() => null)
  const f = found?.reading.fields
  return { amount: f?.gross && (f.currency?.value ?? 'EUR') === 'EUR' && f.gross.value > 0 ? f.gross.value : null, date: f?.date && f.date.value <= today() ? f.date.value : null, note: f?.partner?.value.slice(0, 200) ?? null }
}

/** POST /taxes/:clientId/collect/:id with files and the key of the line: every file is a receipt at once, so that no photo gets lost. */
export async function uploadReceipts(c: RouteCtx): Promise<Response> {
  const owner = c.requireClient(Number(c.params.clientId), 'steuern:read')
  const id = Number(c.params.id)
  const row = collecting(c, owner, id)
  const form = await c.req.formData()
  const line = requireLine(c.db, owner, row, zKey.parse(form.get('key')))
  const files = form.getAll('file').filter((f): f is File => typeof f !== 'string')
  if (!files.length) throw new AppError('Es ist keine Datei angekommen.')
  const read = await Promise.all(files.slice(0, 20).map(async (f) => {
    const bytes = new Uint8Array(await f.arrayBuffer())
    const mime = typeOf(f.name, bytes)
    return { name: f.name || 'Beleg', bytes, mime, found: await readReceipt(c.db, owner, bytes, mime) }
  }))
  const ids = c.db.tx(() => {
    collecting(c, owner, id)
    const list = read.map(({ name, bytes, mime, found }) => {
      const documentId = saveDocument(c.db, { clientId: owner.id, name, mime, bytes, kind: 'tax', status: 'filed', title: found.note ?? line.title, date: found.date ?? today(), amount: found.amount, source: 'portal', data: { taxReturn: row.id, year: row.year }, userId: c.user.id })
      const before = c.db.one<{ createdAt: string }>('SELECT r.createdAt FROM taxReceipts r JOIN documents d ON d.id = r.documentId WHERE r.returnId = ? AND d.sha = (SELECT sha FROM documents WHERE id = ?)', [row.id, documentId])
      if (before) throw new AppError(`„${name}“ haben Sie schon am ${formatDate(before.createdAt.slice(0, 10))} geschickt.`)
      c.db.insert('taxFieldDocuments', { returnId: row.id, path: `paper:${line.key}`, documentId })
      return c.db.insert('taxReceipts', { returnId: row.id, key: line.key, documentId, ...found, createdAt: new Date().toISOString(), createdBy: c.user.id })
    })
    arrived(c, owner, row, line)
    c.audit('upload', 'taxReceipt', list[0]!, { ids: list, key: line.key })
    return list
  })
  return Response.json({ ids })
}

/** GET /taxes/:clientId/collect/:id/files/:receiptId: the client sees the own receipts without a right to all documents. */
export function receiptFile(c: RouteCtx): Response {
  const owner = c.requireClient(Number(c.params.clientId), 'steuern:read')
  const documentId = c.db.value<number>('SELECT x.documentId FROM taxReceipts x JOIN taxReturns r ON r.id = x.returnId WHERE x.id = ? AND x.returnId = ? AND r.clientId = ?', [Number(c.params.receiptId), Number(c.params.id), owner.id])
  if (!documentId) throw new AppError('Diesen Beleg gibt es nicht.', undefined, 404)
  const doc = getDocument(c.db, owner.id, documentId)
  requireOpen(c, doc)
  return fileResponse(readDocument(c.db, doc), doc.name, doc.mime, doc.mime === 'application/pdf' || /^image\/(png|jpeg|webp)$/.test(doc.mime))
}
