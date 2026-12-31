import { z } from 'zod'
import { formatDate, year as yearOf } from '../../../core/dates.ts'
import { formatEuro, splitGross, sum } from '../../../core/money.ts'
import { type GoodsKind, goodsKinds, marginLimit, marginOf } from '../../../core/vat/margin.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, zCents, zDate, zId } from '../../module.ts'
import { saveClientSetting } from '../clients/index.ts'
import { addMove } from '../invoicing/stock.ts'
import { getChart } from '../ledger/chart.ts'
import { type Deal, dealsOf, getItems, getSales, inTotal, type Item, type MarginSettings, marginSettings, type Sale, settleGoods, type Source, totalIn } from './goodsTax.ts'

/** From whom the piece came, so that no input tax was possible (§ 25a Abs. 1 Nr. 2, Abs. 2 UStG). */
export const sources: Record<Source, string> = {
  private: 'Privatperson', exempt: 'Steuerfreier Verkauf ohne Vorsteuerabzug', small: 'Kleinunternehmer (§ 19 UStG)', dealer: 'Händler mit Differenzbesteuerung', import: 'Selbst eingeführt (§ 25a Abs. 2 Nr. 1 UStG)', taxed: 'Künstler oder Unternehmer mit Umsatzsteuer (§ 25a Abs. 2 Nr. 2 UStG)',
}
const text = (max: number) => z.string().trim().max(max).nullable().default(null)
export const zItem = z.object({
  number: z.string().trim().max(40).default(''), name: z.string().trim().min(2, 'Die Bezeichnung fehlt').max(200), kind: z.enum(['used', 'art', 'collector']), source: z.enum(Object.keys(sources) as [Source]), lot: z.boolean().default(false), flat: z.boolean().default(false),
  boughtOn: zDate, price: zCents.nonnegative(), inputTax: zCents.nonnegative().default(0), inputRate: z.number().min(0).max(19).nullable().default(null), seller: text(200), contra: text(12), doc1: text(36), articleId: zId.nullable().default(null), documentId: zId.nullable().default(null), note: text(500),
})
export type ItemInput = z.infer<typeof zItem>
export const zSale = z.object({ itemId: zId, date: zDate, price: zCents.positive(), rate: z.union([z.literal(19), z.literal(7)]).nullable().default(null), buyer: text(200), contra: text(12), doc1: text(36) })

export function getItem(db: Db, clientId: number, id: number): Item {
  const item = getItems(db, clientId, 'id = ?', [id])[0]
  if (!item) throw new AppError('Dieses Stück gibt es nicht.', undefined, 404)
  return item
}
/** The sale that still stands: neither cancelled nor given back. */
export const openSale = (sales: Sale[]): Sale | undefined => sales.find((s) => s.kind === 'sale' && !sales.some((x) => x.kind === 'cancel' && x.saleId === s.id))
const salesOf = (db: Db, clientId: number, itemId: number) => getSales(db, clientId, 'itemId = ?', [itemId])

const neverUsed = 'Gebrauchtgegenstände mit Umsatzsteuer oder aus eigener Einfuhr fallen nicht unter die Differenzbesteuerung (§ 25a Abs. 1 Nr. 2 UStG). Kaufen und verkaufen Sie sie wie andere Ware.'
/** Why the margin scheme is not possible for this piece on that day; null when it is. */
export function whyNot(client: Client, item: Pick<Item, 'kind' | 'source' | 'inputRate'>, day: string): string | null {
  if (item.source !== 'import' && item.source !== 'taxed') return null
  if (item.kind === 'used') return neverUsed
  const declared = marginSettings(client).declared[item.kind]
  if (!declared || yearOf(day) < declared.from || (declared.until !== null && yearOf(day) > declared.until)) return `Dafür fehlt für ${yearOf(day)} die Erklärung an das Finanzamt (§ 25a Abs. 2 UStG). Sie steht unter „Einstellungen“.`
  if (day >= '2025-01-01' && item.inputRate !== null && item.inputRate < 19) return 'Beim Einkauf galt ein ermäßigter Steuersatz. Dann ist die Differenzbesteuerung ausgeschlossen (§ 25a Abs. 7 Nr. 1 Buchst. c UStG).'
  return null
}

