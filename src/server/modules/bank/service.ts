import { today } from '../../../core/dates.ts'
import { bankOf } from '../../../core/bank/iban.ts'
import { cleanIban } from '../../../core/einvoice/ids.ts'
import type { Db } from '../../db.ts'
import { getClient } from '../../access.ts'
import { AppError } from '../../module.ts'
import { bankSettings } from './settings.ts'

export { bankBalance } from './balance.ts'
export { type ForeignPosition, foreignPositions, type Rate, rateOn, refreshRates, toEuro } from './rates.ts'

export interface PaymentInput {
  /** transfer: we pay. debit: we collect with a mandate. */
  kind: 'transfer' | 'debit'
  /** What it is for; decides category purpose and grouping. */
  purpose: 'supplier' | 'salary' | 'tax' | 'social' | 'customer' | 'other'
  name: string
  iban: string
  bic?: string | null
  amount: number
  text: string
  /** Execution day. */
  date: string
  partnerId?: number | null
  /** Open item this settles. */
  entryId?: number | null
  /** Contra account when neither the partner nor the purpose says it. */
  account?: string | null
  /** Free reference of the calling module, unique per client: "payroll:12:net:34". A second call with it changes nothing. */
  ref?: string | null
}

/** Open item a payment settles, with the cash discount taken. */
export interface PaymentItem {
  entryId: number
  amount: number
  discount: number
  doc1: string | null
}
export interface NewPayment extends Omit<PaymentInput, 'entryId'> {
  items?: PaymentItem[]
}

export function insertPayment(db: Db, clientId: number, p: NewPayment, userId: number | null): number {
  if (!Number.isInteger(p.amount) || p.amount <= 0) throw new AppError('Eine Zahlung braucht einen Betrag über null.', 'amount')
  if (p.partnerId && !db.value('SELECT id FROM partners WHERE id = ? AND clientId = ?', [p.partnerId, clientId])) throw new AppError('Diese Adresse gibt es nicht.')
  const iban = cleanIban(p.iban)
  return db.insert('bankPayments', {
    clientId, kind: p.kind, purpose: p.purpose, name: p.name.trim(), iban, bic: p.bic?.trim() || bankOf(iban)?.bic || null, amount: p.amount, text: p.text.trim(), date: p.date || today(),
    partnerId: p.partnerId, ref: p.ref, account: p.account, items: JSON.stringify(p.items ?? []), createdAt: new Date().toISOString(), createdBy: userId, fourEyes: bankSettings(getClient(db, clientId)).fourEyes,
  })
}

/** Puts payments into the client's payment list, where they are approved and exported. Returns the ids. */
export function addPayments(db: Db, clientId: number, payments: PaymentInput[], userId: number | null = null): number[] {
  return db.tx(() =>
    payments.map(({ entryId, ...p }) => {
      const known = p.ref ? db.value<number>('SELECT id FROM bankPayments WHERE clientId = ? AND ref = ?', [clientId, p.ref]) : null
      if (known) return known
      const entry = entryId ? db.one<{ doc1: string | null }>('SELECT doc1 FROM entries WHERE id = ? AND clientId = ?', [entryId, clientId]) : null
      if (entryId && !entry) throw new AppError('Diese Buchung gibt es nicht.')
      return insertPayment(db, clientId, { ...p, items: entry ? [{ entryId: entryId!, amount: p.amount, discount: 0, doc1: entry.doc1 }] : [] }, userId)
    }),
  )
}
