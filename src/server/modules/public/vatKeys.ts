import { z } from 'zod'
import { year as yearOf } from '../../../core/dates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { type Cents, percentOf } from '../../../core/money.ts'
import { isA } from '../../../core/public/accounts.ts'
import { isSales, type KeyBasis, keyBases, leastUse, shareOf, type TownVat, taxed } from '../../../core/public/vat.ts'
import { AppError, zId } from '../../module.ts'
import { post } from '../ledger/service.ts'
import { annualOnly } from '../vat/service.ts'
import { saveAsset } from '../vat/split.ts'
import { body, type Books, products, requireProduct } from './base.ts'
import { requireYear } from './statements.ts'
import { vatPlaces } from './vatAccounts.ts'

export interface VatKey {
  id: number
  product: string
  year: number
  basis: KeyBasis
  share: number
  /** What the share was counted from. */
  used: number | null
  total: number | null
  /** Known after the end of the year; replaces the first share for the whole year. */
  final: number | null
  note: string | null
}
const keys = (b: Books): VatKey[] => b.db.all<VatKey>('SELECT * FROM publicVatKeys WHERE clientId = ? ORDER BY product, year', [b.clientId])
/** The key of a year; until it is set the final one of the year before goes on. */
const keyFor = (list: VatKey[], product: string, year: number): VatKey | undefined => list.filter((k) => k.product === product && k.year <= year).at(-1)
const shareIn = (key: VatKey, year: number): number => (key.year === year ? key.share : (key.final ?? key.share))
const useful = (b: Books, account: string, share: number): number => (share < leastUse && isA(b.profile, 'asset', account) ? 0 : share)

interface Priced {
  direction: 'in' | 'out'
  vat: TownVat | null
  amount: Cents
  product: string
  account: string
  date: string
}
/** VAT of an order: the share that is deductible today and what the budget has to bear. */
export function priceOf(b: Books, o: Priced): { vat: TownVat | null; share: number | null; cost: Cents | null } {
  if (!o.vat) return { vat: null, share: null, cost: null }
  if (!vatPlaces(b)) throw new AppError('Bitte richten Sie zuerst unter Gemeinde, Umsatzsteuer die Umsatzsteuer der Gemeinde ein.', 'vat')
  if (isSales(o.vat) !== (o.direction === 'in')) throw new AppError('Diese Umsatzsteuer passt nicht zur Richtung der Anordnung.', 'vat')
  if (!isA(b.profile, o.direction === 'in' ? 'income' : 'expense', o.account) && !isA(b.profile, 'asset', o.account)) throw new AppError('Umsatzsteuer gibt es nur auf Erträge, Aufwendungen und Anlagen. Zuwendungen und Kredite tragen keine.', 'vat')
  if (isSales(o.vat)) return { vat: o.vat, share: null, cost: taxed(o.vat, o.amount).cost }
  const y = yearOf(o.date)
  const key = keyFor(keys(b), o.product, y)
  if (!key) throw new AppError(`Für das Produkt ${o.product} steht noch nicht fest, wie viel Vorsteuer abziehbar ist. Tragen Sie den Schlüssel unter Gemeinde, Umsatzsteuer ein.`, 'product')
  const share = useful(b, o.account, shareIn(key, y))
  return { vat: o.vat, share, cost: taxed(o.vat, o.amount, share).cost }
}

/** Input tax of a year by product and account, as the orders have brought it into the books. */
const inputTax = (b: Books, year: number) =>
  b.db.all<{ product: string; account: string; whole: Cents; deducted: Cents }>("SELECT product, account, SUM(whole) AS whole, SUM(deducted) AS deducted FROM publicItems WHERE clientId = ? AND direction = 'out' AND cancelled = 0 AND whole <> 0 AND substr(date, 1, 4) = ? GROUP BY product, account", [b.clientId, String(year)])
const originOf = (year: number, product: string, account: string) => `${annualOnly}key:${year}:${product}:${account}`
/** What the final key changes, less what is booked already. */
function corrections(b: Books, year: number) {
  const list = keys(b)
  return inputTax(b, year).flatMap((r) => {
    const key = list.find((k) => k.product === r.product && k.year === year)
    if (!key || key.final === null) return []
    const booked = b.db.value<number>("SELECT SUM(CASE WHEN (side = 'S') = (reversal = 0) THEN amount ELSE -amount END) FROM entries WHERE clientId = ? AND origin = ?", [b.clientId, originOf(year, r.product, r.account)]) ?? 0
    const right = percentOf(r.whole, useful(b, r.account, key.final))
    return [{ ...r, right, booked, amount: right - r.deducted - booked }]
  })
}
/** The final key replaces the first one for all input tax of the year; the difference goes into the annual return (§ 15 Abs. 4 and § 16 Abs. 2 UStG). */
export function bookFinal(b: Books, year: number): Cents {
  const { input, cost } = vatPlaces(b)!
  const fy = requireYear(b, year)
  const rows = corrections(b, year).filter((r) => r.amount)
  // Later corrections of what an asset cost are income or expense at once (§ 9b Abs. 2 EStG).
  const entries = rows.map((r): EntryInput => ({ date: fy.end, amount: Math.abs(r.amount), side: r.amount > 0 ? 'S' : 'H', account: input, contra: isA(b.profile, 'asset', r.account) ? cost : r.account, cost1: r.product, text: `Vorsteuer ${year}, endgültiger Schlüssel ${r.product}`, origin: originOf(year, r.product, r.account) }))
  if (entries.length) post(b.db, b.clientId, entries, { userId: b.userId, origin: 'vat' })
  return rows.reduce((n, r) => n + r.amount, 0)
}

