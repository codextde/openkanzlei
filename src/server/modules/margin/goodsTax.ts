import { today, year as yearOf } from '../../../core/dates.ts'
import { byYear, countedSteps, goodsMargin, isFlat, marginLimit, type SaleEvent, totalLabel, type TotalMargin, totalMargins } from '../../../core/vat/margin.ts'
import { sum } from '../../../core/money.ts'
import { periodAt, periodRange, periodsOf } from '../../../core/vat/periods.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { clientSetting } from '../clients/index.ts'
import { vatRhythmOf } from '../vat/service.ts'
import { accountOf, entriesFrom, receipts, reconcile, type Wanted } from './books.ts'

export type Source = 'private' | 'exempt' | 'small' | 'dealer' | 'import' | 'taxed'
export interface Item {
  id: number
  clientId: number
  number: string
  name: string
  kind: 'used' | 'art' | 'collector'
  source: Source
  /** Bought for one price and sold in parts: with the total margin, or works of art. */
  lot: number
  /** Work of art whose purchase price cannot be found out. */
  flat: number
  boughtOn: string
  price: number
  /** Import VAT or tax of the seller in the price (§ 25a Abs. 2 UStG). */
  inputTax: number
  inputRate: number | null
  seller: string | null
  contra: string | null
  doc1: string | null
  articleId: number | null
  documentId: number | null
  goneOn: string | null
  goneWhy: 'lost' | 'private' | null
  note: string | null
}
export interface Sale {
  id: number
  itemId: number
  kind: 'sale' | 'credit' | 'cancel'
  saleId: number | null
  date: string
  /** Change of the price: negative for a reduction or a cancellation. */
  price: number
  /** Taxed as usual with this rate, 0 when exempt; null: with the tax in the margin. */
  rate: number | null
  buyer: string | null
  contra: string | null
  doc1: string | null
  docId: number | null
  /** Day of the delivery when the invoice came before it. */
  delivery: string | null
}

export interface MarginSettings {
  /** First year of a method: { "2026": true } means total margin from 2026 on. */
  total: Record<string, boolean>
  /** Declaration under § 25a Abs. 2 UStG per kind: years it holds. */
  declared: Partial<Record<'art' | 'collector', { from: number; until: number | null }>>
}
export const marginSettings = (client: Client): MarginSettings => clientSetting<MarginSettings>(client, 'margin', { total: {}, declared: {} })
export const totalIn = (s: MarginSettings, year: number): boolean => Object.entries(s.total).filter(([y]) => Number(y) <= year).sort(([a], [b]) => Number(b) - Number(a))[0]?.[1] ?? false
/** The total margin holds for every piece up to the limit (Abschnitt 25a.1 Abs. 13 UStAE); of a lot each piece must be below it. Works of art with the flat margin have a base of their own. */
export const inTotal = (s: MarginSettings, item: Item, year: number): boolean => totalIn(s, year) && !isFlat(item, `${year}-12-31`) && (Boolean(item.lot) || item.price <= marginLimit(`${year}-12-31`))

export const getItems = (db: Db, clientId: number, where = '1', params: (string | number)[] = []): Item[] => db.all<Item>(`SELECT * FROM marginItems WHERE clientId = ? AND ${where} ORDER BY boughtOn, id`, [clientId, ...params])
export const getSales = (db: Db, clientId: number, where = '1', params: (string | number)[] = []): Sale[] => db.all<Sale>(`SELECT *, (SELECT d.deliveryDate FROM salesDocs d WHERE d.id = marginSales.docId AND d.deliveryDate > d.date) AS delivery FROM marginSales WHERE clientId = ? AND ${where} ORDER BY date, id`, [clientId, ...params])

export interface Step {
  key: string
  date: string
  amount: number
}
/** The day a sale counts: the invoice, or the delivery when that comes later. */
const soldOn = (s: Sale): string => s.delivery ?? s.date
/** One sale with everything that changed it later. */
export interface Deal {
  item: Item
  sale: Sale
  later: Sale[]
  /** What the buyer pays in the end. */
  price: number
  total: boolean
  flat: boolean
  /** Purchase price that counts against this sale: 0 when it counted in the period of the purchase. */
  cost: number
  steps: Step[]
}

/** Money of a customer comes later and is followed through the open items; everything else is paid at once. */
const isCustomer = (db: Db, client: Client, account: string | null) => Boolean(account && db.value("SELECT 1 FROM partners WHERE clientId = ? AND account = ? AND kind = 'customer'", [client.id, account]))

function eventsOf(db: Db, client: Client, sale: Sale, later: Sale[]): SaleEvent[] {
  const cash = !sale.docId && !isCustomer(db, client, sale.contra)
  const price = [sale, ...later].map((r): SaleEvent => ({ key: `price:${r.id}`, date: r.date, price: r.price, ...(cash ? { received: r.price } : {}) }))
  if (sale.delivery && sale.delivery <= today()) price.push({ key: 'done', date: sale.delivery })
  if (cash) return price
  if (!sale.docId) return [...price, ...receipts(db, client, entriesFrom(db, client, `margin:sale:${sale.id}:book`), 1)]
  const doc = db.value<number>("SELECT SUM(price) FROM marginSales WHERE docId = ? AND kind = 'sale'", [sale.docId]) ?? 0
  return [...price, ...receipts(db, client, entriesFrom(db, client, `invoice:${sale.docId}`), doc ? sale.price / doc : 0)]
}

