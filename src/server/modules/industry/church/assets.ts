import { z } from 'zod'
import { type AssetKind, assetKinds, type AssetPart, assetParts, statement, type StatementAsset } from '../../../../core/industry/church/statement.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, zCents, zId } from '../../../module.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { previousYear } from '../../reports/data.ts'
import { requirePack } from '../store.ts'
import { booksAt } from './books.ts'
import { churchSettings } from './settings.ts'

interface AssetRow extends StatementAsset {
  id: number
  account: string | null
}

const kindOf = (place: string): AssetKind =>
  /A\.II\.1/.test(place) ? 'land' : /A\.III\.[13]$/.test(place) ? 'shares' : /A\.III\.5|B\.III/.test(place) ? 'securities' : /A\.III|B\.II/.test(place) ? 'loans' : /A\.II/.test(place) ? 'goods' : /B\.IV/.test(place) ? 'cash' : 'other'

/** Lines of a year; those with an account always show what the books say. */
export function assetView(db: Db, c: Client, fy: FiscalYear) {
  const books = booksAt(db, c, fy, fy.end)
  const balance = new Map(books.list.filter((b) => b.place.startsWith('aktiva')).map((b) => [b.account.nr, b]))
  const rows = db.all<AssetRow>('SELECT id, account, name, kind, part, book, market FROM churchAssets WHERE clientId = ? AND fiscalYearId = ?', [c.id, fy.id]).map((r) => (r.account ? { ...r, book: balance.get(r.account)?.amount ?? 0 } : r))
  const used = new Set(rows.map((r) => r.account))
  const open = [...balance.values()].filter((b) => !used.has(b.account.nr) && b.amount !== 0).map((b) => ({ account: b.account.nr, name: b.account.name, kind: kindOf(b.place), amount: b.amount }))
  return { ...statement(rows, books.debts), assetsInBooks: books.assets, open }
}

/** Fills the list from the balance sheet; how a line was sorted and named last year is kept. */
export function takeAssets(db: Db, c: Client, fy: FiscalYear): number {
  const last = previousYear(db, fy)
  const before = new Map(last ? db.all<AssetRow>('SELECT * FROM churchAssets WHERE clientId = ? AND fiscalYearId = ?', [c.id, last.id]).map((r) => [r.account ?? r.name, r]) : [])
  const { open } = assetView(db, c, fy)
  const { body } = churchSettings(db, c)
  const usual = (kind: AssetKind): AssetPart => (kind === 'cash' || kind === 'loans' || kind === 'other' ? (body === 'verbrauch' ? 'verbrauch' : 'sonstig') : 'grundstock')
  for (const o of open) {
    const known = before.get(o.account)
    db.insert('churchAssets', { clientId: c.id, fiscalYearId: fy.id, account: o.account, name: known?.name ?? o.name, kind: known?.kind ?? o.kind, part: known?.part ?? usual(o.kind), book: o.amount, market: o.kind === 'cash' ? o.amount : null })
  }
  return open.length
}

export const assetApi = {
  churchAssets: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    requirePack(c.db, c.clientId, 'church')
    return assetView(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId))
  }),
  churchTakeAssets: client('rewe:write', { fiscalYearId: zId }, (c, i) => {
    requirePack(c.db, c.clientId, 'church')
    const added = takeAssets(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId))
    c.audit('create', 'churchAssets', i.fiscalYearId, { added })
    return { added }
  }),
  churchSaveAsset: client(
    'rewe:write',
    { id: zId.optional(), fiscalYearId: zId, account: z.string().trim().regex(/^\d{4,8}$/).nullable(), name: z.string().trim().min(2).max(120), kind: z.enum(Object.keys(assetKinds) as [AssetKind]), part: z.enum(Object.keys(assetParts) as [AssetPart]), book: zCents, market: zCents.nonnegative().nullable() },
    (c, i) => {
      requirePack(c.db, c.clientId, 'church')
      const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
      const account = i.account ? getChart(c.db, c.client).get(i.account)?.nr : null
      if (i.account && !account) throw new AppError('Dieses Konto gibt es nicht.', 'account')
      if (i.id && !c.db.value('SELECT id FROM churchAssets WHERE id = ? AND clientId = ?', [i.id, c.clientId])) throw new AppError('Diese Zeile gibt es nicht.', undefined, 404)
      if (account && c.db.value('SELECT id FROM churchAssets WHERE fiscalYearId = ? AND account = ? AND id IS NOT ?', [fy.id, account, i.id ?? null])) throw new AppError('Dieses Konto steht schon in der Übersicht.', 'account')
      const row = { account, name: i.name, kind: i.kind, part: i.part, book: i.book, market: i.market }
      if (i.id) c.db.update('churchAssets', i.id, row)
      const id = i.id ?? c.db.insert('churchAssets', { clientId: c.clientId, fiscalYearId: fy.id, ...row })
      c.audit(i.id ? 'update' : 'create', 'churchAsset', id, row)
      return { id }
    },
  ),
  churchRemoveAsset: client('rewe:write', { id: zId }, (c, i) => {
    if (!c.db.run('DELETE FROM churchAssets WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes) throw new AppError('Diese Zeile gibt es nicht.', undefined, 404)
    c.audit('delete', 'churchAsset', i.id)
    return true
  }),
}
