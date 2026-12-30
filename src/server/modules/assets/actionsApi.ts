import { z } from 'zod'
import { endOfMonth, today } from '../../../core/dates.ts'
import { type Cents, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, client, type Client, type ClientCtx, zCents, zDate, zId } from '../../module.ts'
import { fiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { adoptDepreciation, attachEntry, captureEntry, propose, reconcile } from './capture.ts'
import { bookDepreciation, depreciationDue, undoRun } from './due.ts'
import { type EntryView, rehearse, viewEntries, withEntries } from './entries.ts'
import { addCost, completeAsset, disposeAsset, type EventResult, lifeAsset, transferAsset, undoEvent, valueAsset } from './events.ts'
import { ownLives } from './lifeTables.ts'
import { openOpenings, openPostings } from './open.ts'
import { zAsset, zBook, zPlans } from './types.ts'

/** With `preview` nothing is kept; the answer shows the entries that would be made. */
const preview = z.boolean().default(false)
const run = (c: ClientCtx, dry: boolean, fn: () => EventResult): EventResult & { entries: EntryView[] } => {
  const result = withEntries(c.db, c.client, dry, fn)
  if (!dry) c.audit('event', 'asset', result.assetId, { eventId: result.eventId, entries: result.entryIds })
  return result
}
const scope = (c: ClientCtx) => ({ db: c.db, client: c.client, userId: c.user.id })
const note = z.string().trim().max(400).nullable().default(null)
const account = z.string().regex(/^\d{4,9}$/, 'Konto fehlt')
const books = z.array(zBook).min(1).optional()

export interface RunRow {
  id: number
  to: string
  mode: 'month' | 'year' | 'adopted'
  total: Cents
  createdAt: string
  by: string | null
  entries: number
  locked: number
}
const runsOf = (db: Db, clientId: number, fiscalYearId: number) =>
  db.all<RunRow>(
    `SELECT r.id, r."to", r.mode, r.total, r.createdAt, (SELECT name FROM users u WHERE u.id = r.createdBy) AS "by", COUNT(DISTINCT b.entryId) AS entries, COUNT(DISTINCT CASE WHEN e.journalNo IS NOT NULL THEN e.id END) AS locked
     FROM assetRuns r LEFT JOIN assetBookings b ON b.runId = r.id LEFT JOIN entries e ON e.id = b.entryId WHERE r.clientId = ? AND r.fiscalYearId = ? GROUP BY r.id ORDER BY r."to" DESC, r.id DESC`, [clientId, fiscalYearId])

const viewPostings = (db: Db, c: Client, until: string) => {
  const chart = getChart(db, c)
  const own = ownLives(db, c.id)
  return openPostings(db, c, until).map((p) => ({ ...p, proposal: p.kind === 'addition' ? propose(chart, p, own) : null }))
}

export const actionsApi = {
  dispose: client('rewe:write', { id: zId, date: zDate, kind: z.enum(['sale', 'scrap', 'loss', 'withdrawal']), part: zCents.positive().nullable().default(null), partName: z.string().trim().max(120).nullable().default(null), proceeds: zCents.nonnegative().default(0), vat: z.enum(['vat', 'free', 'export', 'eu']).default('vat'), contra: account.nullable().default(null), vatId: z.string().trim().max(15).nullable().default(null), document: z.string().trim().max(36).nullable().default(null), disposalMonth: z.enum(['completed', 'full']).default('completed'), note, preview },
    (c, { preview: dry, id, ...i }) => run(c, dry, () => disposeAsset(scope(c), id, i))),
  transfer: client('rewe:write', { id: zId, date: zDate, account: account.optional(), place: z.object({ cost1: z.string().trim().max(36).nullable(), cost2: z.string().trim().max(36).nullable(), location: z.string().trim().max(80).nullable() }).partial().optional(), note, preview },
    (c, { preview: dry, id, ...i }) => run(c, dry, () => transferAsset(scope(c), id, i))),
  complete: client('rewe:write', { id: zId, date: zDate, account, plans: zPlans, name: z.string().trim().max(120).optional(), afaNo: z.string().max(40).nullable().default(null), preview },
    (c, { preview: dry, id, ...i }) => run(c, dry, () => completeAsset(scope(c), id, i))),
  revalue: client('rewe:write', { id: zId, date: zDate, value: zCents.nonnegative(), books, note: z.string().trim().min(3, 'Bitte den Grund nennen').max(400), preview },
    (c, { preview: dry, id, ...i }) => run(c, dry, () => valueAsset(scope(c), id, i))),
  newLife: client('rewe:write', { id: zId, date: zDate, monthsLeft: z.number().int().min(1).max(1200), books, component: z.string().trim().max(60).optional(), note: z.string().trim().min(3, 'Bitte den Grund nennen').max(400), preview },
    (c, { preview: dry, id, ...i }) => run(c, dry, () => lifeAsset(scope(c), id, i))),
  laterCost: client('rewe:write', { id: zId, date: zDate, amount: zCents, contra: account.nullable().default(null), monthsLeft: z.number().int().min(1).max(1200).nullable().default(null), note, preview },
    (c, { preview: dry, id, ...i }) => {
      if (!i.amount) throw new AppError('Der Betrag fehlt.', 'amount')
      return run(c, dry, () => addCost(scope(c), id, i))
    }),
  undoEvent: client('rewe:write', { eventId: zId }, (c, i) => {
    undoEvent(scope(c), i.eventId)
    c.audit('undo', 'assetEvent', i.eventId)
    return true
  }),

  /** Open amounts, the entries they make, and the runs so far. */
  due: client('rewe:read', { fiscalYearId: zId, to: zDate.optional(), mode: z.enum(['month', 'year']).default('month'), perAsset: z.boolean().default(false), eachMonth: z.boolean().default(false) }, (c, i) => {
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    const to = i.mode === 'year' || !i.to || i.to > fy.end ? fy.end : endOfMonth(i.to)
    const items = depreciationDue(c.db, c.clientId, fy.id, { to })
    const closed = fy.status === 'closed'
    const entries = closed || !items.length ? [] : rehearse(c.db, () => viewEntries(c.db, c.client, bookDepreciation(c.db, c.clientId, fy.id, { to, mode: i.mode, perAsset: i.perAsset, eachMonth: i.eachMonth, userId: c.user.id }).entryIds))
    return { to, items, entries, closed, runs: runsOf(c.db, c.clientId, fy.id), total: sum(items.map((d) => (d.kind === 'up' || d.kind === 'grant' ? -d.amount : d.amount))) }
  }),
  book: client('rewe:write', { fiscalYearId: zId, to: zDate.optional(), mode: z.enum(['month', 'year']), perAsset: z.boolean().default(false), eachMonth: z.boolean().default(false) }, (c, i) => {
    const { runIds, entryIds, total } = bookDepreciation(c.db, c.clientId, i.fiscalYearId, { ...i, userId: c.user.id })
    if (!runIds.length) throw new AppError('Es ist nichts offen. Alles bis zu diesem Tag ist gebucht.')
    return { runs: runIds.length, entries: entryIds.length, total }
  }),
  undoRun: client('rewe:write', { id: zId }, (c, i) => {
    undoRun(c.db, c.clientId, i.id, c.user.id)
    return true
  }),

  /** What the ledger has and the register does not, with a proposal per purchase. */
  open: client('rewe:read', { until: zDate.optional() }, (c, i) => ({ postings: viewPostings(c.db, c.client, i.until ?? today()), openings: openOpenings(c.db, c.client) })),
  capture: client('rewe:write', { entryId: zId, account, assets: z.array(zAsset).min(1).max(100) }, (c, i) => {
    const result = captureEntry(c.db, c.client, i, c.user.id)
    c.audit('capture', 'asset', result.assetIds[0]!, { entryId: i.entryId, assets: result.assetIds })
    return result
  }),
  attach: client('rewe:write', { entryId: zId, account, assetId: zId, amount: zCents.optional(), monthsLeft: z.number().int().min(1).max(1200).nullable().default(null), note }, (c, i) => {
    const result = attachEntry(c.db, c.client, i, c.user.id)
    c.audit('attach', 'asset', i.assetId, i)
    return result
  }),
  adopt: client('rewe:write', { entryId: zId, account }, (c, i) => {
    const result = adoptDepreciation(c.db, c.client, i, c.user.id)
    c.audit('adopt', 'assetRun', result.runId, i)
    return result
  }),
  reconcile: client('rewe:read', { fiscalYearId: zId, to: zDate.optional() }, (c, i) => {
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    return reconcile(c.db, c.client, fy, i.to ? endOfMonth(i.to) : fy.end)
  }),
}
