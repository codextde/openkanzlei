import { today } from '../../../core/dates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { percentOf, sum } from '../../../core/money.ts'
import { type AdjustAsset, type Adjustment, adjustment, adjustPeriod, deductibleShare } from '../../../core/vat/adjust.ts'
import { parsePeriod, periodLabel, periodRange } from '../../../core/vat/periods.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { saveClientSetting } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { deleteEntry, getEntry, post } from '../ledger/service.ts'
import { annualOnly, vatRows, vatSettings } from './service.ts'

/** Input tax waiting to be split -> deductible account, expense account (§ 15 Abs. 4 UStG). */
const splitAccounts: Record<'skr03' | 'skr04', [waiting: string, deductible: string, expense: string][]> = {
  skr03: [['1560', '1570', '4300'], ['1561', '1571', '4301'], ['1562', '1572', '4300'], ['1563', '1574', '4306'], ['1564', '1568', '4300'], ['1565', '1575', '4300'], ['1566', '1576', '4306'], ['1567', '1578', '4300'], ['1569', '1577', '4306']],
  skr04: [['1410', '1400', '6860'], ['1411', '1401', '6865'], ['1412', '1402', '6860'], ['1413', '1404', '6871'], ['1414', '1403', '6860'], ['1415', '1405', '6860'], ['1416', '1406', '6871'], ['1417', '1408', '6860'], ['1418', '1409', '6860'], ['1419', '1407', '6871']],
}

export interface SplitRow {
  account: string
  name: string
  deductible: string
  expense: string
  /** Input tax of the year up to the period. */
  input: number
  /** Already moved with earlier runs. */
  done: { deducted: number; expensed: number }
  /** Still to move with the chosen share. */
  deduct: number
  expend: number
}
export interface SplitView {
  period: string
  share: number | null
  /** Share by turnover of the year so far. */
  suggested: { share: number; withDeduction: number; without: number }
  rows: SplitRow[]
}

export function splitView(db: Db, client: Client, period: string, share?: number): SplitView {
  const { year } = parsePeriod(period)
  const chart = getChart(db, client)
  const chosen = share ?? vatSettings(client).share[year] ?? null
  const to = periodRange(period).to
  const own = `vat:split:${year}:`
  const totals = new Map(
    db
      .all<{ account: string; input: number }>(
        `SELECT p.account, SUM(p.debit - p.credit) AS input FROM postings p JOIN entries e ON e.id = p.entryId
         WHERE p.clientId = $clientId AND p.date BETWEEN $from AND $to AND p.phase <> 'open' AND p.book IN ('all','hgb') AND (e.origin IS NULL OR e.origin NOT LIKE '${own}%') GROUP BY p.account`,
        { clientId: client.id, from: `${year}-01-01`, to },
      )
      .map((r) => [r.account, r.input]),
  )
  const moved = db.all<{ account: string; contra: string; amount: number }>("SELECT account, contra, SUM(CASE side WHEN 'S' THEN amount ELSE -amount END) AS amount FROM entries WHERE clientId = ? AND origin LIKE ? GROUP BY account, contra", [client.id, `${own}%`])
  const movedTo = (account: string, contra: string) => sum(moved.filter((m) => m.account === account && m.contra === contra).map((m) => m.amount))
  const rows = splitAccounts[chart.name].flatMap(([w, d, e]): SplitRow[] => {
    const [account, deductible, expense] = [w, d, e].map(chart.std) as [string, string, string]
    const input = totals.get(account) ?? 0
    const done = { deducted: movedTo(deductible, account), expensed: movedTo(expense, account) }
    if (input === 0 && done.deducted === 0 && done.expensed === 0) return []
    const wanted = percentOf(input, chosen ?? 100)
    return [{ account, name: chart.get(account)?.name ?? '', deductible, expense, input, done, deduct: wanted - done.deducted, expend: input - wanted - done.expensed }]
  })
  const codes = vatRows(db, client, `${year}-01-01`, to)
  const base = (free: boolean) => sum(codes.filter((r) => r.role === 'base' && r.code && ((r.code === 'SF' || r.code === 'KU') === free) && /^(UST|EUL|EUS|DREI$|DRITT|RC13BAUS|NSTB|OSS|SF|KU)/.test(r.code)).map((r) => r.base))
  const withDeduction = base(false)
  const without = base(true)
  return { period, share: chosen, suggested: { share: deductibleShare(withDeduction, without), withDeduction, without }, rows }
}

/** Books the split up to a period. The share counts for the whole year, so a new one also corrects the months before. */
export function bookSplit(db: Db, client: Client, period: string, share: number, userId: number | null): number {
  const { year } = parsePeriod(period)
  const view = splitView(db, client, period, share)
  const date = periodRange(period).to
  const line = (account: string, contra: string, amount: number): EntryInput[] =>
    amount === 0 ? [] : [{ date, amount: Math.abs(amount), side: amount > 0 ? 'S' : 'H', account, contra, taxKey: '40', text: `Vorsteueraufteilung ${share} % ${periodLabel(period)}`.slice(0, 60), origin: `vat:split:${year}:${period}` }]
  const inputs = view.rows.flatMap((r) => [...line(r.deductible, r.account, r.deduct), ...line(r.expense, r.account, r.expend)])
  if (inputs.length === 0) throw new AppError('Es gibt nichts aufzuteilen.')
  const settings = vatSettings(client)
  saveClientSetting(db, client.id, 'vat', { ...settings, share: { ...settings.share, [year]: share } })
  return post(db, client.id, inputs, { userId, origin: 'vat' }).length
}

export interface AssetRow {
  id: number
  name: string
  land: boolean
  start: string
  inputTax: number
  deducted: number
  note: string | null
  until: string
  years: { year: number; used: number; entryId: number | null; result: Adjustment }[]
}

