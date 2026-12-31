import { z } from 'zod'
import { sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, client, type Client, zDate, zId } from '../../module.ts'
import { fiscalYearAt } from '../clients/index.ts'
import type { CashLimitInput } from '../closing/helpers/cashLimit.ts'
import { helperView } from '../closing/helpers/index.ts'
import { requireLink } from '../documents/access.ts'
import { getBook } from './books.ts'
import { getEntry, zSplit } from './entries.ts'
import { isOpen, limitNote, type Over, overCashLimit } from './limit.ts'
import { refusedCosts } from './limitCosts.ts'

/** What is left to do for each payment above the limit: costs that still count as deductible, or money taken that nobody has looked at. */
function openCases(db: Db, owner: Client): (Over & { refused: number; year: { id: number; name: string } | null; closed: boolean })[] {
  const views = new Map<number, ReturnType<typeof helperView>>()
  const view = (fy: { id: number }) => {
    const known = views.get(fy.id) ?? helperView(db, owner, db.one('SELECT * FROM fiscalYears WHERE id = ? AND clientId = ?', [fy.id, owner.id])!, 'cashLimit')
    views.set(fy.id, known)
    return known
  }
  return overCashLimit(db, owner).filter(isOpen).flatMap((over) => {
    if (over.way === 'in') return [{ ...over, refused: 0, year: null, closed: false }]
    const paidIn = fiscalYearAt(db, owner.id, over.payments.at(-1)!.date)
    const { parts, assets, open, waiting } = refusedCosts(db, owner, over, paidIn ? (view(paidIn).input as CashLimitInput).share : 'whole')
    const left = parts.filter((p) => view({ id: p.fiscalYearId }).state !== 'booked')
    if (!left.length && !assets.length && !open && !waiting) return []
    const years = db.all<{ id: number; name: string; status: string }>('SELECT id, name, status FROM fiscalYears WHERE id IN (SELECT value FROM json_each(?)) ORDER BY status DESC, start', [JSON.stringify(left.length ? left.map((p) => p.fiscalYearId) : [paidIn?.id ?? 0])])
    const [year] = years
    return [{ ...over, refused: sum(parts.map((p) => p.amount)), year: year ? { id: year.id, name: year.name } : null, closed: left.length > 0 && years.every((y) => y.status === 'closed') }]
  })
}

const zPayment = z.object({ cashEntryId: zId.nullable(), entryId: zId.nullable() })

/** Payments in cash above 10,000 euros (Art. 80 of Regulation (EU) 2024/1624). */
export const limitApi = {
  limitCheck: client('bank:read', { bookId: zId, id: zId.optional(), entry: z.object({ date: zDate, text: z.string().max(120), receipt: z.string().max(36).nullable(), documentId: zId.nullable(), splits: z.array(zSplit).max(20) }) }, (c, i) => {
    getBook(c.db, c.clientId, i.bookId)
    requireLink(c, c.clientId, i.entry.documentId, i.id ? getEntry(c.db, c.clientId, i.id).documentId : null)
    return limitNote(c.db, c.client, { ...i.entry, doc: i.entry.receipt, parts: i.entry.splits }, { cashEntryId: i.id })
  }),
  limitFindings: client('bank:read', {}, (c) => {
    const books = c.can('rewe:read', c.clientId)
    // Without the right to the books only lines of the cash book show, and what else belongs to them as a bare sum.
    return openCases(c.db, c.client).filter((o) => books || o.payments.some((p) => p.cashEntryId)).map((o) => ({
      way: o.way, total: o.total, returned: o.returned, refused: books ? o.refused : null, year: o.year, closed: o.closed,
      payments: o.payments.map(({ cashEntryId, entryId, bookId, date, amount, back, cleared, name, doc, text }) => ({ cashEntryId, entryId, bookId, date, amount, back: Boolean(back), cleared: Boolean(cleared), ...(books || cashEntryId ? { name, doc, text } : { name: 'Buchung ohne Einsicht', doc: null, text: '' }) })),
    }))
  }),
  limitCleared: client('bank:read', {}, (c) =>
    c.db.all<{ id: number; reason: string; date: string; amount: number; text: string | null }>(
      'SELECT x.id, x.reason, COALESCE(k.date, e.date) AS date, ABS(COALESCE(k.amount, e.amount)) AS amount, COALESCE(k.text, e.text) AS text FROM cashCleared x LEFT JOIN cashEntries k ON k.id = x.cashEntryId LEFT JOIN entries e ON e.id = x.entryId WHERE x.clientId = ? AND (? OR x.cashEntryId IS NOT NULL) ORDER BY 3 DESC, x.id DESC', [c.clientId, c.can('rewe:read', c.clientId)])),
  clearLimit: client('rewe:write', { payments: z.array(zPayment).min(1).max(200), kind: z.enum(['apart', 'exempt', 'done']), reason: z.string().trim().min(3, 'Bitte den Grund nennen.').max(200) }, (c, i) => {
    c.db.tx(() => {
      for (const { cashEntryId, entryId } of i.payments) {
        const found = cashEntryId ? !entryId && c.db.value('SELECT id FROM cashEntries WHERE id = ? AND clientId = ?', [cashEntryId, c.clientId]) : entryId && c.db.value('SELECT id FROM entries WHERE id = ? AND clientId = ?', [entryId, c.clientId])
        if (!found) throw new AppError('Diese Zahlung gibt es nicht.', undefined, 404)
        c.db.run('INSERT INTO cashCleared (clientId, cashEntryId, entryId, kind, reason, createdAt, createdBy) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', [c.clientId, cashEntryId, entryId, i.kind, i.reason, new Date().toISOString(), c.user.id])
      }
    })
    c.audit('clear', 'cashLimit', null, i)
    return true
  }),
  restoreLimit: client('rewe:write', { id: zId }, (c, i) => {
    if (!c.db.run('DELETE FROM cashCleared WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes) throw new AppError('Diese Zahlung gibt es nicht.', undefined, 404)
    c.audit('restore', 'cashLimit', i.id)
    return true
  }),
}
