import { z } from 'zod'
import { formatDate, today, year } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { under } from '../../../core/public/accounts.ts'
import { formatReference, makeReference } from '../../../core/public/reference.ts'
import { AppError, zCents, zDate, zId } from '../../module.ts'
import { isSales, purchaseVat, salesVat, type TownVat } from '../../../core/public/vat.ts'
import { requireLink } from '../documents/access.ts'
import { savePartner } from '../ledger/service.ts'
import { accountName, body, type Books, nameOf, nextNumber, requireAccount, requireMeasure, requireOfficer, requirePartner, requireProduct, yearOf } from './base.ts'
import { figuresOf, fundsAccount, fundsFor } from './funds.ts'
import { cancelItem, createItem, items } from './items.ts'
import { useReservation } from './reservations.ts'
import { priceOf } from './vatKeys.ts'

export interface Order {
  id: number
  nr: number
  direction: 'in' | 'out'
  date: string
  due: string
  partnerId: number
  reference: string
  amount: number
  text: string
  invoice: string | null
  product: string
  account: string
  measure: string
  reservationId: number | null
  documentId: number | null
  vat: TownVat | null
  /** Per cent of the input tax that is deductible. */
  share: number | null
  /** What the budget bears; null: the amount. */
  cost: number | null
  /** Tax payment the order was made for, so that nobody orders it twice. */
  purpose: string | null
  status: 'draft' | 'determined' | 'approved' | 'cancelled'
  createdBy: number
  createdAt: string
  determinedBy: number | null
  determinedAt: string | null
  approvedBy: number | null
  approvedAt: string | null
  note: string | null
}
export const zPerson = z.object({ name: z.string().trim().min(2).max(120), street: z.string().trim().max(100).nullable().default(null), zip: z.string().trim().max(10).nullable().default(null), city: z.string().trim().max(80).nullable().default(null), iban: z.string().trim().max(40).nullable().default(null), email: z.string().trim().max(120).nullable().default(null) })
export type Person = z.output<typeof zPerson>
export const zOrder = {
  direction: z.enum(['in', 'out']), date: zDate, due: zDate, partnerId: zId.nullable().default(null), person: zPerson.nullable().default(null), amount: zCents.positive('Der Betrag fehlt'), text: z.string().trim().min(2, 'Der Grund fehlt').max(200),
  invoice: z.string().trim().max(60).nullable().default(null), product: z.string(), account: z.string(), measure: z.string().default(''), reservationId: zId.nullable().default(null), documentId: zId.nullable().default(null),
  vat: z.enum(Object.keys({ ...salesVat, ...purchaseVat }) as [TownVat]).nullable().default(null),
}

/** Finds the person or keeps a new one. People of the municipality get a personal account, but nothing is posted on it. */
export function personId(b: Books, partnerId: number | null, person: Person | null, kind: 'customer' | 'supplier'): number {
  if (partnerId) return requirePartner(b, partnerId).id
  if (!person) throw new AppError('Bitte wählen Sie eine Person oder legen Sie eine neue an.', 'partnerId')
  return savePartner(b.db, b.client, { ...person, iban: person.iban?.replace(/\s/g, '') || null, kind })
}