function checkItem(db: Db, client: Client, i: ItemInput): void {
  const settings = marginSettings(client)
  const special = i.source === 'import' || i.source === 'taxed'
  if (special && i.kind === 'used') throw new AppError(neverUsed, 'source')
  if (i.source === 'taxed' && i.kind !== 'art') throw new AppError('Mit Umsatzsteuer gekauft geht die Differenzbesteuerung nur bei Kunstgegenständen (§ 25a Abs. 2 Satz 1 Nr. 2 UStG).', 'source')
  if (i.lot && i.articleId) throw new AppError('Ein Posten lässt sich nicht als ein Artikel im Lager führen.', 'articleId')
  if (i.flat && i.kind !== 'art') throw new AppError('Die Pauschalmarge von 30 % gibt es nur für Kunstgegenstände (§ 25a Abs. 3 Satz 2 UStG).', 'flat')
  if (i.flat && i.price - i.inputTax > marginLimit(i.boughtOn)) throw new AppError(`Der Einkaufspreis ist bekannt und höher als ${formatEuro(marginLimit(i.boughtOn))}. Bitte schalten Sie „Einkaufspreis lässt sich nicht ermitteln“ aus.`, 'price')
  if (!i.flat && i.price === 0) throw new AppError('Der Einkaufspreis fehlt.', 'price')
  // Works of art bought together go with 30 % of each sale price, whatever the method (Abschnitt 25a.1 Abs. 11a Beispiel 2 UStAE).
  if (i.lot && i.kind !== 'art' && !totalIn(settings, yearOf(i.boughtOn))) throw new AppError(`Ein Posten für einen Gesamtpreis geht nur mit der Gesamtdifferenz. Für ${yearOf(i.boughtOn)} ist die Einzeldifferenz eingestellt.`, 'lot')
  if (special && i.inputTax >= i.price && i.price > 0) throw new AppError('Die enthaltene Steuer ist höher als der Einkaufspreis.', 'inputTax')
  checkContra(db, client, i.contra, 'supplier')
  if (i.articleId && !db.value('SELECT 1 FROM articles WHERE id = ? AND clientId = ? AND stock = 1', [i.articleId, client.id])) throw new AppError('Für diesen Artikel wird kein Bestand geführt.', 'articleId')
  if (i.documentId && !db.value('SELECT 1 FROM documents WHERE id = ? AND clientId = ?', [i.documentId, client.id])) throw new AppError('Diesen Beleg gibt es nicht.', 'documentId')
}
export function checkContra(db: Db, client: Client, contra: string | null, person: 'supplier' | 'customer'): void {
  if (!contra) return
  const account = getChart(db, client).get(contra)
  if (!account) throw new AppError(`Konto ${contra} gibt es nicht.`, 'contra')
  if (!account.bank && !account.cash && account.kind !== person && account.kind !== 'liability' && account.kind !== 'asset') throw new AppError(person === 'supplier' ? 'Bezahlt wird aus Kasse, Bank oder über einen Lieferanten.' : 'Das Geld kommt in Kasse, Bank oder über einen Kunden.', 'contra')
}

const nextNumber = (db: Db, clientId: number, day: string): string => {
  const start = `DB-${yearOf(day)}-`
  const last = db.value<number>('SELECT MAX(CAST(substr(number, ?) AS INTEGER)) FROM marginItems WHERE clientId = ? AND number LIKE ?', [start.length + 1, clientId, `${start}%`]) ?? 0
  return `${start}${String(last + 1).padStart(4, '0')}`
}

const stocked = (db: Db, client: Client, item: Pick<Item, 'articleId' | 'number'>, date: string, kind: 'receipt' | 'delivery' | 'return' | 'correction', cost: number | null, userId: number | null) => {
  if (item.articleId) addMove(db, client.id, { articleId: item.articleId, date, kind, quantity: kind === 'receipt' || kind === 'return' ? 1 : -1, cost, text: item.number }, userId)
}