/** Sales with the margin that counts with each step. Under the total margin the steps are prices, otherwise margins. */
export function dealsOf(db: Db, client: Client, items: Item[]): Deal[] {
  const s = marginSettings(client)
  const byItem = new Map(items.map((i) => [i.id, i]))
  const rows = getSales(db, client.id).filter((r) => byItem.has(r.itemId))
  return rows.filter((r) => r.kind === 'sale').map((sale) => {
    const item = byItem.get(sale.itemId)!
    const later = rows.filter((r) => r.saleId === sale.id)
    const total = sale.rate === null && inTotal(s, item, yearOf(soldOn(sale)))
    const flat = isFlat(item, soldOn(sale))
    const cost = inTotal(s, item, yearOf(item.boughtOn)) || (item.lot && !total) ? 0 : item.price
    const share = total ? (price: number) => price : (price: number) => goodsMargin(price, cost, flat)
    const events = sale.rate === null ? eventsOf(db, client, sale, later) : []
    const steps = countedSteps(events, client.vatMethod === 'ist', share, !sale.delivery)
    return { item, sale, later, total, flat, cost, steps, price: sum([sale, ...later].map((r) => r.price)) - sum(events.filter((e) => e.key.endsWith(':skonto')).map((e) => -e.price!)) }
  })
}

export const goodsRhythm = (client: Client, year: number) => vatRhythmOf(client, year) ?? 'year'
/** A row of the total margin; `of`: the earlier year it corrects. */
export interface TotalRow extends TotalMargin {
  of: number | null
}
/**
 * Total margin by period: goods bought and goods sold, whichever pieces they are (§ 25a Abs. 4 UStG). What changes a year that is over, such as
 * a piece given back, corrects the tax of that year in the period of the change (§ 17 Abs. 1 Satz 1 und 8 UStG).
 */
export function totalRows(db: Db, client: Client, items = getItems(db, client.id), deals = dealsOf(db, client, items)): TotalRow[] {
  const s = marginSettings(client)
  const changes: { date: string; year: number; sales: number; purchases: number }[] = []
  const normal = Map.groupBy(deals.filter((d) => d.sale.rate !== null), (d) => d.item.id)
  const buy = (year: number, date: string, purchases: number) => void changes.push({ date, year, sales: 0, purchases })
  for (const item of items) {
    const year = yearOf(item.boughtOn)
    if (!inTotal(s, item, year)) continue
    buy(year, item.boughtOn, item.price)
    if (item.lot) continue
    // What was stolen or broken can no longer be sold (Abschnitt 25a.1 Abs. 12 Satz 4 UStAE).
    if (item.goneOn) buy(year, item.goneOn, -item.price)
    // Sold free of tax or with the usual tax: neither its price nor its purchase belongs to the margin (§ 25a Abs. 5 Satz 2, Abs. 8 UStG).
    for (const d of normal.get(item.id) ?? []) for (const x of [d.sale, ...d.later]) if (x.kind !== 'credit') buy(year, soldOn(x), x.kind === 'cancel' ? item.price : -item.price)
  }
  for (const d of deals.filter((x) => x.total)) {
    for (const step of byYear(d.steps)) changes.push({ date: step.date, year: step.year, sales: step.amount, purchases: 0 })
    for (const step of byYear(countedSteps([d.sale, ...d.later].map((r) => ({ key: '', date: soldOn(r), price: r.price })), false, () => d.cost))) buy(step.year, step.date, step.amount)
  }
  return [...Map.groupBy(changes, (c) => c.year)].flatMap(([year, list]) => {
    const at = (c: { date: string }) => periodAt(c.date, goodsRhythm(client, yearOf(c.date)))
    const later = [...new Set(list.filter((c) => yearOf(c.date) > year).map(at))].sort()
    const sums = [...periodsOf(year, goodsRhythm(client, year)), ...later].map((period) => {
      const own = list.filter((c) => at(c) === period)
      return { period, sales: sum(own.map((c) => c.sales)), purchases: sum(own.map((c) => c.purchases)) }
    })
    return totalMargins(sums).map((t, i) => ({ ...t, of: i < sums.length - later.length ? null : year }))
  }).filter((t) => t.sales || t.purchases || t.margin)
}
/** The rows of one year, its own periods first. */
export const totalYear = (db: Db, client: Client, year: number, items?: Item[], deals?: Deal[]): TotalRow[] =>
  totalRows(db, client, items, deals).filter((t) => t.period.startsWith(String(year))).sort((a, b) => (a.of ?? 0) - (b.of ?? 0))

