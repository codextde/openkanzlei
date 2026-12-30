import type { Method, SpecialDepreciation } from '../../../core/assets/depreciation.ts'
import { getChart } from '../ledger/chart.ts'
import type { Report, ReportColumn, ReportScope } from './reports.ts'
import { loadReserves } from './reserves.ts'
import { loadTracks } from './spiegel.ts'
import { mainBook } from './types.ts'
import { accountAt, flowBetween, type Track, valueAt } from './valuation.ts'

const methodLaws: Partial<Record<Method['kind'], string>> = {
  declining: '§ 7 Abs. 2 EStG', immediate: '§ 6 Abs. 2 EStG', pool: '§ 6 Abs. 2a EStG', digital: 'BMF 22.02.2022', electricCar: '§ 7 Abs. 2a EStG', buildingDeclining: '§ 7 Abs. 5a EStG',
}
const specialLaws: Record<SpecialDepreciation['kind'], string> = { sme: '§ 7g Abs. 5 EStG', rentalHousing: '§ 7b EStG', other: 'Sonderabschreibung' }

/** Provisions behind the tax plan of an asset. */
function lawsOf(t: Track, reserveLaws: Map<number, string>): string[] {
  const { method, special, reduction } = t.plan
  return [...new Set([
    method.kind === 'monument' ? `§ ${method.law} EStG` : methodLaws[method.kind],
    special && specialLaws[special.kind],
    reduction ? '§ 7g Abs. 2 Satz 3 EStG' : undefined,
    ...t.asset.events.map((e) => (e.data.reserveId ? reserveLaws.get(e.data.reserveId) : e.type === 'value' && e.data.books?.join() === 'tax' ? '§ 6 Abs. 1 Nr. 1 Satz 2 EStG' : undefined)),
  ].filter((law): law is string => Boolean(law)))]
}

/** Register of assets that stand in the tax books with another value than in the commercial ones (§ 5 Abs. 1 Satz 2, 3 EStG). */
export function electionsReport({ db, client, fy }: ReportScope): Report {
  const both = mainBook(client) === 'hgb'
  const chart = getChart(db, client)
  const reserveLaws = new Map(loadReserves(db, client).map((r) => [r.id, r.law]))
  const hgb = new Map(loadTracks(db, client.id, 'hgb').map((t) => [t.asset.id, t]))
  const columns: ReportColumn[] = [
    { label: 'Nr.' }, { label: 'Bezeichnung', wide: true }, { label: 'Angeschafft', type: 'date' }, { label: 'Vorschrift', wide: true }, { label: 'AK/HK', type: 'money' }, { label: 'Minderung', type: 'money' }, { label: 'AfA bisher', type: 'money' }, { label: `AfA ${fy.name}`, type: 'money' }, { label: 'Buchwert Steuer', type: 'money' },
    ...(both ? [{ label: 'Buchwert HGB', type: 'money' as const }] : []),
  ]
  const rows = loadTracks(db, client.id, 'tax').filter((t) => t.asset.acquired <= fy.end && !(t.asset.disposalDate && t.asset.disposalDate < fy.start)).flatMap((t) => {
    const laws = lawsOf(t, reserveLaws)
    const other = hgb.get(t.asset.id)!
    const year = flowBetween(t, fy.start, fy.end)
    const all = flowBetween(t, '0000-01', fy.end)
    const base = flowBetween(other, '0000-01', fy.end)
    const written = (f: typeof all) => f.plan + f.special + f.down - f.up
    const cuts = t.moves.filter((m) => m.date <= fy.end && m.reduction).reduce((n, m) => n - m.amount, 0) - t.asset.events.filter((e) => e.data.reserveId && e.date <= fy.end).reduce((n, e) => n + e.amount, 0)
    if (!laws.length || (both && written(all) === written(base) && !cuts)) return []
    const cost = t.moves.filter((m) => m.date <= fy.end).reduce((n, m) => n + m.amount, 0) + cuts
    return [{ account: accountAt(t.asset, fy.end, true), cells: [t.asset.number, t.asset.name, t.asset.acquired, laws.join(', '), cost, cuts, written(all) - written(year), written(year), valueAt(t, fy.end), ...(both ? [valueAt(other, fy.end)] : [])] }]
  })
  const accounts = [...new Set(rows.map((r) => r.account))].sort()
  return {
    title: 'Verzeichnis steuerlicher Wahlrechte', subtitle: `§ 5 Abs. 1 Satz 2 EStG · Wirtschaftsjahr ${fy.name}`, columns,
    rows: accounts.flatMap((account): Report['rows'] => [{ level: 'head', cells: [`${account} ${chart.get(account)?.name ?? ''}`] }, ...rows.filter((r) => r.account === account).map(({ cells }) => ({ cells }))]),
    notes: ['Tag der Anschaffung, Kosten, Vorschrift und Abschreibungen, wie § 5 Abs. 1 Satz 3 EStG sie verlangt.'],
  }
}