export function saveItem(db: Db, client: Client, i: ItemInput, id: number | undefined, userId: number | null): number {
  return db.tx(() => {
    checkItem(db, client, i)
    const number = i.number || (id ? getItem(db, client.id, id).number : nextNumber(db, client.id, i.boughtOn))
    if (db.value('SELECT 1 FROM marginItems WHERE clientId = ? AND number = ? AND id <> ?', [client.id, number, id ?? 0])) throw new AppError(`Die Nummer ${number} ist schon vergeben.`, 'number')
    const row = { ...i, number }
    if (!id) {
      const made = db.insert('marginItems', { ...row, clientId: client.id, createdAt: new Date().toISOString(), createdBy: userId })
      stocked(db, client, row, i.boughtOn, 'receipt', i.price, userId)
      settleGoods(db, client, [made], userId, 'filed')
      return made
    }
    const before = getItem(db, client.id, id)
    const sales = salesOf(db, client.id, id)
    if (sales.some((s) => s.docId) && (before.kind !== i.kind || before.lot !== Number(i.lot))) throw new AppError('Zu diesem Stück gibt es schon eine Rechnung. Art und Posten bleiben deshalb.', 'kind')
    if (sales.length && sales[0]!.date < i.boughtOn) throw new AppError(`Verkauft wurde schon am ${formatDate(sales[0]!.date)}. Der Ankauf kann nicht danach liegen.`, 'boughtOn')
    if (before.articleId !== i.articleId && sales.length) throw new AppError('Das Stück ist schon verkauft. Der Artikel im Lager bleibt deshalb.', 'articleId')
    if (before.articleId !== i.articleId || (i.articleId && (before.price !== i.price || before.boughtOn !== i.boughtOn))) {
      stocked(db, client, before, before.boughtOn, 'correction', null, userId)
      stocked(db, client, row, i.boughtOn, 'receipt', i.price, userId)
    }
    db.update('marginItems', id, row)
    settleGoods(db, client, [id], userId, 'filed')
    return id
  })
}

export function removeItem(db: Db, client: Client, id: number, userId: number | null): void {
  db.tx(() => {
    const item = getItem(db, client.id, id)
    if (salesOf(db, client.id, id).length) throw new AppError('Dieses Stück ist oder war verkauft und bleibt in den Aufzeichnungen.')
    if (db.value('SELECT 1 FROM salesLines WHERE marginItemId = ?', [id])) throw new AppError('Dieses Stück steht auf einem Angebot oder einer Rechnung.')
    // Without its row nothing is wanted any more; what is locked goes back with a counter entry.
    db.update('marginItems', id, { contra: null, price: 0, goneOn: null, goneWhy: null })
    settleGoods(db, client, [id], userId, 'filed')
    if (!item.goneOn) stocked(db, client, item, item.boughtOn, 'correction', null, userId)
    db.remove('marginItems', id)
  })
}

/** A sale without an invoice from here: cash register, another program, a contract. */
export function sell(db: Db, client: Client, i: z.infer<typeof zSale>, userId: number | null): number {
  return db.tx(() => {
    const item = getItem(db, client.id, i.itemId)
    checkContra(db, client, i.contra, 'customer')
    checkSale(db, client, item, i.date, i.rate)
    const id = db.insert('marginSales', { ...i, kind: 'sale', clientId: client.id, createdAt: new Date().toISOString(), createdBy: userId })
    if (!item.lot) stocked(db, client, item, i.date, 'delivery', null, userId)
    settleGoods(db, client, [item.id], userId)
    return id
  })
}
export function checkSale(db: Db, client: Client, item: Item, day: string, rate: number | null, exported = false): void {
  if (client.vatMethod === 'none') throw new AppError('Kleinunternehmer weisen keine Umsatzsteuer aus. Die Differenzbesteuerung ändert daran nichts (§ 19 UStG).')
  if (item.goneOn) throw new AppError(`${item.name} ist seit ${formatDate(item.goneOn)} nicht mehr da.`)
  if (day < item.boughtOn) throw new AppError(`Der Verkauf kann nicht vor dem Ankauf am ${formatDate(item.boughtOn)} liegen.`, 'date')
  const sold = openSale(salesOf(db, client.id, item.id))
  if (sold && !item.lot) throw new AppError(`${item.name} ist schon verkauft, am ${formatDate(sold.date)}.`)
  const reason = rate === null ? whyNot(client, item, day) : null
  if (reason) throw new AppError(`${reason} Verkaufen Sie das Stück mit Umsatzsteuer.`, 'rate')
  // An export stays exempt all the same, a delivery to another country of the EU does not (§ 25a Abs. 5 Satz 2 UStG).
  if (rate !== null && !exported && inTotal(marginSettings(client), item, yearOf(day))) throw new AppError('Mit der Gesamtdifferenz lässt sich auf die Differenzbesteuerung nicht verzichten (§ 25a Abs. 8 UStG).', 'rate')
}

