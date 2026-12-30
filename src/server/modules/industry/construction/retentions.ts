import { z } from 'zod'
import { addDays, today } from '../../../../core/dates.ts'
import { deferVat } from '../../../../core/industry/construction/retention.ts'
import { splitGross, sum } from '../../../../core/money.ts'
import type { EntryInput } from '../../../../core/ledger/types.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../../module.ts'
import { getPartner } from '../../invoicing/docs.ts'
import { getChart } from '../../ledger/chart.ts'
import { deleteEntry, getEntry, onPosted, onRemoved, post, reverseEntry } from '../../ledger/service.ts'
import { items } from '../../opos/service.ts'
import { requirePack } from '../store.ts'
import { buildAccount } from './accounts.ts'
import { getProject } from './projects.ts'

export interface Retention {
  id: number
  clientId: number
  projectId: number | null
  direction: 'customer' | 'supplier'
  partnerId: number
  doc1: string
  date: string
  amount: number
  kind: 'performance' | 'warranty'
  dueDate: string
  state: 'open' | 'released' | 'guarantee'
  endedOn: string | null
  guarantor: string | null
  guaranteeNr: string | null
  vatRate: number
  /** The VAT waits for the payment. */
  deferred: number
  /** Why no guarantee was to be had. */
  reason: string | null
  account: string
  note: string | null
}
export type RetentionRow = Retention & { partner: string; partnerAccount: string; project: string | null; entries: number }

const load = (db: Db, clientId: number, id: number): Retention => {
  const row = db.one<Retention>('SELECT * FROM buildRetentions WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diesen Einbehalt gibt es nicht.', undefined, 404)
  return row
}
export const retentions = (db: Db, clientId: number, projectId: number | null = null): RetentionRow[] =>
  db.all(
    `SELECT r.*, p.name AS partner, p.account AS partnerAccount, b.nr AS project, (SELECT COUNT(*) FROM entries e WHERE e.clientId = r.clientId AND e.origin LIKE 'invoice:retention:' || r.id || ':%') AS entries
     FROM buildRetentions r JOIN partners p ON p.id = r.partnerId LEFT JOIN buildProjects b ON b.id = r.projectId
     WHERE r.clientId = $clientId AND ($projectId IS NULL OR r.projectId = $projectId) ORDER BY r.state <> 'open', r.dueDate, r.id`, { clientId, projectId })

/** Number of the item that comes back when the retention is due. */
const laterDoc = (doc1: string): string => `${doc1}-SE`
/** Starts with "invoice:", so that invoicing does not take the retention on a down payment for money received. */
const origin = (r: Pick<Retention, 'id'>, what: string) => `invoice:retention:${r.id}:${what}`

/** Tax from "due" to "not yet due", or back. The negative base keeps the return right in both months. */
function vatShift(db: Db, c: Client, r: Retention, date: string, due: boolean): EntryInput {
  const chart = getChart(db, c)
  const [out, waiting] = c.chart === 'skr03' ? ['1776', '1766'] : ['3806', '3816']
  const { net, tax } = splitGross(r.amount, r.vatRate)
  return { date, account: chart.std(due ? waiting : out), contra: chart.std(due ? out : waiting), side: 'S', amount: tax, taxKey: '3', vatBase: net, doc1: r.doc1, text: `USt Einbehalt ${r.doc1} ${due ? 'fällig' : 'noch nicht fällig'}`, origin: origin(r, due ? 'due' : 'wait') }
}

function release(db: Db, c: Client, r: Retention, o: { date: string; dueDate: string; state: 'released' | 'guarantee' }, userId: number | null): void {
  const { account, name } = getPartner(db, c.id, r.partnerId)
  post(db, c.id, [{
    date: o.date, account, contra: r.account, side: r.direction === 'customer' ? 'S' : 'H', amount: r.amount, doc1: laterDoc(r.doc1), dueDate: o.dueDate,
    text: `Einbehalt ${r.doc1} ${o.state === 'guarantee' ? 'gegen Bürgschaft' : 'fällig'} ${name}`.slice(0, 60), origin: origin(r, 'end'),
  }], { userId, origin: 'invoices' })
}

