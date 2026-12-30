import { isIban } from '../../../core/checks.ts'
import { addDays, formatDate, today } from '../../../core/dates.ts'
import { type Cents, percentOf } from '../../../core/money.ts'
import { writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { addPayments } from '../bank/service.ts'
import type { Partner } from '../ledger/service.ts'
import { items } from '../opos/service.ts'
import { bookingBlock } from './approvals.ts'
import { liveEntries } from './booking.ts'
import { foreign } from './currency.ts'
import { dataOf, type Doc, paidBy, paymentStates } from './store.ts'

const refOf = (id: number) => `document:${id}`

export interface PaymentOffer {
  /** Payment already in the client's list. */
  paymentId: number | null
  status: string | null
  possible: boolean
  why: string | null
  name: string
  iban: string
  /** Account in the master data when the invoice names another one. */
  otherIban: string | null
  amount: Cents
  date: string
  discount: { amount: Cents; until: string; percent: number } | null
}

/** What is still owed for a booked invoice; null while it is not booked. */
function stillOpen(db: Db, clientId: number, doc: Doc, account: string | undefined): Cents | null {
  if (doc.status !== 'booked' || !account) return null
  const own = new Set(liveEntries(db, doc.id).map((e) => e.id))
  const list = items(db, clientId, { account, asOf: '9999-12-31', settled: true }).filter((i) => own.has(i.entryId))
  return list.length ? list.reduce((n, i) => n + i.open, 0) : null
}

export function paymentOffer(db: Db, client: Client, doc: Doc): PaymentOffer | null {
  if (doc.kind !== 'invoice_in' || (doc.amount ?? 0) <= 0) return null
  const data = dataOf(doc)
  const { reading, payment } = data
  const partner = doc.partnerId ? db.one<Partner>('SELECT * FROM partners WHERE id = ?', [doc.partnerId]) : null
  const printed = reading?.fields.iban?.value.replace(/\s/g, '') ?? ''
  const stored = partner?.iban?.replace(/\s/g, '') ?? ''
  const existing = db.one<{ id: number; status: string }>('SELECT id, status FROM bankPayments WHERE clientId = ? AND ref = ?', [client.id, refOf(doc.id)])
  const open = stillOpen(db, client.id, doc, partner?.account)
  const settled = open !== null && open <= 0
  const amount = open !== null && !settled ? Math.min(doc.amount!, open) : doc.amount!
  const until = reading?.skonto && doc.date ? addDays(doc.date, reading.skonto.days) : null
  const block = bookingBlock(client, doc)
  const said = payment && payment.state !== 'open' ? `Laut ${payment.by === 'client' ? 'Mandant' : 'Kanzlei'} ${payment.date ? `am ${formatDate(payment.date)} ` : ''}${paymentStates[payment.state]}.` : null
  const abroad = foreign(doc.currency) ? `Die Rechnung lautet auf ${doc.currency}. SEPA-Zahlungen gehen nur in Euro; bitte als Auslandszahlung im Onlinebanking aufgeben.` : null
  const why = block ?? (settled ? 'Die Rechnung ist bezahlt.' : (abroad ?? said ?? (paidBy(data) ? 'Laut Beleg ist die Rechnung schon bezahlt oder wird abgebucht.' : !printed && !stored ? 'Auf dem Beleg und beim Kreditor steht keine IBAN.' : null)))
  return {
    paymentId: existing?.id ?? null, status: existing?.status ?? null, possible: !block && !settled && !abroad && Boolean(printed || stored), why, name: partner?.name ?? doc.partnerName ?? '', iban: stored || printed, otherIban: stored && printed && stored !== printed ? printed : null,
    amount, date: doc.dueDate && doc.dueDate > today() ? doc.dueDate : today(),
    discount: reading?.skonto && until && until >= today() ? { amount: amount - percentOf(amount, reading.skonto.percent), until, percent: reading.skonto.percent } : null,
  }
}

/** Puts the invoice into the client's payment list, where it is released and sent. */
export function payDocument(db: Db, client: Client, doc: Doc, input: { iban: string; amount: Cents; date: string }, userId: number | null): number {
  const offer = paymentOffer(db, client, doc)
  if (!offer) throw new AppError('Bezahlen lassen sich nur Eingangsrechnungen.')
  if (offer.paymentId) throw new AppError('Diese Rechnung steht schon in der Zahlungsliste.')
  const block = bookingBlock(client, doc)
  if (block) throw new AppError(block)
  if (foreign(doc.currency)) throw new AppError(offer.why!)
  if (doc.status === 'booked' && !offer.possible && offer.iban) throw new AppError(offer.why!)
  if (!isIban(input.iban)) throw new AppError('Die IBAN stimmt nicht.', 'iban')
  if (input.amount > offer.amount) throw new AppError('Das ist mehr, als noch offen ist.', 'amount')
  const account = doc.partnerId ? db.value<string>('SELECT account FROM partners WHERE id = ?', [doc.partnerId]) : null
  const entryId = liveEntries(db, doc.id).map((e) => e.id).find((id) => db.value('SELECT 1 FROM entries WHERE id = ? AND account = ?', [id, account]))
  const [id] = addPayments(db, client.id, [{
    kind: 'transfer', purpose: 'supplier', name: offer.name, iban: input.iban.replace(/\s/g, ''), amount: input.amount, date: input.date, partnerId: doc.partnerId, entryId: entryId ?? null, ref: refOf(doc.id),
    text: [doc.number, doc.date && `vom ${formatDate(doc.date)}`].filter(Boolean).join(' ').slice(0, 140) || doc.name.slice(0, 140),
  }], userId)
  writeAudit(db, userId, client.id, 'pay', 'document', doc.id, { payment: id, ...input })
  return id!
}
