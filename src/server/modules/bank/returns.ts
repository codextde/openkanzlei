import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import { formatCents } from '../../../core/money.ts'
import { nextStep, reasonCode, reasonText } from '../../../core/bank/returns.ts'
import type { Db } from '../../db.ts'
import { AppError, client, zId } from '../../module.ts'
import { openItems } from '../opos/service.ts'
import { euroOf, getPayments, isWage, mandateProblem, mandates, type PaymentRow } from './payments.ts'
import { earliest } from './runs.ts'
import { insertPayment } from './service.ts'

interface ReturnRow {
  id: number
  clientId: number
  date: string
  /** reject: the bank did not carry it out. return: it came back after it was booked. */
  kind: 'reject' | 'return'
  reason: string | null
  name: string | null
  iban: string | null
  /** Sign of the bank account, charge included. */
  amount: number
  fee: number
  text: string
  paymentId: number | null
  transactionId: number | null
  /** The new collection. */
  againId: number | null
  doneAt: string | null
  note: string | null
}

/** Keeps a returned statement line, with the payment of ours it belongs to. */
export function noteReturn(db: Db, transactionId: number): void {
  db.run(
    `INSERT INTO bankReturns (clientId, date, kind, reason, name, iban, amount, fee, text, paymentId, transactionId, createdAt)
     SELECT t.clientId, t.date, 'return', ?, t.name, t.iban, t.amount, t.fee, t.text, (SELECT p.id FROM bankPayments p WHERE p.clientId = t.clientId AND p.endToEndId = t.endToEndId AND p.status = 'exported' LIMIT 1), t.id, ? FROM bankTransactions t WHERE t.id = ?`,
    [reasonCode(db.value<string>('SELECT reason FROM bankTransactions WHERE id = ?', [transactionId])), new Date().toISOString(), transactionId],
  )
}
/** Keeps a payment the bank refused before it was booked. */
export function noteReject(db: Db, p: PaymentRow, reason: string | null): void {
  db.insert('bankReturns', { clientId: p.clientId, date: today(), kind: 'reject', reason, name: p.name, iban: p.iban, amount: (p.kind === 'transfer' ? -1 : 1) * (euroOf(db, p) ?? 0), text: p.currency === 'EUR' ? p.text : `${formatCents(p.amount)} ${p.currency}, ${p.text}`, paymentId: p.id, createdAt: new Date().toISOString() })
}

const load = (db: Db, clientId: number, id: number): ReturnRow => {
  const row = db.one<ReturnRow>('SELECT * FROM bankReturns WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Rückgabe gibt es nicht.')
  return row
}
/** The customer whose debit came back: known from our payment, otherwise by the IBAN. */
const debtor = (db: Db, row: ReturnRow, payment: PaymentRow | undefined) =>
  payment ? (payment.kind === 'debit' ? payment.partnerId : null) : row.kind === 'return' && row.amount < 0 && row.iban ? db.value<number>("SELECT id FROM partners WHERE clientId = ? AND kind = 'customer' AND REPLACE(iban, ' ', '') = ?", [row.clientId, row.iban]) : null

export const returnsApi = {
  returns: client('bank:read', {}, (c) => {
    const rows = c.db.all<ReturnRow & { booked: number }>('SELECT r.*, (r.transactionId IS NULL OR EXISTS (SELECT 1 FROM bankLinks l WHERE l.transactionId = r.transactionId)) AS booked FROM bankReturns r WHERE r.clientId = ? ORDER BY r.doneAt IS NOT NULL, r.date DESC, r.id DESC LIMIT 1000', [c.clientId])
    const payments = new Map(getPayments(c.db, c.clientId, [...new Set(rows.flatMap((r) => r.paymentId ?? []))]).map((p) => [p.id, p]))
    const signed = new Map(mandates(c.db, c.clientId).map((m) => [m.partnerId, m]))
    const secret = (r: ReturnRow) => !c.can('lohn:read') && r.kind === 'reject' && r.paymentId !== null && isWage(payments.get(r.paymentId)!)
    const seen = rows.filter((r) => !secret(r))
    return {
      hidden: rows.length - seen.length,
      rows: seen.map((r) => {
        const payment = r.paymentId ? payments.get(r.paymentId) : undefined
        const partnerId = debtor(c.db, r, payment)
        return {
          ...r, booked: Boolean(r.booked), open: r.doneAt === null, reasonText: reasonText(r.reason), step: nextStep(r.reason), partnerId, debit: partnerId !== null || payment?.kind === 'debit',
          invoices: payment?.items.flatMap((i) => i.doc1 ?? []) ?? [], mandateProblem: partnerId ? mandateProblem(signed.get(partnerId), earliest('debit')) : null,
        }
      }),
    }
  }),
  /** Collects the same amount once more; the booking of the return has opened the invoice again. */
  returnAgain: client('bank:write', { id: zId }, (c, i) =>
    c.db.tx(() => {
      const row = load(c.db, c.clientId, i.id)
      const [payment] = row.paymentId ? getPayments(c.db, c.clientId, [row.paymentId]) : []
      const partnerId = debtor(c.db, row, payment)
      if (row.kind !== 'return' || !partnerId) throw new AppError('Noch einmal einziehen lässt sich nur eine zurückgegebene Lastschrift.')
      if (row.againId) throw new AppError('Dafür gibt es schon einen neuen Einzug.')
      if (!c.db.value('SELECT 1 FROM bankLinks WHERE transactionId = ?', [row.transactionId])) throw new AppError('Bitte die Rückgabe zuerst buchen, dann ist die Rechnung wieder offen.')
      const mandate = mandates(c.db, c.clientId).find((m) => m.partnerId === partnerId)
      const date = earliest('debit')
      const problem = mandateProblem(mandate, date)
      if (problem || !mandate?.iban) throw new AppError(problem ?? 'Beim Mandat fehlt die IBAN.')
      const open = new Map(openItems(c.db, c.clientId, { kind: 'customer' }).map((item) => [item.entryId, item.open]))
      const items = payment?.items ?? []
      if (items.some((item) => (open.get(item.entryId) ?? 0) < item.amount)) throw new AppError('Die Rechnung ist inzwischen ganz oder teilweise bezahlt. Bitte unter „Fällige Rechnungen“ neu einziehen.')
      const paymentId = insertPayment(c.db, c.clientId, { kind: 'debit', purpose: 'customer', name: mandate.name, iban: mandate.iban, amount: Math.abs(row.amount) - row.fee, text: payment?.text ?? row.text, date, partnerId, items }, c.user.id)
      c.db.update('bankReturns', row.id, { againId: paymentId, doneAt: new Date().toISOString() })
      c.audit('collectAgain', 'bankReturn', row.id, { paymentId })
      return { paymentId }
    }),
  ),
  returnDone: client('bank:write', { id: zId, done: z.boolean(), note: z.string().trim().max(200).optional() }, (c, i) => {
    const row = load(c.db, c.clientId, i.id)
    c.db.update('bankReturns', row.id, { doneAt: i.done ? new Date().toISOString() : null, ...(i.note !== undefined && { note: i.note || null }) })
    c.audit(i.done ? 'done' : 'reopen', 'bankReturn', row.id, { note: i.note })
    return true
  }),
}