const toAsset = (r: { land: number; start: string; inputTax: number; deducted: number }): AdjustAsset => ({ start: r.start, inputTax: r.inputTax, deducted: r.deducted, years: r.land ? 10 : 5 })

/** Assets whose input tax is watched, with the use of each year (§ 15a UStG). */
export function adjustAssets(db: Db, clientId: number): AssetRow[] {
  return db.all<{ id: number; name: string; land: number; start: string; inputTax: number; deducted: number; note: string | null }>('SELECT id, name, land, start, inputTax, deducted, note FROM vatAssets WHERE clientId = ? ORDER BY start, id', [clientId]).map((r) => {
    const asset = toAsset(r)
    const used = new Map(db.all<{ year: number; used: number; entryId: number | null }>('SELECT year, used, entryId FROM vatAssetYears WHERE assetId = ?', [r.id]).map((y) => [y.year, y]))
    const { from, to } = adjustPeriod(asset)
    const last = Math.min(Number(to.slice(0, 4)), Number(today().slice(0, 4)))
    const years = Array.from({ length: Math.max(0, last - Number(from.slice(0, 4)) + 1) }, (_, i) => Number(from.slice(0, 4)) + i)
      .map((year) => ({ year, used: used.get(year)?.used ?? r.deducted, entryId: used.get(year)?.entryId ?? null, result: adjustment(asset, year, used.get(year)?.used ?? r.deducted) }))
      .filter((y) => y.result.months > 0)
    return { ...r, land: Boolean(r.land), until: to, years }
  })
}

const findAsset = (db: Db, clientId: number, id: number): AssetRow => {
  const asset = adjustAssets(db, clientId).find((a) => a.id === id)
  if (!asset) throw new AppError('Dieses Wirtschaftsgut gibt es nicht.', undefined, 404)
  return asset
}

export function saveAsset(db: Db, clientId: number, input: { name: string; land: boolean; start: string; inputTax: number; deducted: number; note?: string | null }, id?: number): number {
  if (!id) return db.insert('vatAssets', { clientId, ...input, createdAt: new Date().toISOString() })
  if (findAsset(db, clientId, id).years.some((y) => y.entryId)) throw new AppError('Zu diesem Wirtschaftsgut ist schon eine Berichtigung gebucht. Bitte zuerst zurücknehmen.')
  db.update('vatAssets', id, input)
  return id
}
export function removeAsset(db: Db, clientId: number, id: number): void {
  if (findAsset(db, clientId, id).years.some((y) => y.entryId)) throw new AppError('Zu diesem Wirtschaftsgut ist schon eine Berichtigung gebucht. Bitte zuerst zurücknehmen.')
  db.remove('vatAssets', id)
}

export function setUse(db: Db, clientId: number, id: number, year: number, used: number): void {
  const row = findAsset(db, clientId, id).years.find((y) => y.year === year)
  if (!row) throw new AppError(`${year} liegt nicht im Berichtigungszeitraum.`)
  if (row.entryId) throw new AppError(`Die Berichtigung ${year} ist schon gebucht. Bitte zuerst zurücknehmen.`)
  db.run('INSERT INTO vatAssetYears (assetId, year, used) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET used = excluded.used', [id, year, used])
}

/** Books the correction of a year. Up to 6,000 euros it only goes into the annual return (§ 44 Abs. 3 UStDV). */
export function bookAdjustment(db: Db, client: Client, id: number, year: number, userId: number | null): number {
  const asset = findAsset(db, client.id, id)
  const row = asset.years.find((y) => y.year === year)
  if (!row?.result.amount) throw new AppError('In diesem Jahr ist nichts zu berichtigen.')
  if (row.entryId) throw new AppError('Diese Berichtigung ist schon gebucht.')
  const chart = getChart(db, client)
  const more = row.result.amount > 0
  const accounts = { skr03: { more: asset.land ? '1558' : '1556', back: asset.land ? '1559' : '1557', income: '2700', expense: '4900' }, skr04: { more: asset.land ? '1398' : '1396', back: asset.land ? '1399' : '1397', income: '4830', expense: '6300' } }[chart.name]
  const end = `${year}-12-31`
  const [entryId] = post(db, client.id, [{ date: end < today() || !row.result.advance ? end : today(), amount: Math.abs(row.result.amount), side: more ? 'S' : 'H', account: chart.std(more ? accounts.more : accounts.back), contra: chart.std(more ? accounts.income : accounts.expense), taxKey: '40', text: `§ 15a UStG ${asset.name}`.slice(0, 60), origin: `${row.result.advance ? 'vat:15a:advance:' : annualOnly}${id}:${year}` }], { userId, origin: 'vat' })
  db.run('INSERT INTO vatAssetYears (assetId, year, used, entryId) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET entryId = excluded.entryId', [id, year, row.used, entryId!])
  return entryId!
}

export function undoAdjustment(db: Db, client: Client, id: number, year: number, userId: number | null): void {
  const row = findAsset(db, client.id, id).years.find((y) => y.year === year)
  if (!row?.entryId) throw new AppError('Hier ist nichts gebucht.')
  const entry = getEntry(db, client.id, row.entryId)
  db.run('UPDATE vatAssetYears SET entryId = NULL WHERE assetId = ? AND year = ?', [id, year])
  if (entry.journalNo === null) deleteEntry(db, client.id, entry.id, userId)
  // Same origin as the entry it takes back, so that both count for the same return.
  else post(db, client.id, [{ date: entry.date, amount: entry.amount, side: entry.side, account: entry.account, contra: entry.contra, taxKey: '40', text: `Storno ${entry.text ?? ''}`.slice(0, 60), origin: entry.origin, reversal: true }], { userId, origin: 'vat' })
}
