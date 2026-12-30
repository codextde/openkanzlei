import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { qrSvg } from '../../../core/qr.ts'
import type { Db } from '../../db.ts'
import { AppError, client, type Client, zDate, zId } from '../../module.ts'
import { renderPdf } from '../../pdf.ts'
import { loadAssets } from './store.ts'
import type { Asset } from './types.ts'

export interface CountRow {
  id: number
  name: string
  date: string
  status: 'open' | 'closed'
  createdAt: string
  closedAt: string | null
}
export interface CountItem {
  assetId: number
  number: string
  name: string
  account: string
  /** Place in the register and the one found. */
  expected: string | null
  location: string | null
  condition: string | null
  note: string | null
  result: 'found' | 'missing' | null
  at: string | null
  by: string | null
}
const getCount = (db: Db, clientId: number, id: number): CountRow => {
  const row = db.one<CountRow>('SELECT id, name, date, status, createdAt, closedAt FROM assetCounts WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Inventur gibt es nicht.', undefined, 404)
  return row
}
const countable = (a: Asset, date: string) => a.type !== 'land' && a.type !== 'financial' && a.type !== 'goodwill' && a.type !== 'building' && a.type !== 'intangible' && a.acquired <= date && (!a.disposalDate || a.disposalDate > date)

export function countItems(db: Db, clientId: number, count: CountRow): CountItem[] {
  const seen = new Map(db.all<{ assetId: number; result: 'found' | 'missing'; location: string | null; condition: string | null; note: string | null; at: string; by: string | null }>('SELECT assetId, result, location, condition, note, at, (SELECT name FROM users u WHERE u.id = userId) AS "by" FROM assetCountItems WHERE countId = ? AND clientId = ?', [count.id, clientId]).map((r) => [r.assetId, r]))
  return loadAssets(db, clientId).filter((a) => countable(a, count.date)).map((a) => {
    const s = seen.get(a.id)
    return { assetId: a.id, number: a.number, name: a.name, account: a.account, expected: a.location, location: s?.location ?? null, condition: s?.condition ?? null, note: s?.note ?? null, result: s?.result ?? null, at: s?.at ?? null, by: s?.by ?? null }
  })
}

