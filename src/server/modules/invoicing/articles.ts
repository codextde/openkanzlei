import { z } from 'zod'
import { isUnit } from '../../../core/einvoice/units.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, zId } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'

export interface Article {
  id: number
  number: string
  name: string
  details: string | null
  category: string | null
  kind: 'product' | 'service'
  unit: string
  /** Cents, in the price basis of the settings (net or gross). */
  price: number
  cost: number | null
  rate: number
  account: string | null
  costCenter: string | null
  stock: number
  minStock: number | null
  supplierId: number | null
  active: number
  prices: { priceListId: number; minQuantity: number; price: number }[]
}
const text = (max: number) => z.string().trim().max(max).nullable().default(null)
export const zArticle = z.object({
  number: z.string().trim().max(40).default(''), name: z.string().trim().min(1, 'Bezeichnung fehlt').max(300), details: text(4000), category: text(60), kind: z.enum(['product', 'service']).default('product'),
  unit: z.string().refine(isUnit, 'Einheit').default('H87'), price: z.number().min(0).max(1e12).default(0), cost: z.number().min(0).max(1e12).nullable().default(null), rate: z.number().min(0).max(30).default(19), account: text(9), costCenter: text(36),
  stock: z.boolean().default(false), minStock: z.number().min(0).nullable().default(null), supplierId: zId.nullable().default(null), active: z.boolean().default(true),
  /** priceListId 0: scale prices for everybody. */
  prices: z.array(z.object({ priceListId: z.number().int().min(0), minQuantity: z.number().positive(), price: z.number().min(0) })).max(60).default([]),
})
export type ArticleInput = z.infer<typeof zArticle>

export function articles(db: Db, clientId: number, all = false): Article[] {
  const prices = Map.groupBy(db.all<{ articleId: number; priceListId: number; minQuantity: number; price: number }>('SELECT p.* FROM articlePrices p JOIN articles a ON a.id = p.articleId WHERE a.clientId = ? ORDER BY p.minQuantity', [clientId]), (p) => p.articleId)
  return db.all<Omit<Article, 'prices'>>('SELECT * FROM articles WHERE clientId = ? AND active >= ? ORDER BY number', [clientId, all ? 0 : 1]).map((a) => ({ ...a, prices: (prices.get(a.id) ?? []).map(({ articleId: _, ...p }) => p) }))
}

function nextArticleNumber(db: Db, clientId: number): string {
  return String(Math.max(1000, db.value<number>("SELECT MAX(CAST(number AS INTEGER)) FROM articles WHERE clientId = ? AND number GLOB '[0-9]*' AND length(number) < 9", [clientId]) ?? 1000) + 1)
}

export function saveArticle(db: Db, client: Client, input: ArticleInput, id?: number): number {
  const { prices, ...row } = input
  row.number ||= nextArticleNumber(db, client.id)
  if (db.value('SELECT id FROM articles WHERE clientId = ? AND number = ? AND id IS NOT ?', [client.id, row.number, id ?? null])) throw new AppError(`Die Artikelnummer ${row.number} ist schon vergeben.`, 'number')
  if (row.account && getChart(db, client).get(row.account)?.kind !== 'revenue') throw new AppError(`${row.account} ist kein Erlöskonto.`, 'account')
  if (row.supplierId && !db.value("SELECT id FROM partners WHERE id = ? AND clientId = ? AND kind = 'supplier'", [row.supplierId, client.id])) throw new AppError('Diesen Lieferanten gibt es nicht.', 'supplierId')
  if (row.kind === 'service') row.stock = false
  if (id) {
    if (!db.value('SELECT id FROM articles WHERE id = ? AND clientId = ?', [id, client.id])) throw new AppError('Diesen Artikel gibt es nicht.')
    db.update('articles', id, row)
    db.run('DELETE FROM articlePrices WHERE articleId = ?', [id])
  } else id = db.insert('articles', { ...row, clientId: client.id, createdAt: new Date().toISOString() })
  for (const p of prices) {
    if (p.priceListId && !db.value('SELECT id FROM priceLists WHERE id = ? AND clientId = ?', [p.priceListId, client.id])) throw new AppError('Diese Preisliste gibt es nicht.')
    db.run('INSERT OR REPLACE INTO articlePrices VALUES (?, ?, ?, ?)', [id, p.priceListId, p.minQuantity, p.price])
  }
  return id
}

export function removeArticle(db: Db, clientId: number, id: number): 'removed' | 'archived' {
  if (!db.value('SELECT id FROM articles WHERE id = ? AND clientId = ?', [id, clientId])) throw new AppError('Diesen Artikel gibt es nicht.')
  if (db.value('SELECT 1 FROM salesLines WHERE articleId = ? UNION SELECT 1 FROM stockMoves WHERE articleId = ? UNION SELECT 1 FROM salesTimes WHERE articleId = ? LIMIT 1', [id, id, id])) {
    db.update('articles', id, { active: 0 })
    return 'archived'
  }
  db.remove('articles', id)
  return 'removed'
}