// The tax that waited becomes due with the money: § 17 Abs. 2 Nr. 1 Satz 2 UStG.
onPosted((db, { client: c, entry, postings }) => {
  if (!entry.doc1?.endsWith('-SE') || entry.origin?.startsWith('invoice:')) return
  const r = db.one<Retention>("SELECT * FROM buildRetentions WHERE clientId = ? AND direction = 'customer' AND deferred = 1 AND state <> 'open' AND doc1 = ?", [c.id, entry.doc1.slice(0, -3)])
  if (!r || db.value('SELECT id FROM entries WHERE clientId = ? AND origin LIKE ?', [c.id, `${origin(r, 'due')}%`])) return
  const { account } = getPartner(db, c.id, r.partnerId)
  if (sum(postings.filter((p) => p.account === account).map((p) => p.credit - p.debit)) <= 0) return
  post(db, c.id, [{ ...vatShift(db, c, r, entry.date, true), origin: `${origin(r, 'due')}:${entry.id}` }], { userId: entry.createdBy, origin: 'invoices' })
})
onRemoved((db, { client: c, entry }) => {
  if (!entry.doc1?.endsWith('-SE')) return
  for (const e of db.all<{ id: number; journalNo: number | null }>("SELECT id, journalNo FROM entries WHERE clientId = ? AND origin LIKE 'invoice:retention:%:due:' || ?", [c.id, entry.id])) e.journalNo === null ? deleteEntry(db, c.id, e.id) : reverseEntry(db, c.id, e.id)
})

const zRetention = {
  partnerId: zId, projectId: zId.nullable(), doc1: z.string().trim().min(1).max(36), date: zDate, amount: zCents.positive(), kind: z.enum(['performance', 'warranty']), dueDate: zDate, vatRate: z.number().min(0).max(30),
  guaranteeImpossible: z.boolean(), reason: z.string().trim().max(500).nullable(), note: z.string().max(500).nullable(),
}
type NewRetention = z.infer<z.ZodObject<typeof zRetention>>

/** Moves the retention from the account of the partner to an account of its own, with the tax when it may wait. */
export function createRetention(db: Db, c: Client, i: NewRetention, userId: number | null): { id: number; deferred: boolean } {
  const partner = getPartner(db, c.id, i.partnerId)
  if (i.projectId) getProject(db, c.id, i.projectId)
  if (i.dueDate <= i.date) throw new AppError('Der Einbehalt muss nach der Rechnung fällig werden.', 'dueDate')
  if (c.profitMethod !== 'bilanz') throw new AppError('Einbehalte auf eigenen Konten gibt es nur mit Bilanz. Bei der Einnahmenüberschussrechnung zählt erst die Zahlung.')
  const item = items(db, c.id, { account: partner.account }).find((d) => d.doc1 === i.doc1)
  if (!item || item.open < i.amount) throw new AppError('Der Einbehalt ist höher als der offene Betrag dieser Rechnung.', 'amount')
  const wait = partner.kind === 'customer' ? deferVat({ date: i.date, dueDate: i.dueDate, amount: i.amount, vatRate: i.vatRate, guaranteeImpossible: i.guaranteeImpossible, soll: c.vatMethod === 'soll' }) : null
  const deferred = wait?.deferred ?? false
  if (deferred && !i.reason) throw new AppError('Bitte notieren Sie, warum keine Bürgschaft möglich war. Das Finanzamt verlangt den Nachweis im Einzelfall.', 'reason')
  if (deferred && i.vatRate !== 19) throw new AppError('Die Steuer lässt sich hier nur für Rechnungen mit 19 % verschieben.', 'vatRate')
  const account = buildAccount(c, `${partner.kind}${i.kind === 'performance' ? 'Performance' : 'Warranty'}`)
  return db.tx(() => {
    const id = db.insert('buildRetentions', {
      clientId: c.id, projectId: i.projectId, direction: partner.kind, partnerId: partner.id, doc1: i.doc1, date: i.date, amount: i.amount, kind: i.kind, dueDate: i.dueDate, vatRate: i.vatRate, deferred,
      reason: deferred ? i.reason : null, account, note: i.note, createdAt: new Date().toISOString(), createdBy: userId,
    })
    const r = load(db, c.id, id)
    post(db, c.id, [
      { date: i.date, account: partner.account, contra: account, side: partner.kind === 'customer' ? 'H' : 'S', amount: i.amount, doc1: i.doc1, dueDate: i.dueDate, text: `Einbehalt ${i.doc1} ${partner.name}`.slice(0, 60), origin: origin(r, 'start') },
      ...(deferred ? [vatShift(db, c, r, i.date, false)] : []),
    ], { userId, origin: 'invoices' })
    return { id, deferred }
  })
}