function requireOrder(b: Books, id: number): Order {
  const row = b.db.one<Order>('SELECT * FROM publicOrders WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!row) throw new AppError('Diese Anordnung gibt es nicht.', undefined, 404)
  return row
}

type NewOrder = Omit<z.output<z.ZodObject<typeof zOrder>>, 'vat'> & { vat?: TownVat | null; purpose?: string }
export function saveOrder(b: Books, i: NewOrder, id?: number): number {
  const account = requireAccount(b, i.account, [i.direction === 'in' ? 'income' : 'expense', 'asset', 'liability'])
  if (under(b.profile.counters, account)) throw new AppError('Bitte wählen Sie das Ertrags-, Aufwands- oder Anlagekonto. Forderung, Verbindlichkeit und Bank ergänzt das Programm.', 'account')
  requireProduct(b, i.product)
  requireMeasure(b, i.measure)
  yearOf(b, i.date)
  if (i.due < i.date) throw new AppError('Die Fälligkeit liegt vor dem Datum.', 'due')
  if (i.reservationId && (i.direction === 'in' || !b.db.value("SELECT 1 FROM publicReservations WHERE id = ? AND clientId = ? AND status = 'open'", [i.reservationId, b.clientId]))) throw new AppError('Diese Vormerkung ist nicht offen.', 'reservationId')
  if (i.documentId && !b.db.value('SELECT 1 FROM documents WHERE id = ? AND clientId = ? AND deletedAt IS NULL', [i.documentId, b.clientId])) throw new AppError('Diesen Beleg gibt es nicht.', 'documentId')
  const partnerId = personId(b, i.partnerId, i.person, i.direction === 'in' ? 'customer' : 'supplier')
  const row = { direction: i.direction, date: i.date, due: i.due, partnerId, amount: i.amount, text: i.text, invoice: i.invoice, product: i.product, account, measure: i.measure, reservationId: i.reservationId, documentId: i.documentId, ...(i.purpose ? { purpose: i.purpose } : {}), ...priceOf(b, { ...i, vat: i.vat ?? null, account }) }
  if (id) {
    if (requireOrder(b, id).status !== 'draft') throw new AppError('Diese Anordnung ist schon festgestellt. Geben Sie sie zurück, um sie zu ändern.')
    b.db.update('publicOrders', id, { ...row, note: null })
    return id
  }
  const nr = nextNumber(b, 'publicOrders')
  return b.db.insert('publicOrders', { ...row, clientId: b.clientId, nr, reference: makeReference('order', nr), createdBy: b.userId, createdAt: new Date().toISOString() })
}

/** "Sachlich und rechnerisch richtig". From here on the amount counts against the budget. */
export function determine(b: Books, id: number): void {
  const o = requireOrder(b, id)
  if (o.status !== 'draft') throw new AppError('Diese Anordnung ist schon festgestellt.')
  b.db.tx(() => {
    // The key of the product may have changed since the order was written.
    b.db.update('publicOrders', id, { ...priceOf(b, o), status: 'determined', determinedBy: b.userId, determinedAt: new Date().toISOString() })
    if (o.direction === 'in' || !fundsAccount(b, o.account)) return
    const f = fundsFor(b, year(o.date), o.product, o.account, o.measure)
    // The reservation behind the order already holds the money.
    const held = o.reservationId ? Math.min(o.cost ?? o.amount, b.db.value<number>('SELECT amount - used FROM publicReservations WHERE id = ?', [o.reservationId]) ?? 0) : 0
    if (f.status && f.status !== 'draft' && b.config.fundsCheck === 'block' && f.available + held < 0) throw new AppError(`${f.name}: Es fehlen ${formatEuro(-f.available - held)}. Bitte beantragen Sie unter Haushalt, Änderungen zuerst die Mittel (${b.profile.texts.overLaw}).`, 'amount')
  })
}
/** The order itself: a second person with the right to order. The cash office may only act on it. */
export function approve(b: Books, id: number): number {
  const o = requireOrder(b, id)
  if (o.status !== 'determined') throw new AppError('Zuerst muss jemand die sachliche und rechnerische Richtigkeit feststellen.')
  requireOfficer(b, 'order', o.amount)
  if (o.determinedBy === b.userId) throw new AppError('Sie haben die Richtigkeit festgestellt. Anordnen muss eine zweite Person.', undefined, 403)
  return b.db.tx(() => {
    b.db.update('publicOrders', id, { status: 'approved', approvedBy: b.userId, approvedAt: new Date().toISOString() })
    if (o.reservationId) useReservation(b, o.reservationId, o.cost ?? o.amount)
    return createItem(b, { vat: o.vat, share: o.share, direction: o.direction, kind: 'main', reference: o.reference, partnerId: o.partnerId, text: o.text, amount: o.amount, date: o.date, due: o.due, account: o.account, product: o.product, measure: o.measure, orderId: id, year: year(o.date) })
  })
}

const view = (b: Books, o: Order & { name: string }) => ({ ...o, accountName: accountName(b, o.account), createdName: nameOf(b.db, o.createdBy), determinedName: nameOf(b.db, o.determinedBy), approvedName: nameOf(b.db, o.approvedBy) })
export const orderView = (b: Books, id: number) => {
  requireOrder(b, id)
  return view(b, b.db.one<Order & { name: string }>('SELECT o.*, p.name FROM publicOrders o JOIN partners p ON p.id = o.partnerId WHERE o.id = ?', [id])!)
}

export const ordersApi = {
  orders: body('rewe:read', { year: z.number().int(), direction: z.enum(['in', 'out', 'both']).default('both') }, (c, i) => {
    const rows = c.db.all<Order & { name: string }>('SELECT o.*, p.name FROM publicOrders o JOIN partners p ON p.id = o.partnerId WHERE o.clientId = ? AND substr(o.date, 1, 4) = ? ORDER BY o.nr DESC', [c.clientId, String(i.year)])
    const open = new Map(items(c, { all: true }).filter((x) => x.orderId).map((x) => [x.orderId, x.open]))
    return rows.filter((o) => i.direction === 'both' || o.direction === i.direction).map((o) => ({ ...view(c, o), open: open.get(o.id) ?? 0 }))
  }),
  saveOrder: body('rewe:write', { id: zId.optional(), ...zOrder }, (c, i) => {
    requireLink(c, c.clientId, i.documentId, i.id ? requireOrder(c, i.id).documentId : null)
    const id = saveOrder(c, i, i.id)
    c.audit(i.id ? 'update' : 'create', 'publicOrder', id, i)
    return { id }
  }),
  determineOrder: body('rewe:write', { id: zId }, (c, i) => {
    determine(c, i.id)
    c.audit('determine', 'publicOrder', i.id)
    return true
  }),
  approveOrder: body('rewe:write', { id: zId }, (c, i) => {
    approve(c, i.id)
    c.audit('approve', 'publicOrder', i.id)
    return true
  }),
  returnOrder: body('rewe:write', { id: zId, note: z.string().trim().min(3, 'Der Grund fehlt').max(500) }, (c, i) => {
    if (requireOrder(c, i.id).status !== 'determined') throw new AppError('Zurückgeben geht nur, solange noch nicht angeordnet ist.')
    c.db.update('publicOrders', i.id, { status: 'draft', determinedBy: null, determinedAt: null, note: i.note })
    c.audit('return', 'publicOrder', i.id, i)
    return true
  }),
  cancelOrder: body('rewe:write', { id: zId, date: zDate.optional() }, (c, i) => {
    const o = requireOrder(c, i.id)
    if (o.status === 'cancelled') throw new AppError('Diese Anordnung ist schon aufgehoben.')
    if (o.status === 'approved') {
      requireOfficer(c, 'order', o.amount)
      const item = items(c, { all: true, reference: o.reference }).find((x) => x.orderId === o.id)
      if (item) cancelItem(c, item.id, i.date ?? (today() < o.date ? o.date : today()))
      if (o.reservationId) useReservation(c, o.reservationId, -(o.cost ?? o.amount))
    }
    c.db.update('publicOrders', i.id, { status: 'cancelled' })
    c.audit('cancel', 'publicOrder', i.id, { nr: o.nr })
    return true
  }),
  /** What is left for a pair of product and account before anything is booked. */
  funds: body('rewe:read', { year: z.number().int(), product: z.string(), account: z.string(), measure: z.string().default('') }, (c, i) => fundsFor(c, i.year, i.product, i.account, i.measure)),
  people: body('rewe:read', { search: z.string().trim().default('') }, (c, i) =>
    c.db.all<{ id: number; name: string; street: string | null; zip: string | null; city: string | null; iban: string | null; mandateRef: string | null; mandateDate: string | null }>("SELECT id, name, street, zip, city, iban, mandateRef, mandateDate FROM partners WHERE clientId = ? AND name LIKE ? ESCAPE '\\' ORDER BY name LIMIT 200", [c.clientId, `%${i.search.replace(/[\\%_]/g, '\\$&')}%`])),
  savePerson: body('rewe:write', { id: zId, person: zPerson }, (c, i) => {
    const p = requirePartner(c, i.id)
    savePartner(c.db, c.client, { ...i.person, iban: i.person.iban?.replace(/\s/g, '') || null, kind: p.kind }, p.id)
    c.audit('update', 'partner', p.id, i.person)
    return true
  }),
}

const percent = (n: number) => `${n.toLocaleString('de-DE')} %`
const vatFacts = (o: Order): [string, string][] => (o.vat ? [['Umsatzsteuer', isSales(o.vat) ? salesVat[o.vat] : `${purchaseVat[o.vat]}, Vorsteuerabzug ${percent(o.share ?? 100)}`], [o.direction === 'in' ? 'Ertrag ohne Umsatzsteuer' : 'Belastet den Haushalt mit', formatEuro(o.cost ?? o.amount)]] : [])
/** Lines of the order form, on paper and on the page. */
export function orderFacts(b: Books, id: number): [string, string][] {
  const o = orderView(b, id)
  const p = requirePartner(b, o.partnerId)
  const f = figuresOf(b, year(o.date)).budget
  return [
    ['Kassenzeichen', formatReference(o.reference)], [o.direction === 'in' ? 'Zahlungspflichtig' : 'Empfangsberechtigt', [p.name, p.street, [p.zip, p.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')],
    ...(o.direction === 'out' ? [['IBAN', p.iban ?? 'nicht hinterlegt'] as [string, string]] : []), ['Betrag', formatEuro(o.amount)], ...vatFacts(o), ['Fällig am', formatDate(o.due)], ['Grund', o.text], ...(o.invoice ? [['Rechnung', o.invoice] as [string, string]] : []),
    ['Haushaltsjahr', String(year(o.date))], ['Produkt', `${o.product} ${requireProduct(b, o.product).name}`], ['Konto', `${o.account} ${o.accountName}`], ...(o.measure ? [['Maßnahme', o.measure] as [string, string]] : []),
    ...(f && f.status === 'draft' ? [['Hinweis', `Vorläufige Haushaltsführung, ${b.profile.texts.provisional}`] as [string, string]] : []),
    ['Sachlich und rechnerisch richtig', o.determinedBy ? `${o.determinedName}, ${formatDate(o.determinedAt!.slice(0, 10))}` : 'noch offen'], ['Angeordnet', o.approvedBy ? `${o.approvedName}, ${formatDate(o.approvedAt!.slice(0, 10))}` : 'noch offen'],
  ]
}