const busy = new Set<number>()
/**
 * Books what follows from these pieces: purchase, sale, tax on the margin. A second run changes nothing. `late`: where a difference to a filed
 * return goes. A sale belongs to its own month; what becomes known about a purchase counts today.
 */
export function settleGoods(db: Db, client: Client, itemIds: number[], userId: number | null, late: 'own' | 'filed' = 'own'): void {
  const ids = itemIds.filter((id) => !busy.has(id))
  if (ids.length === 0) return
  for (const id of ids) busy.add(id)
  try {
    db.tx(() => {
      const nr = accountOf(db, client)
      const list = ids.map(Number).join(',')
      const items = getItems(db, client.id, `id IN (${list})`)
      const sales = getSales(db, client.id, `itemId IN (${list})`)
      const books: Wanted[] = [
        ...items.flatMap((i): Wanted[] => (i.contra ? [{ origin: `margin:item:${i.id}:buy`, date: i.boughtOn, amount: i.price, account: nr('goods'), contra: i.contra, doc1: i.doc1, documentId: i.documentId, text: `Ankauf ${i.number} ${i.name}` }] : [])),
        ...sales.flatMap((s) => booksOf(s, items.find((i) => i.id === s.itemId)!, nr)),
      ]
      reconcile(db, client, [...items.map((i) => `margin:item:${i.id}:`), ...sales.map((s) => `margin:sale:${s.id}:book`)], books, userId)
      reconcile(db, client, sales.map((s) => `margin:sale:${s.id}:input`), sales.flatMap((s) => inputOf(s, items.find((i) => i.id === s.itemId)!, nr)), userId, late)
      settleMargins(db, client, items, sales, userId, late)
    })
  } finally {
    for (const id of ids) busy.delete(id)
  }
}

function booksOf(s: Sale, item: Item, nr: ReturnType<typeof accountOf>): Wanted[] {
  const revenue = s.rate === null ? nr('plain') : nr(s.rate === 7 ? 'sales7' : 'sales19')
  const text = `${s.kind === 'cancel' ? 'Rückgabe' : 'Verkauf'} ${item.number} ${item.name}`
  return s.contra ? [{ origin: `margin:sale:${s.id}:book`, date: s.date, amount: s.price, account: s.contra, contra: revenue, doc1: s.doc1, text }] : []
}
/** Without the margin scheme the tax on the purchase is deducted, at the earliest with the sale (§ 25a Abs. 8 Satz 2 UStG). */
const inputOf = (s: Sale, item: Item, nr: ReturnType<typeof accountOf>): Wanted[] =>
  s.rate !== null && item.inputTax && s.kind !== 'credit' ? [{ origin: `margin:sale:${s.id}:input`, date: s.date, amount: s.kind === 'cancel' ? -item.inputTax : item.inputTax, account: nr(item.source === 'import' ? 'importTax' : item.inputRate === 7 ? 'input7' : 'input19'), contra: nr('goods'), text: `Vorsteuer ${item.number} ${item.name}` }] : []

/** The margin moves from the revenue without tax to the one that splits the tax off. */
function settleMargins(db: Db, client: Client, items: Item[], sales: Sale[], userId: number | null, late: 'own' | 'filed'): void {
  if (client.vatMethod === 'none') return
  const nr = accountOf(db, client)
  const move = (origin: string, date: string, amount: number, text: string, doc1?: string | null): Wanted => ({ origin, date, amount, account: nr('plain'), contra: nr('taxed'), doc1, text })
  const all = getItems(db, client.id)
  const deals = dealsOf(db, client, all)
  const wanted = deals.filter((d) => !d.total && items.some((i) => i.id === d.item.id)).flatMap((d) => d.steps.map((s) => move(`margin:sale:${d.sale.id}:${s.key}`, s.date, s.amount, `Differenz ${d.item.number} ${d.item.name}`, d.sale.doc1)))
  reconcile(db, client, sales.flatMap((s) => ['p', 'back', 'done'].map((k) => `margin:sale:${s.id}:${k}`)), wanted, userId, late)
  const rows = totalRows(db, client, all, deals).filter((r) => periodRange(r.period).from <= today())
  reconcile(db, client, ['margin:total:'], rows.map((r) => {
    const { to } = periodRange(r.period)
    return move(`margin:total:${r.period}${r.of ? `:${r.of}` : ''}`, to < today() ? to : today(), r.margin, `Gesamtdifferenz ${totalLabel(r)}`)
  }), userId, late)
}
/** Pieces whose invoice was written before the delivery: with the delivery the rest of the margin counts. */
export const deliveredGoods = (db: Db, clientId: number, day: string): number[] =>
  db.all<{ id: number }>("SELECT DISTINCT s.itemId AS id FROM marginSales s JOIN salesDocs d ON d.id = s.docId WHERE s.clientId = ? AND s.kind = 'sale' AND d.deliveryDate > d.date AND d.deliveryDate <= ? AND d.deliveryDate > date(?, '-400 days')", [clientId, day, day]).map((r) => r.id)