export const countsApi = {
  counts: client('rewe:read', {}, (c) =>
    c.db.all<CountRow>('SELECT id, name, date, status, createdAt, closedAt FROM assetCounts WHERE clientId = ? ORDER BY date DESC, id DESC', [c.clientId]).map((row) => {
      const items = countItems(c.db, c.clientId, row)
      return { ...row, total: items.length, found: items.filter((i) => i.result === 'found').length, missing: items.filter((i) => i.result === 'missing').length }
    })),
  count: client('rewe:read', { id: zId }, (c, i) => {
    const count = getCount(c.db, c.clientId, i.id)
    return { ...count, items: countItems(c.db, c.clientId, count) }
  }),
  startCount: client('rewe:write', { name: z.string().trim().min(2, 'Name fehlt').max(80), date: zDate }, (c, i) => {
    const id = c.db.insert('assetCounts', { clientId: c.clientId, name: i.name, date: i.date, createdAt: new Date().toISOString(), createdBy: c.user.id })
    c.audit('create', 'assetCount', id, i)
    return { id }
  }),
  /** One asset confirmed on the spot, by scanned or typed number. */
  confirmAsset: client('rewe:write', { countId: zId, number: z.string().trim().min(1).max(200), result: z.enum(['found', 'missing']).default('found'), location: z.string().trim().max(80).nullable().default(null), condition: z.string().trim().max(40).nullable().default(null), note: z.string().trim().max(400).nullable().default(null) }, (c, i) => {
    const count = getCount(c.db, c.clientId, i.countId)
    if (count.status !== 'open') throw new AppError('Diese Inventur ist abgeschlossen.')
    // A scanned label holds a link that ends with the number
    const number = i.number.match(/[?&]nr=([^&]+)/)?.[1] ?? i.number
    const asset = loadAssets(c.db, c.clientId).find((a) => a.number.toLowerCase() === decodeURIComponent(number).toLowerCase())
    if (!asset) throw new AppError(`Die Nummer ${number} steht nicht im Verzeichnis.`, 'number')
    if (!countable(asset, count.date)) throw new AppError(`${asset.number} ${asset.name} gehört zum ${formatDate(count.date)} nicht zum Bestand.`, 'number')
    c.db.run('INSERT INTO assetCountItems (countId, clientId, assetId, result, location, condition, note, at, userId) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET result = excluded.result, location = excluded.location, condition = excluded.condition, note = excluded.note, at = excluded.at, userId = excluded.userId',
      [count.id, c.clientId, asset.id, i.result, i.location ?? asset.location, i.condition ?? asset.condition, i.note, new Date().toISOString(), c.user.id])
    return { assetId: asset.id, number: asset.number, name: asset.name }
  }),
  clearConfirmation: client('rewe:write', { countId: zId, assetId: zId }, (c, i) => {
    if (getCount(c.db, c.clientId, i.countId).status !== 'open') throw new AppError('Diese Inventur ist abgeschlossen.')
    return c.db.run('DELETE FROM assetCountItems WHERE countId = ? AND clientId = ? AND assetId = ?', [i.countId, c.clientId, i.assetId]).changes > 0
  }),
  /** Closes the count and takes places and conditions over into the register. */
  closeCount: client('rewe:write', { id: zId }, (c, i) => {
    const count = getCount(c.db, c.clientId, i.id)
    if (count.status !== 'open') throw new AppError('Diese Inventur ist schon abgeschlossen.')
    const items = countItems(c.db, c.clientId, count)
    const open = items.filter((x) => !x.result).length
    if (open) throw new AppError(open === 1 ? 'Eine Anlage ist noch nicht geprüft.' : `${open} Anlagen sind noch nicht geprüft.`)
    for (const x of items) if (x.result === 'found') c.db.update('assets', x.assetId, { location: x.location, condition: x.condition, lastSeen: count.date })
    c.db.update('assetCounts', count.id, { status: 'closed', closedAt: new Date().toISOString(), closedBy: c.user.id })
    c.audit('close', 'assetCount', count.id, { found: items.filter((x) => x.result === 'found').length, missing: items.filter((x) => x.result === 'missing').length })
    return true
  }),
}

const mm = 72 / 25.4
/** Labels for sheets of 3 x 8 (70 x 36 mm), with a code that opens the asset on a phone. */
export function labelsPdf(c: Pick<Client, 'id' | 'name'>, assets: Asset[], origin: string): Promise<Uint8Array> {
  const label = (a: Asset): Content => ({
    margin: [4 * mm, 4 * mm, 3 * mm, 0],
    columns: [
      { svg: qrSvg(`${origin}/m/${c.id}/anlagen/inventur?nr=${encodeURIComponent(a.number)}`), width: 26 * mm, height: 26 * mm } as Content,
      { width: '*', margin: [2 * mm, 1.5 * mm, 0, 0], stack: [{ text: a.number, bold: true, fontSize: 13 }, { text: a.name.slice(0, 60), fontSize: 7.5, margin: [0, 1, 0, 3] }, { text: c.name.slice(0, 48), fontSize: 6, color: '#62646b' }, { text: a.serial ? `S/N ${a.serial}` : '', fontSize: 6, color: '#62646b' }] },
    ],
  })
  const rows = Array.from({ length: Math.ceil(assets.length / 3) }, (_, r) => Array.from({ length: 3 }, (__, k) => (assets[r * 3 + k] ? label(assets[r * 3 + k]!) : { text: '' })))
  const pages = Array.from({ length: Math.ceil(rows.length / 8) }, (_, p) => rows.slice(p * 8, p * 8 + 8))
  return renderPdf({
    pageMargins: [0, 4.5 * mm, 0, 0],
    info: { title: `Etiketten ${formatDate(today())}` },
    content: pages.map((body, p) => ({ table: { widths: [70 * mm, 70 * mm, 70 * mm], heights: 36 * mm, body: body as never }, layout: { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0 }, ...(p ? { pageBreak: 'before' as const } : {}) })),
  })
}
