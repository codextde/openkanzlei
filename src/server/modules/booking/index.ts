import { z } from 'zod'
import { rhythms } from '../../../core/booking/schedule.ts'
import { addMonths, today } from '../../../core/dates.ts'
import { allowed } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, client, type ClientCtx, defineModule, zCents, zDate, zId, zMonth } from '../../module.ts'
import { type FiscalYear, fiscalYear } from '../clients/index.ts'
import { readDoc, sightSql } from '../documents/access.ts'
import { bookingBlock } from '../documents/approvals.ts'
import { newPartner } from '../documents/booking.ts'
import type { Doc } from '../documents/store.ts'
import { forgetChart, getChart } from '../ledger/chart.ts'
import { zEntry } from '../ledger/index.ts'
import type { Partner } from '../ledger/service.ts'
import { bookingDemo } from './demo.ts'
import { journalFile, sheetFile } from './exports.ts'
import { fxRate } from './fx.ts'
import { batchEntries, entryHistory, journal } from './journal.ts'
import { previewLine, suggestLines } from './line.ts'
import { entryMarks, notesApi } from './notes.ts'
import { accrualFromEntry, bookDue, deferredAccount, dueCount, dueItems, getRecurring, recurringList, saveAccrual, saveRecurring } from './recurring.ts'
import { bookingSchema } from './schema.ts'
import { accountLines, accountSheet, sheetFrame } from './sheet.ts'
import { getTemplate, saveTemplate, templates } from './templates.ts'

const account = z.string().regex(/^\d{4,9}$/, 'Kontonummer')
const zTemplate = zEntry.omit({ date: true, documentId: true, reversal: true })
const span = { fiscalYearId: zId, from: zDate, to: zDate }
type Waiting = Pick<Doc, 'id' | 'name' | 'title' | 'number' | 'date' | 'partnerName' | 'amount' | 'kind' | 'status'>
const removed = (changes: number) => {
  if (!changes) throw new AppError('Das gibt es nicht mehr.', undefined, 404)
  return true
}

/** Firm-wide templates belong to the staff. */
const requireFirm = (c: ClientCtx) => {
  if (c.user.kind !== 'staff' || !allowed(c.db, c.user, 'rewe:write')) throw new AppError('Vorlagen für alle Mandanten darf nur die Kanzlei ändern.', undefined, 403)
}

/** Last month up to which every batch with entries is locked. */
function lockedUntil(db: Db, clientId: number, year: FiscalYear): string | null {
  const firstOpen = db.value<string>("SELECT MIN(start) FROM batches b WHERE clientId = ? AND fiscalYearId = ? AND status = 'open' AND EXISTS (SELECT 1 FROM entries WHERE batchId = b.id)", [clientId, year.id])
  const last = db.value<string>("SELECT MAX(start) FROM batches WHERE clientId = $clientId AND fiscalYearId = $fy AND status = 'committed' AND ($open IS NULL OR start < $open)", { clientId, fy: year.id, open: firstOpen })
  return last && last.slice(0, 7)
}