const pack = 'construction' as const
export const retentionApi = {
  buildRetentions: client('rewe:read', {}, (c) => {
    requirePack(c.db, c.clientId, pack)
    const rows = retentions(c.db, c.clientId)
    const open = rows.filter((r) => r.state === 'open')
    const total = (direction: Retention['direction']) => sum(open.filter((r) => r.direction === direction).map((r) => r.amount))
    return { rows, customers: total('customer'), suppliers: total('supplier'), due: open.filter((r) => r.dueDate <= today()).length }
  }),
  /** Open invoices a retention can be taken from. */
  buildRetentionDocs: client('rewe:read', { partnerId: zId }, (c, i) => {
    const partner = getPartner(c.db, c.clientId, i.partnerId)
    const taken = new Set(c.db.all<{ doc1: string }>('SELECT doc1 FROM buildRetentions WHERE clientId = ? AND partnerId = ?', [c.clientId, partner.id]).map((r) => r.doc1))
    return items(c.db, c.clientId, { account: partner.account }).filter((d) => d.open > 0 && d.doc1 && !taken.has(d.doc1)).map((d) => ({ doc1: d.doc1!, date: d.date, amount: d.amount, open: d.open, text: d.text }))
  }),
  buildSaveRetention: client('rewe:write', zRetention, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const made = createRetention(c.db, c.client, i, c.user.id)
    c.audit('create', 'buildRetention', made.id, i)
    return made
  }),
  /** Due, or replaced by a guarantee: either way the money is owed now and goes back to the account of the partner. */
  buildEndRetention: client('rewe:write', { id: zId, date: zDate, termDays: z.number().int().min(0).max(120), guarantee: z.object({ guarantor: z.string().trim().min(1).max(120), nr: z.string().trim().max(60).nullable() }).nullable() }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const r = load(c.db, c.clientId, i.id)
    if (r.state !== 'open') throw new AppError('Dieser Einbehalt ist schon erledigt.')
    if (i.date < r.date) throw new AppError('Das Datum liegt vor der Rechnung.', 'date')
    const state = i.guarantee ? 'guarantee' : 'released'
    c.db.tx(() => {
      release(c.db, c.client, r, { date: i.date, dueDate: addDays(i.date, i.termDays), state }, c.user.id)
      c.db.update('buildRetentions', r.id, { state, endedOn: i.date, guarantor: i.guarantee?.guarantor ?? null, guaranteeNr: i.guarantee?.nr ?? null })
      c.audit('end', 'buildRetention', r.id, i)
    })
    return { doc1: laterDoc(r.doc1) }
  }),
  buildRemoveRetention: client('rewe:write', { id: zId }, (c, i) => {
    const r = load(c.db, c.clientId, i.id)
    c.db.tx(() => {
      const own = c.db.all<{ id: number }>("SELECT id FROM entries WHERE clientId = ? AND origin LIKE 'invoice:retention:' || ? || ':%' AND id NOT IN (SELECT reversalOf FROM entries WHERE reversalOf IS NOT NULL) ORDER BY id DESC", [c.clientId, r.id])
      for (const { id } of own) getEntry(c.db, c.clientId, id).journalNo === null ? deleteEntry(c.db, c.clientId, id, c.user.id) : reverseEntry(c.db, c.clientId, id, { userId: c.user.id })
      c.db.remove('buildRetentions', r.id)
      c.audit('delete', 'buildRetention', r.id, { doc1: r.doc1, amount: r.amount })
    })
  }),
}
