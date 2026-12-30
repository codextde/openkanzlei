import { z } from 'zod'
import { isIban, isVatId } from '../../../core/checks.ts'
import { splitGross } from '../../../core/money.ts'
import { AppError, type ClientCtx, zCents, zDate, zId } from '../../module.ts'
import type { DocumentKind } from '../files/service.ts'
import type { Partner } from '../ledger/service.ts'
import { foreign, loadRate, printedOf, valued } from './currency.ts'
import { partnerOf } from './read/heuristics.ts'
import type { Field, Reading, TaxLine } from './read/types.ts'
import { contextFor, duplicateOf } from './reader.ts'
import { short, zKind } from './shapes.ts'
import { dataOf, type Doc, isVoucher, paymentStates, type PaymentState, setTags } from './store.ts'
import { retentionFor } from './types.ts'

export const zFields = {
  kind: zKind, title: short(200).nullable(), folder: short(80).nullable(), internal: z.boolean(), tags: z.array(short(40)).max(20),
  number: short(60).nullable(), date: zDate.nullable(), dueDate: zDate.nullable(), serviceDate: zDate.nullable(), partnerId: zId.nullable(), partnerName: short(120).nullable(), iban: short(42).nullable(), vatId: short(20).nullable(), currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
  /** Gross as printed, with sign: a credit note is negative. */
  amount: zCents.nullable(),
  /** Units of the currency for one euro; null takes the rate of the ECB again. */
  fxRate: z.number().positive().max(1_000_000).nullable(),
  taxes: z.array(z.object({ category: z.enum(['S', 'Z', 'E', 'AE', 'K', 'G', 'O']), rate: z.number().min(0).max(100), net: zCents.nonnegative(), tax: zCents.nonnegative() })).max(10),
  payment: z.object({ state: z.enum(Object.keys(paymentStates) as [PaymentState, ...PaymentState[]]), date: zDate.nullable().default(null) }).nullable(),
}
export type Changes = Partial<z.output<z.ZodObject<typeof zFields>>>
export const emptyReading = (kind: DocumentKind): Reading => ({ source: 'none', kind, credit: false, partnerId: null, fields: {}, taxes: [], lines: [], skonto: null, paid: null, messages: [], pages: 1 })

type Typed = <T extends string | number>(old: Field<T> | undefined, value: T | null | undefined) => Field<T> | undefined
/** What the firm typed counts more than anything read. */
const byFirm: Typed = (old, value) => (value === undefined ? old : value === null || value === '' ? undefined : old?.value === value ? { ...old, sure: 1, before: undefined } : { value, sure: 1, from: 'person' })
/** What the client typed counts too, but what was read before stays beside it, so that the firm sees the difference. */
const byClient: Typed = (old, value) => {
  if (value === undefined) return old
  if (value === null || value === '') return undefined
  const read = old?.from === 'client' ? old.before : (old?.value ?? null)
  if (old && old.from !== 'client' && old.value === value) return { ...old, sure: 1 }
  return { value, sure: 1, from: 'client', before: read === value ? undefined : read }
}