export default defineModule({
  migrations: bookingSchema,
  api: {
    preview: client('rewe:read', { entry: zEntry, id: zId.nullable().optional() }, (c, i) => previewLine(c.db, c.client, i.entry, i.id ?? null)),
    suggest: client('rewe:read', { account, contra: account.optional(), amount: zCents.positive().optional(), side: z.enum(['S', 'H']).optional() }, (c, i) => suggestLines(c.db, c.client, i)),
    fxRate: client('rewe:write', { currency: z.string().regex(/^[A-Z]{3}$/), date: zDate }, (c, i) => fxRate(c.db, c.clientId, i.currency, i.date)),

    batch: client('rewe:read', { id: zId }, (c, i) => batchEntries(c.db, c.clientId, i.id)),
    setControlTotal: client('rewe:write', { batchId: zId, total: zCents.nullable() }, (c, i) => {
      if (!c.db.value('SELECT id FROM batches WHERE id = ? AND clientId = ?', [i.batchId, c.clientId])) throw new AppError('Diesen Stapel gibt es nicht.')
      if (i.total === null) c.db.run('DELETE FROM batchTotals WHERE batchId = ?', [i.batchId])
      else c.db.run('INSERT INTO batchTotals (batchId, total) VALUES (?, ?) ON CONFLICT DO UPDATE SET total = excluded.total', [i.batchId, i.total])
      return true
    }),
    /** Documents that may be booked now, oldest first. */
    waitingDocuments: client('rewe:read', {}, (c) =>
      !c.can('belege:read') ? [] : c.db.all<Waiting>(
        `SELECT id, name, title, number, date, partnerName, amount, kind, status FROM documents d WHERE ${sightSql(c, c.clientId)} AND d.deletedAt IS NULL AND kind IN ('invoice_in','invoice_out','receipt','cash') AND status IN ('new','checked','approved')
           AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.documentId = d.id) ORDER BY COALESCE(date, substr(createdAt, 1, 10)), id LIMIT 500`,
        { clientId: c.clientId },
      ).filter((d) => !bookingBlock(c.client, d as Doc)),
    ),
    /** Personal account for the partner on a document, with the address that was read from it. */
    partnerFromDocument: client('rewe:write', { id: zId }, (c, i) => {
      const doc = readDoc(c, i.id)
      return newPartner(c.db, c.client, doc, doc.kind === 'invoice_out' ? 'customer' : 'supplier')
    }),

    journal: client('rewe:read', { fiscalYearId: zId, from: zDate.optional(), to: zDate.optional(), search: z.string().max(80).optional(), batchId: zId.optional(), account: account.optional(), state: z.enum(['all', 'open', 'locked']).default('all'), limit: z.number().int().min(1).max(5000).default(1000) }, (c, i) => {
      const { rows, ...totals } = journal(c.db, c.client, i, i)
      const marks = c.user.kind === 'staff' ? entryMarks(c.db, c.clientId) : null
      return { rows: rows.map((r) => ({ ...r, marks: marks?.get(r.id) ?? { notes: 0, question: null } })), ...totals }
    }),
    history: client('rewe:read', { id: zId }, (c, i) => entryHistory(c.db, c.clientId, i.id)),

    accounts: client('rewe:read', span, (c, i) => accountLines(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), i.from, i.to)),
    /** Properties an own account may differ in from the one it is based on. */
    ownAccount: client('rewe:read', { nr: account }, (c, i) => {
      const row = c.db.one<{ basedOn: string | null; props: string }>('SELECT basedOn, props FROM accountOverrides WHERE clientId = ? AND nr = ?', [c.clientId, i.nr])
      return row && { basedOn: row.basedOn, props: JSON.parse(row.props) as { auto?: string; bank?: boolean; cash?: boolean } }
    }),
    sheet: client('rewe:read', { ...span, nr: account, months: z.array(zMonth).max(12) }, (c, i) => {
      const year = fiscalYear(c.db, c.clientId, i.fiscalYearId)
      const sheet = accountSheet(c.db, c.client, getChart(c.db, c.client), year, i.nr, i.from, i.to)
      return { ...sheet, ...sheetFrame(c.db, c.client, year, sheet.account.nr, i.months), before: sheet.opening }
    }),
    removePartner: client('rewe:write', { id: zId }, (c, i) => {
      const partner = c.db.one<Partner>('SELECT * FROM partners WHERE id = ? AND clientId = ?', [i.id, c.clientId])
      if (!partner) throw new AppError('Diese Adresse gibt es nicht.', undefined, 404)
      if (c.db.value('SELECT 1 FROM postings WHERE clientId = ? AND account = ? LIMIT 1', [c.clientId, partner.account])) throw new AppError(`Auf ${partner.account} ist gebucht. Die Adresse muss bleiben.`)
      if (c.db.value('SELECT 1 FROM documents WHERE clientId = ? AND partnerId = ? LIMIT 1', [c.clientId, i.id])) throw new AppError('Zu dieser Adresse gibt es Belege. Sie muss bleiben.')
      c.db.run('DELETE FROM partners WHERE id = ? AND clientId = ?', [i.id, c.clientId])
      forgetChart(c.db, c.clientId)
      c.audit('delete', 'partner', i.id, partner)
      return true
    }),

    recurring: client('rewe:read', {}, (c) => recurringList(c.db, c.clientId)),
    saveRecurring: client('rewe:write', { id: zId.optional(), name: z.string().trim().min(1).max(80), every: z.enum(Object.keys(rhythms) as [keyof typeof rhythms]), day: z.number().int().min(1).max(31), start: zMonth, end: zMonth.nullable(), paused: z.boolean().default(false), entry: zTemplate }, (c, { id, ...input }) => {
      const saved = saveRecurring(c.db, c.clientId, input, id, c.user.id)
      c.audit(id ? 'update' : 'create', 'recurring', saved, input)
      return { id: saved }
    }),
    removeRecurring: client('rewe:write', { id: zId }, (c, i) => {
      c.audit('delete', 'recurring', i.id, getRecurring(c.db, c.clientId, i.id))
      return removed(c.db.run('DELETE FROM recurring WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes)
    }),
    skipRecurring: client('rewe:write', { id: zId, month: zMonth, skip: z.boolean().default(true) }, (c, i) => {
      const { skipped } = getRecurring(c.db, c.clientId, i.id)
      c.db.update('recurring', i.id, { skipped: JSON.stringify(i.skip ? [...new Set([...skipped, i.month])] : skipped.filter((m) => m !== i.month)) })
      c.audit(i.skip ? 'skip' : 'unskip', 'recurring', i.id, { month: i.month })
      return true
    }),
    due: client('rewe:read', { until: zDate }, (c, i) => dueItems(c.db, c.clientId, i.until)),
    bookDue: client('rewe:write', { until: zDate, items: z.array(z.object({ id: zId, month: zMonth })).max(2000).nullable().default(null) }, (c, i) => ({ booked: bookDue(c.db, c.clientId, i.until, i.items, c.user.id).length })),
    accrualDraft: client('rewe:read', { entryId: zId }, (c, i) => accrualFromEntry(c.db, c.client, i.entryId)),
    accrualAccounts: client('rewe:read', {}, (c) => ({ expense: deferredAccount(c.client, true, getChart(c.db, c.client).std), revenue: deferredAccount(c.client, false, getChart(c.db, c.client).std) })),
    saveAccrual: client('rewe:write', { name: z.string().trim().min(1).max(50), amount: zCents.positive(), account, accrualAccount: account, from: zDate, to: zDate, by: z.enum(['months', 'days']), cost1: z.string().max(36).nullable().optional(), doc1: z.string().max(36).nullable().optional(), transferOn: zDate.nullable() }, (c, i) => {
      const id = saveAccrual(c.db, c.client, i, c.user.id)
      c.audit('create', 'recurring', id, i)
      return { id }
    }),

    templates: client('rewe:read', {}, (c) => templates(c.db, c.client)),
    saveTemplate: client('rewe:write', { id: zId.optional(), name: z.string().trim().min(1).max(60), code: z.string().trim().max(12).nullable().optional(), firmWide: z.boolean(), entry: zTemplate.partial() }, (c, i) => {
      const known = i.id ? getTemplate(c.db, c.client, i.id) : null
      if (i.firmWide || known?.clientId === null) requireFirm(c)
      const id = saveTemplate(c.db, c.client, i, c.user.id)
      c.audit(i.id ? 'update' : 'create', 'template', id, i)
      return { id }
    }),
    removeTemplate: client('rewe:write', { id: zId }, (c, i) => {
      const template = getTemplate(c.db, c.client, i.id)
      if (template.clientId === null) requireFirm(c)
      c.audit('delete', 'template', i.id, template)
      return removed(c.db.remove('bookingTemplates', i.id))
    }),

    ...notesApi,

    overview: client('rewe:read', { fiscalYearId: zId, month: zMonth.nullable() }, (c, i) => {
      const year = fiscalYear(c.db, c.clientId, i.fiscalYearId)
      const month = i.month ?? (today() > year.end ? year.end : today() < year.start ? year.start : today()).slice(0, 7)
      const open = c.db.one<{ batches: number; entries: number }>("SELECT COUNT(DISTINCT b.id) AS batches, COUNT(e.id) AS entries FROM batches b JOIN entries e ON e.batchId = b.id WHERE b.clientId = ? AND b.fiscalYearId = ? AND b.status = 'open'", [c.clientId, year.id])!
      const entries = c.db.value<number>('SELECT COUNT(*) FROM entries WHERE clientId = ? AND date >= ? AND date < ?', [c.clientId, `${month}-01`, addMonths(`${month}-01`, 1)])!
      return { month, entries, openBatches: open.batches, openEntries: open.entries, lockedUntil: lockedUntil(c.db, c.clientId, year), due: dueCount(c.db, c.clientId) }
    }),
  },
  routes: {
    /** journal.pdf or journal.xlsx with ?year=&from=&to= and the filters of the page. */
    'GET /booking/:clientId/journal.:format': journalFile,
    /** ?nr= for one account; without it every account that moved. */
    'GET /booking/:clientId/accounts.:format': sheetFile,
  },
  demo: bookingDemo,
})
