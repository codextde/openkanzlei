import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import { orderRate } from '../../../core/tax/deductions/foreign.ts'
import { AppError, client, type ClientCtx, zDate, zId } from '../../module.ts'
import { change } from './parties.ts'
import { getOrder, getParty, getPayment, linesOf } from './store.ts'

const text = (max: number) => z.string().trim().max(max)
const shape = {
  id: zId.optional(), partyId: zId, number: text(60), orderedOn: zDate, validTo: zDate.nullable(), income: text(200),
  /** null: rate of the law. */
  rate: z.number().int().min(1).max(4_500).nullable(), rhythm: z.enum(['quarter', 'month']), state: text(2), taxNumber: text(30).nullable(), taxOffice: text(4).nullable(),
}
function saveOrder(c: ClientCtx, { id, ...i }: z.output<z.ZodObject<typeof shape>>): number {
  const party = getParty(c.db, c.clientId, i.partyId)
  if (party.kind !== 'foreign') throw new AppError('Eine Anordnung trifft nur Empfänger, die im Ausland wohnen oder sitzen.', 'partyId')
  if (i.orderedOn > today()) throw new AppError('Die Anordnung liegt in der Zukunft.', 'orderedOn')
  if (i.validTo && i.validTo < i.orderedOn) throw new AppError('Das Ende liegt vor der Anordnung.', 'validTo')
  const row = { ...i, rate: i.rate ?? orderRate(party.form) }
  if (!id) return c.db.insert('withholdingOrders', { ...row, clientId: c.clientId, createdAt: new Date().toISOString(), createdBy: c.user.id })
  if (getOrder(c.db, c.clientId, id).partyId !== i.partyId) throw new AppError('Diese Anordnung gehört zu einem anderen Empfänger.')
  c.db.update('withholdingOrders', id, row)
  return id
}

export const orderApi = {
  saveOrder: client('steuern:write', shape, (c, i) => change(c, i.id ? 'update' : 'create', 'withholdingOrder', () => ({ id: saveOrder(c, i), data: i }))),
  removeOrder: client('steuern:write', { id: zId }, (c, i) => change(c, 'delete', 'withholdingOrder', () => {
    const row = getOrder(c.db, c.clientId, i.id)
    if (c.db.value('SELECT 1 FROM withholdingPayments WHERE orderId = ?', [row.id])) throw new AppError('Zu dieser Anordnung gibt es Zahlungen.')
    c.db.remove('withholdingOrders', row.id)
    return { id: row.id, data: row }
  })),
  /** Second stage: from this day on the tax that was left out is due (§ 50a Abs. 4 Satz 2 EStG). */
  claimStage: client('steuern:write', { id: zId, date: zDate.nullable() }, (c, i) => change(c, 'update', 'withholdingPayment', () => {
    const row = getPayment(c.db, c.clientId, i.id)
    if (!linesOf(c.db, c.clientId).some((l) => l.id === row.id && l.free === 'stage')) throw new AppError('Bei dieser Zahlung ist nichts nachzuholen.')
    if (i.date && (i.date < row.paidOn || i.date > today())) throw new AppError('Der Tag liegt vor der Zahlung oder in der Zukunft.', 'date')
    c.db.update('withholdingPayments', row.id, { claimedOn: i.date })
    return { id: row.id, data: i }
  })),
}