/** Writes what a person says about a document. */
export function correct(c: ClientCtx, doc: Doc, i: Changes): void {
  const outside = c.user.kind !== 'staff'
  const typed = outside ? byClient : byFirm
  const data = dataOf(doc)
  const reading: Reading = data.reading ?? emptyReading(doc.kind)
  const f = reading.fields
  const kind = i.kind ?? doc.kind
  const turned = isVoucher(kind) && (kind === 'invoice_out') !== (doc.kind === 'invoice_out')
  // The other meaning of "Gutschrift": the money goes the other way.
  const sign = turned && reading.unclear === 'credit' ? -1 : 1
  if (sign < 0) reading.credit = !reading.credit
  if (i.kind) delete reading.unclear
  const lookUp = (name: string | null) => (name ? (partnerOf(contextFor(c.db, c.client).partners, kind === 'invoice_out' ? 'customer' : 'supplier', { name, vatId: '', iban: '', taxNumber: '', email: '' })?.id ?? null) : null)
  if (outside && i.partnerName !== undefined) i = { ...i, partnerId: i.partnerName === doc.partnerName ? doc.partnerId : lookUp(i.partnerName) }
  const partner = i.partnerId ? c.db.one<Partner>('SELECT * FROM partners WHERE id = ? AND clientId = ?', [i.partnerId, c.clientId]) : null
  if (i.partnerId && !partner) throw new AppError('Diese Adresse gibt es nicht.', 'partner')
  if (i.iban && !isIban(i.iban)) throw new AppError('Die IBAN stimmt nicht.', 'iban')
  if (i.vatId && !isVatId(i.vatId)) throw new AppError('Die USt-IdNr. stimmt nicht.', 'vatId')
  if (i.date && i.date > '2100') throw new AppError('Das Datum stimmt nicht.', 'date')
  // The one we know as a supplier is not the customer of the same name.
  const partnerId = i.partnerId === undefined ? (turned && doc.partnerId ? lookUp(doc.partnerName) : doc.partnerId) : i.partnerId
  const partnerName = partner?.name ?? (i.partnerName === undefined ? doc.partnerName : i.partnerName)
  f.partner = typed(f.partner, i.partnerId === undefined && i.partnerName === undefined ? undefined : partnerName)
  f.number = typed(f.number, i.number)
  f.date = typed(f.date, i.date)
  f.dueDate = typed(f.dueDate, i.dueDate)
  if (i.serviceDate !== undefined && i.serviceDate !== (f.serviceEnd ?? f.serviceDate)?.value) (f.serviceDate = typed(f.serviceDate, i.serviceDate), (f.serviceEnd = undefined))
  f.iban = typed(f.iban, i.iban?.replace(/\s/g, ''))
  f.vatId = typed(f.vatId, i.vatId?.replace(/\s/g, '').toUpperCase())
  f.currency = typed(f.currency, i.currency)
  f.gross = typed(f.gross, i.amount === undefined || i.amount === null ? i.amount : Math.abs(i.amount))
  if (i.amount !== undefined && i.amount !== null) reading.credit = i.amount < 0
  const old = printedOf(doc) ?? doc.amount
  const before = old && sign * old
  const printed = i.amount === undefined ? before : i.amount
  if (i.taxes) {
    const gross = Math.abs(printed ?? 0)
    const total = i.taxes.reduce((n, t) => n + t.net + t.tax, 0)
    if (i.taxes.length > 0 && total !== gross) throw new AppError('Netto und Steuer ergeben zusammen nicht den Bruttobetrag.', 'taxes')
    reading.taxes = i.taxes as TaxLine[]
  } else if (i.amount && reading.taxes.length === 1 && Math.abs(i.amount) !== Math.abs(before ?? 0)) {
    const [only] = reading.taxes as [TaxLine]
    reading.taxes = [{ ...only, ...splitGross(Math.abs(i.amount), only.category === 'S' ? only.rate : 0) }]
  }
  reading.partnerId = partnerId
  const date = i.date === undefined ? doc.date : i.date
  const currency = i.currency === undefined ? doc.currency : i.currency
  if (i.fxRate && !foreign(currency)) throw new AppError('Einen Kurs braucht nur ein Beleg in fremder Währung.', 'fxRate')
  // A rate typed by a person stays, whatever the date is, until the currency changes.
  const own = i.fxRate === undefined ? (currency === doc.currency && !doc.fxDate ? doc.fxRate : null) : i.fxRate
  const money = valued(c.db, { currency, printed, date }, own)
  const number = i.number === undefined ? doc.number : i.number || null
  if (i.payment !== undefined) data.payment = i.payment ? { ...i.payment, by: outside ? 'client' : 'firm' } : undefined
  if (!outside && facts.some((k) => i[k] !== undefined)) data.touched = true
  c.db.update('documents', doc.id, {
    kind, title: i.title, folder: i.folder === undefined ? undefined : i.folder || null, internal: i.internal, number, date, dueDate: i.dueDate, partnerId, partnerName, ...money, keepUntil: retentionFor(c.db, { ...doc, kind, date }),
    data: JSON.stringify({ ...data, autoKind: i.kind ? false : data.autoKind, reading }), duplicateOf: isVoucher(kind) ? duplicateOf(c.db, { ...doc, ...money, number, partnerId, partnerName }) : null,
  })
  if (i.tags) setTags(c.db, doc.id, i.tags)
}
/** What the booking rests on; fixed once a document is booked or being approved. */
export const facts = ['kind', 'number', 'date', 'amount', 'partnerId', 'partnerName', 'iban', 'taxes', 'currency', 'fxRate'] as const

/** The rate a change will need; before the transaction, because it may come from outside. */
export const rateFor = (c: ClientCtx, doc: Doc, i: Changes): Promise<void> => loadRate(c.db, i.currency === undefined ? doc.currency : i.currency, i.date === undefined ? doc.date : i.date)
