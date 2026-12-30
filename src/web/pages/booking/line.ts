import { nextNumber, readSecondField, showSecondField } from '~/core/booking/line.ts'
import { fillText } from '~/core/booking/schedule.ts'
import { formatDate } from '~/core/dates.ts'
import type { EntryInput } from '~/core/ledger/types.ts'
import type { Out } from '../../api.ts'
import type { BookingOptions } from './options.ts'

export type EntryRow = Out<'booking', 'batch'>['rows'][number]
export type Suggestion = Out<'booking', 'suggest'>[number]
export type Template = Out<'booking', 'templates'>[number]

/** What stands in the entry line while somebody types. */
export interface Line {
  /** Set while an existing entry is being changed. */
  id: number | null
  amount: number | null
  side: 'S' | 'H'
  taxKey: string
  contra: string
  doc1: string
  /** Belegfeld 2 or due date, as typed. */
  second: string
  date: string
  account: string
  cost1: string
  cost2: string
  discount: number | null
  text: string
  currency: string
  fxAmount: number | null
  fxRate: number | null
  quantity: number | null
  serviceDate: string | null
  vatId: string
  country: string
  vatRate: number | null
  phase: 'run' | 'close' | 'open'
  book: 'all' | 'hgb' | 'tax' | 'calc'
  documentId: number | null
  /** An imported entry may hold a reference and a due date; both survive unless the field is changed. */
  loaded: { second: string; doc2: string | null; dueDate: string | null } | null
}

export const emptyLine = (date: string): Line => ({
  id: null, amount: null, side: 'S', taxKey: '', contra: '', doc1: '', second: '', date, account: '', cost1: '', cost2: '', discount: null, text: '',
  currency: '', fxAmount: null, fxRate: null, quantity: null, serviceDate: null, vatId: '', country: '', vatRate: null, phase: 'run', book: 'all', documentId: null, loaded: null,
})

/** Rarely used fields that open the second row. */
export const hasExtras = (l: Line): boolean => Boolean(l.currency || l.quantity || l.serviceDate || l.vatId || l.country || l.phase !== 'run' || l.book !== 'all')

type Loadable = Omit<EntryRow, 'reversedBy' | 'batch'>
export function fromEntry(e: Loadable, copy = false): Line {
  const second = showSecondField(e)
  return {
    id: copy ? null : e.id, amount: e.amount, side: e.side, taxKey: e.taxKey ?? '', contra: e.contra, doc1: e.doc1 ?? '', second, date: e.date, account: e.account, cost1: e.cost1 ?? '', cost2: e.cost2 ?? '',
    discount: e.discount, text: e.text ?? '', currency: e.currency ?? '', fxAmount: e.fxAmount, fxRate: e.fxRate, quantity: e.quantity, serviceDate: e.serviceDate, vatId: e.vatId ?? '', country: e.country ?? '', vatRate: e.vatRate,
    phase: e.phase, book: e.book, documentId: copy ? null : e.documentId, loaded: { second, doc2: e.doc2, dueDate: e.dueDate },
  }
}

type Printed = Pick<Out<'documents', 'get'>, 'id' | 'kind' | 'date' | 'number' | 'title' | 'partnerName' | 'amount' | 'currency' | 'fxAmount' | 'fxRate'>
type Read = Pick<NonNullable<Out<'documents', 'propose'>['proposal']>, 'credit' | 'dueDate' | 'settle'>
/** What stands on a document. Its `amount` is always euro; what is printed in another currency goes into the foreign amount, with the rate of the document. */
export function fromPrinted(doc: Printed, read: Read | null, date: string): Line {
  const size = (cents: number | null) => (cents === null ? null : Math.abs(cents))
  const credit = read?.credit ?? (doc.amount ?? doc.fxAmount ?? 0) < 0
  return {
    ...emptyLine(doc.date ?? date), documentId: doc.id, amount: size(doc.amount), side: (doc.kind === 'invoice_out') !== credit ? 'S' : 'H',
    doc1: doc.number ?? '', text: doc.title ?? doc.partnerName ?? '', second: read?.dueDate ? formatDate(read.dueDate) : '', account: read?.settle ?? '',
    ...(doc.currency && doc.currency !== 'EUR' && { currency: doc.currency, fxAmount: size(doc.fxAmount), fxRate: doc.fxRate }),
  }
}

/** The entry to send, or null while something needed is missing. */
export function toEntry(l: Line): EntryInput | null {
  if (l.currency && !l.fxRate) return null
  if (!(l.amount || l.discount) || !/^\d{4,9}$/.test(l.account) || !/^\d{4,9}$/.test(l.contra) || !l.date) return null
  const second = l.loaded?.second === l.second ? { doc2: l.loaded.doc2, dueDate: l.loaded.dueDate } : readSecondField(l.second, l.date)
  return {
    date: l.date, amount: l.amount ?? 0, side: l.side, account: l.account, contra: l.contra, taxKey: l.taxKey || null, doc1: l.doc1.trim() || null, ...second, text: l.text.trim() || null, discount: l.discount || null,
    cost1: l.cost1 || null, cost2: l.cost2 || null, quantity: l.quantity, serviceDate: l.serviceDate, vatId: l.vatId.trim() || null, country: l.country.trim().toUpperCase() || null, vatRate: l.vatRate,
    currency: l.currency || null, fxAmount: l.currency ? l.fxAmount : null, fxRate: l.currency ? l.fxRate : null, documentId: l.documentId, phase: l.phase, book: l.book,
  }
}

/** The next line after one was booked, with what the person wants to keep. */
export function nextLine(l: Line, o: BookingOptions): Line {
  return {
    ...emptyLine(l.date), side: l.side, account: o.keepAccount ? l.account : '', contra: o.keepContra ? l.contra : '', taxKey: o.keepContra ? l.taxKey : '',
    doc1: o.doc1 === 'next' ? nextNumber(l.doc1) : o.doc1 === 'same' ? l.doc1 : '', text: o.keepText ? l.text : '', cost1: o.keepCosts ? l.cost1 : '', cost2: o.keepCosts ? l.cost2 : '',
  }
}

export function withTemplate(l: Line, t: Template['entry']): Line {
  const next = { ...l }
  for (const [key, value] of Object.entries(t)) if (value !== null && value !== undefined && value !== '' && key in next) Object.assign(next, { [key]: value })
  return next
}

/** The template whose code stands alone in the text field; one of the client comes before one of the firm. */
export function templateFor(text: string, templates: Pick<Template, 'code' | 'entry'>[]): Template['entry'] | null {
  const code = text.trim().toLowerCase()
  return (code && templates.find((t) => t.code?.toLowerCase() === code)?.entry) || null
}
/** Replaces the code by the text and fills what is still empty in the line. "Bewirtung …" ends with a blank, to go on typing there. */
export function withCode(l: Line, t: Template['entry']): Partial<Line> {
  const fill = (['amount', 'contra', 'taxKey', 'doc1', 'cost1', 'cost2'] as const).filter((key) => !l[key] && t[key]).map((key) => [key, t[key]])
  return { ...Object.fromEntries(fill), ...(!l.account && t.account && { account: t.account, side: t.side ?? l.side }), text: fillText(t.text ?? '', l.date.slice(0, 7)).replace(/\s*(…|\.\.\.)$/, ' ') }
}

/** Whether anything was typed that Escape would throw away. */
export const isTouched = (l: Line): boolean => Boolean(l.id || l.amount || l.contra || l.doc1 || l.second || l.text || l.taxKey || l.documentId || l.discount || hasExtras(l))