/** The buyer brings the piece back, or the sale was entered by mistake. */
export function takeBack(db: Db, client: Client, saleId: number, date: string, userId: number | null): void {
  db.tx(() => {
    const sale = getSales(db, client.id, 'id = ?', [saleId])[0]
    if (!sale || sale.kind !== 'sale') throw new AppError('Diesen Verkauf gibt es nicht.')
    if (sale.docId) throw new AppError('Zu diesem Verkauf gibt es eine Rechnung. Bitte die Rechnung stornieren.')
    if (openSale(getSales(db, client.id, 'id = ? OR saleId = ?', [saleId, saleId])) === undefined) throw new AppError('Dieser Verkauf ist schon zurückgenommen.')
    if (date < sale.date) throw new AppError('Die Rückgabe kann nicht vor dem Verkauf liegen.', 'date')
    const item = getItem(db, client.id, sale.itemId)
    db.insert('marginSales', { clientId: client.id, itemId: item.id, kind: 'cancel', saleId, date, price: -sale.price, rate: sale.rate, buyer: sale.buyer, contra: sale.contra, doc1: sale.doc1, createdAt: new Date().toISOString(), createdBy: userId })
    if (!item.lot) stocked(db, client, item, date, 'return', null, userId)
    settleGoods(db, client, [item.id], userId)
  })
}

export function setGone(db: Db, client: Client, id: number, gone: { on: string; why: 'lost' | 'private' } | null, userId: number | null): void {
  db.tx(() => {
    const item = getItem(db, client.id, id)
    if (gone && openSale(salesOf(db, client.id, id)) && !item.lot) throw new AppError('Dieses Stück ist verkauft.')
    if (gone && gone.on < item.boughtOn) throw new AppError('Das liegt vor dem Ankauf.', 'on')
    if (Boolean(gone) === Boolean(item.goneOn)) throw new AppError(gone ? 'Dieses Stück ist schon ausgebucht.' : 'Dieses Stück ist da.')
    db.update('marginItems', id, { goneOn: gone?.on ?? null, goneWhy: gone?.why ?? null })
    if (gone) stocked(db, client, item, gone.on, 'correction', null, userId)
    else stocked(db, client, item, item.goneOn!, 'return', null, userId)
    settleGoods(db, client, [id], userId, 'filed')
  })
}

