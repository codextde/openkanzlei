import { z } from 'zod'
import { AppError, type Ctx, firm, zCents, zDate, zId } from '../../module.ts'
import type { ExpenseRow } from './fees.ts'
import { inSight, mustSee, rowOf, seen } from './rights.ts'

/** Costs laid out for a client, noted when they arise and billed with the next invoice. */
function changeable(c: Ctx, id: number): ExpenseRow {
  const row = rowOf<ExpenseRow>(c, 'feeExpenses', id, 'Diese Auslage')
  if (!row.invoiceId) return row
  const draft = c.db.value<string>('SELECT status FROM feeInvoices WHERE id = ?', [row.invoiceId]) === 'draft'
  throw new AppError(draft ? 'Diese Auslage steht schon auf einem Rechnungsentwurf. Bitte dort ändern oder den Entwurf löschen.' : 'Diese Auslage ist abgerechnet.')
}

export const expenseApi = {
  expenses: firm('kanzlei:read', { clientId: zId.optional(), state: z.enum(['open', 'all']).default('open') }, (c, i) =>
    c.db.all<ExpenseRow & { clientName: string; clientNumber: number; engagement: string | null; invoiceNumber: string | null; invoiceStatus: 'draft' | 'issued' | null; by: string | null }>(
      `SELECT x.*, c.name AS clientName, c.number AS clientNumber, e.title AS engagement, i.number AS invoiceNumber, i.status AS invoiceStatus, u.name AS by FROM feeExpenses x JOIN clients c ON c.id = x.clientId
       LEFT JOIN engagements e ON e.id = x.engagementId LEFT JOIN feeInvoices i ON i.id = x.invoiceId LEFT JOIN users u ON u.id = x.createdBy
       WHERE ${inSight('x.clientId')} AND ($clientId IS NULL OR x.clientId = $clientId) AND ($state = 'all' OR x.invoiceId IS NULL) ORDER BY x.invoiceId IS NOT NULL, x.date DESC, x.id DESC LIMIT 2000`,
      { seen: seen(c), clientId: i.clientId, state: i.state },
    ),
  ),
  saveExpense: firm('kanzlei:write', { id: zId.optional(), clientId: zId, engagementId: zId.nullable().optional(), date: zDate, text: z.string().trim().min(3, 'Wofür war die Auslage?').max(200), amount: zCents.positive('Betrag fehlt') }, (c, { id, ...i }) => {
    mustSee(c, i.clientId)
    if (i.engagementId && c.db.value('SELECT clientId FROM engagements WHERE id = ?', [i.engagementId]) !== i.clientId) throw new AppError('Der Auftrag gehört zu einem anderen Mandanten.', 'engagementId')
    if (!id) return { id: c.db.insert('feeExpenses', { ...i, createdAt: new Date().toISOString(), createdBy: c.user.id }) }
    const before = changeable(c, id)
    c.db.update('feeExpenses', id, { ...i, engagementId: i.engagementId ?? null })
    c.audit('update', 'feeExpense', id, { before, after: i })
    return { id }
  }),
  removeExpense: firm('kanzlei:write', { id: zId }, (c, i) => {
    c.audit('delete', 'feeExpense', i.id, changeable(c, i.id))
    return c.db.remove('feeExpenses', i.id) > 0
  }),
}