export function keyView(b: Books, year: number) {
  const list = keys(b)
  const tax = inputTax(b, year)
  const fixes = corrections(b, year)
  const sum = (rows: { product: string }[], product: string, pick: (r: never) => Cents) => rows.filter((r) => r.product === product).reduce((n, r) => n + pick(r as never), 0)
  return products(b).flatMap((p) => {
    const key = keyFor(list, p.nr, year)
    const whole = sum(tax, p.nr, (r: (typeof tax)[number]) => r.whole)
    if (!key && !whole) return []
    const own = key?.year === year ? key : null
    return [{
      product: p.nr, name: p.name, whole, deducted: sum(tax, p.nr, (r: (typeof tax)[number]) => r.deducted), share: key ? shareIn(key, year) : null, from: key?.year ?? null,
      basis: key?.basis ?? null, used: own?.used ?? null, total: own?.total ?? null, final: own?.final ?? null, note: key?.note ?? null, id: own?.id ?? null,
      correction: sum(fixes, p.nr, (r: (typeof fixes)[number]) => r.amount), corrected: sum(fixes, p.nr, (r: (typeof fixes)[number]) => r.booked),
    }]
  })
}
/** Bought for more than 1.000 € of input tax: a change of use in later years corrects the deduction (§ 15a UStG, § 44 Abs. 1 UStDV). */
export const longUse = (b: Books) =>
  b.db.all<{ id: number; date: string; text: string; account: string; product: string; whole: Cents; deducted: Cents }>("SELECT id, date, text, account, product, whole, deducted FROM publicItems WHERE clientId = ? AND direction = 'out' AND cancelled = 0 AND whole > 100000 ORDER BY date", [b.clientId])
    .filter((i) => isA(b.profile, 'asset', i.account) && !b.db.value('SELECT 1 FROM vatAssets WHERE clientId = ? AND publicItemId = ?', [b.clientId, i.id]))

export const vatKeysApi = {
  saveVatKey: body('rewe:write', { product: z.string(), year: z.number().int().min(2000).max(2100), basis: z.enum(Object.keys(keyBases) as [KeyBasis]), share: z.number().min(0).max(100).nullable(), used: z.number().min(0).nullable().default(null), total: z.number().min(0).nullable().default(null), final: z.number().min(0).max(100).nullable().default(null), note: z.string().trim().max(500).nullable().default(null) }, (c, i) => {
    requireProduct(c, i.product)
    const share = i.basis === 'full' ? 100 : i.basis === 'none' ? 0 : i.used !== null && i.total !== null ? shareOf(i.used, i.total) : i.share
    if (share === null) throw new AppError('Bitte geben Sie den Anteil an oder beide Werte, aus denen er folgt.', 'share')
    if (i.basis === 'turnover' && (i.note ?? '').length < 10) throw new AppError('Nach dem Umsatz dürfen Sie nur aufteilen, wenn nichts Genaueres möglich ist (§ 15 Abs. 4 Satz 3 UStG). Bitte halten Sie fest, warum.', 'note')
    c.db.run('INSERT INTO publicVatKeys (clientId, product, year, basis, share, used, total, final, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET basis = excluded.basis, share = excluded.share, used = excluded.used, total = excluded.total, final = excluded.final, note = excluded.note', [c.clientId, i.product, i.year, i.basis, share, i.used, i.total, i.final, i.note])
    c.audit('update', 'publicVatKey', null, i)
    return { share }
  }),
  bookFinalKeys: body('rewe:write', { year: z.number().int() }, (c, i) => {
    if (!vatPlaces(c)) throw new AppError('Die Umsatzsteuer ist noch nicht eingerichtet.')
    const amount = c.db.tx(() => bookFinal(c, i.year))
    c.audit('book', 'publicVatKey', null, { ...i, amount })
    return { amount }
  }),
  watchAsset: body('rewe:write', { id: zId, land: z.boolean() }, (c, i) => {
    const item = longUse(c).find((x) => x.id === i.id)
    if (!item) throw new AppError('Dieses Wirtschaftsgut wird schon überwacht.')
    const id = saveAsset(c.db, c.clientId, { name: item.text.slice(0, 120), land: i.land, start: item.date, inputTax: item.whole, deducted: Math.round((item.deducted / item.whole) * 10_000) / 100 })
    c.db.update('vatAssets', id, { publicItemId: item.id })
    c.audit('create', 'vatAsset', id, i)
    return { id }
  }),
}