/** Sold with the usual tax from this year on although the total margin would hold; exports do not count. */
function waived(db: Db, clientId: number, s: MarginSettings, from: number): boolean {
  const sales = getSales(db, clientId)
  const items = new Map(getItems(db, clientId).map((i) => [i.id, i]))
  const exported = new Set(db.all<{ id: number }>("SELECT id FROM salesDocs WHERE clientId = ? AND taxCase = 'export'", [clientId]).map((d) => d.id))
  return sales.some((x) => x.kind === 'sale' && x.rate !== null && yearOf(x.date) >= from && !exported.has(x.docId ?? 0) && inTotal(s, items.get(x.itemId)!, yearOf(x.date)) && openSale(sales.filter((o) => o.id === x.id || o.saleId === x.id)))
}
/** A change of method is only possible with the start of a calendar year (Abschnitt 25a.1 Abs. 14 UStAE). */
export function setMethod(db: Db, client: Client, year: number, total: boolean, userId: number | null): void {
  const s = marginSettings(client)
  const next: MarginSettings = { ...s, total: { ...s.total, [year]: total } }
  if (!total && db.value("SELECT 1 FROM marginItems WHERE clientId = ? AND lot = 1 AND kind <> 'art' AND boughtOn >= ?", [client.id, `${year}-01-01`])) throw new AppError(`Seit ${year} gibt es Posten mit einem Gesamtpreis. Sie brauchen die Gesamtdifferenz.`)
  if (total && waived(db, client.id, next, year)) throw new AppError(`Seit ${year} wurden Stücke mit Umsatzsteuer verkauft. Mit der Gesamtdifferenz ist dieser Verzicht nicht möglich (§ 25a Abs. 8 UStG).`)
  if (totalIn(s, year) === total && s.total[year] === undefined) return
  saveSettings(db, client, next)
  settleGoods(db, { ...client, settings: db.value<string>('SELECT settings FROM clients WHERE id = ?', [client.id])! }, getItems(db, client.id).map((i) => i.id), userId)
}
const saveSettings = (db: Db, client: Client, s: MarginSettings) => saveClientSetting(db, client.id, 'margin', s)
/** The declaration binds for at least two calendar years (§ 25a Abs. 2 Satz 2 UStG). */
export function declare(db: Db, client: Client, kind: 'art' | 'collector', years: { from: number; until: number | null } | null): void {
  if (years?.until && years.until < years.from + 1) throw new AppError('Die Erklärung bindet für mindestens zwei Kalenderjahre (§ 25a Abs. 2 UStG).', 'until')
  const s = marginSettings(client)
  saveSettings(db, client, { ...s, declared: { ...s.declared, [kind]: years ?? undefined } })
}

export interface GoodsRow extends Pick<Item, 'id' | 'number' | 'name' | 'kind' | 'source' | 'boughtOn' | 'price' | 'seller' | 'goneOn' | 'goneWhy' | 'articleId' | 'note' | 'inputTax' | 'inputRate' | 'contra' | 'doc1' | 'documentId'> {
  lot: boolean
  flat: boolean
  state: 'stock' | 'sold' | 'gone'
  /** The scheme each sale went by. */
  deals: { saleId: number; docId: number | null; number: string | null; date: string; buyer: string | null; price: number; scheme: 'single' | 'total' | 'flat' | 'normal'; rate: number | null; margin: number | null; net: number | null; tax: number | null; cancelled: boolean }[]
}
const dealRow = (db: Db) => (d: Deal): GoodsRow['deals'][number] => {
  const cancelled = d.later.some((s) => s.kind === 'cancel')
  const base = { saleId: d.sale.id, docId: d.sale.docId, number: d.sale.docId ? db.value<string>('SELECT number FROM salesDocs WHERE id = ?', [d.sale.docId]) : d.sale.doc1, date: d.sale.date, buyer: d.sale.buyer, price: d.price, rate: d.sale.rate, cancelled }
  if (d.sale.rate !== null) return { ...base, scheme: 'normal', margin: null, ...splitGross(d.price, d.sale.rate) }
  if (d.total) return { ...base, scheme: 'total', margin: null, net: null, tax: null }
  const margin = marginOf(sum(d.steps.map((s) => s.amount)))
  return { ...base, scheme: d.flat ? 'flat' : 'single', margin: margin.gross, net: margin.net, tax: margin.tax }
}
export function goodsList(db: Db, client: Client, items = getItems(db, client.id)): GoodsRow[] {
  const deals = Map.groupBy(dealsOf(db, client, items), (d) => d.item.id)
  return items.map(({ clientId: _, ...i }) => {
    const own = (deals.get(i.id) ?? []).map(dealRow(db))
    return { ...i, lot: Boolean(i.lot), flat: Boolean(i.flat), deals: own, state: i.goneOn ? 'gone' : !i.lot && own.some((d) => !d.cancelled) ? 'sold' : 'stock' }
  })
}
export const kindLabel = (kind: GoodsKind): string => goodsKinds[kind].label
