import { type RevaluationEffect, revaluationEffects } from '../../../core/assets/components.ts'
import { leaseEnd, rightOfUseMonths } from '../../../core/assets/leasing.ts'
import { debtAt, loanPlan } from '../../../core/assets/loan.ts'
import { type Cents, formatEuro, percentOf, round, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { familyOf } from './accounts.ts'
import { type Lease, leaseExpense, loadLeases, prepaidRest } from './leases.ts'
import { loadLoans } from './loans.ts'
import { trackOptions } from './register.ts'
import { netProceeds, type Report, type ReportColumn } from './reports.ts'
import { assetSettings, loadAssets } from './store.ts'
import type { Asset } from './types.ts'
import { flowBetween, methodOf, type Track, trackOf, type TrackOptions, valueAt, valueOut } from './valuation.ts'

/** Changes of value under IFRS in order, with what went to equity and what to profit or loss. */
export function revaluations(asset: Asset, options: TrackOptions): ({ date: string } & RevaluationEffect)[] {
  const values = asset.events.filter((e) => e.type === 'value' && (!e.data.books || e.data.books.includes('ifrs')))
  const rest = asset.events.filter((e) => !values.includes(e))
  const steps = values.map((e, n): [Cents, Cents] => {
    const at = (count: number) => valueAt(trackOf({ ...asset, disposalDate: null, events: [...rest, ...values.slice(0, count)] }, 'ifrs', options), e.date)
    return [at(n), at(n + 1)]
  })
  return revaluationEffects(steps).map((effect, n) => ({ ...effect, date: values[n]!.date }))
}

const columns: ReportColumn[] = [
  { label: 'Nr.' }, { label: 'Bezeichnung', wide: true }, { label: 'HGB', type: 'money' }, { label: 'Steuer', type: 'money' }, { label: 'IFRS', type: 'money' }, { label: 'IFRS − HGB', type: 'money' }, { label: 'IFRS − Steuer', type: 'money' },
  { label: 'Aufwand HGB', type: 'money' }, { label: 'Aufwand IFRS', type: 'money' }, { label: 'Direkt im Eigenkapital', type: 'money' },
]
type Row = Report['rows'][number]
const line = (number: string, name: string, hgb: Cents, tax: Cents, ifrs: Cents, expense: [hgb: Cents, ifrs: Cents] = [0, 0], equity: Cents = 0): Row => ({ cells: [number, name, hgb, tax, ifrs, ifrs - hgb, ifrs - tax, ...expense, equity] })
const total = (label: string, rows: Row[], level: 'sum' | 'total'): Row => ({ level, cells: columns.map((c, i) => (i === 0 ? null : i === 1 ? label : sum(rows.map((r) => Number(r.cells[i]))))) })

/** Depreciation, value changes and the result of a disposal. */
function expenseOf(t: Track, fy: FiscalYear): Cents {
  const { plan, special, down, up } = flowBetween(t, fy.start, fy.end)
  const left = t.asset.disposalDate !== null && t.asset.disposalDate >= fy.start && t.asset.disposalDate <= fy.end
  return plan + special + down - up + (left ? (methodOf(t.asset, t.book) === 'pool' ? 0 : valueOut(t)) - netProceeds(t) : 0)
}

function leaseLines(db: Db, client: Client, fy: FiscalYear, options: TrackOptions, lease: Lease, card: Asset | undefined): Row[] {
  const months = rightOfUseMonths(lease, lease.rate!)
  const inYear = months.filter((m) => m.month >= fy.start.slice(0, 7) && m.month <= fy.end.slice(0, 7))
  const end = months.findLast((m) => m.month <= fy.end.slice(0, 7))!
  const over = leaseEnd(lease) <= fy.end
  const loan = lease.loanId ? loadLoans(db, client.id).find((l) => l.id === lease.loanId) : undefined
  const plan = loan ? loanPlan(loan.terms) : []
  const debt = loan ? debtAt(loan.terms, plan, fy.end) : 0
  const interest = sum(plan.filter((r) => r.date >= fy.start && r.date <= fy.end).map((r) => r.interest))
  const [hgb, tax] = card ? (['hgb', 'tax'] as const).map((book) => trackOf(card, book, options)) : []
  const cost = hgb ? expenseOf(hgb, fy) + interest : leaseExpense(lease, 'hgb', fy)
  const prepaid = prepaidRest(lease, 'hgb', fy.end)
  return [
    line(card?.number ?? '', `Nutzungsrecht ${lease.name}`, hgb ? valueAt(hgb, fy.end) : prepaid, tax ? valueAt(tax, fy.end) : prepaid, over ? 0 : end.asset, [cost, sum(inYear.map((m) => m.depreciation)) + round(sum(inYear.map((m) => m.interest)))]),
    line('', `Leasingverbindlichkeit ${lease.name}`, -debt || 0, -debt || 0, over ? 0 : -round(end.liability)),
  ]
}

const groups = { intangible: 'Immaterielle Vermögenswerte', tangible: 'Sachanlagen', financial: 'Finanzanlagen' } as const

/** Fixed assets and leases under commercial law, tax law and IFRS side by side. */
export function ifrsReport({ db, client, fy }: { db: Db; client: Client; fy: FiscalYear }): Report {
  const chart = getChart(db, client)
  const options = trackOptions(db, client)
  const assets = loadAssets(db, client.id)
  const leases = loadLeases(db, client.id).filter((l) => l.start <= fy.end && leaseEnd(l) >= fy.start && !l.terms.ifrsExempt)
  const leased = new Set(loadLeases(db, client.id).filter((l) => l.rate !== null && !l.terms.ifrsExempt).map((l) => l.assetId))
  let surplus = 0
  const own = assets.filter((a) => a.acquired <= fy.end && !leased.has(a.id) && !(a.disposalDate && a.disposalDate < fy.start)).flatMap((a) => {
    const [hgb, tax, ifrs] = (['hgb', 'tax', 'ifrs'] as const).map((book) => trackOf(a, book, options)) as [Track, Track, Track]
    const effects = revaluations(a, options)
    const equity = sum(effects.filter((e) => e.date >= fy.start && e.date <= fy.end).map((e) => e.equity))
    if (!a.disposalDate || a.disposalDate > fy.end) surplus += effects.findLast((e) => e.date <= fy.end)?.surplus ?? 0
    const row = line(a.number, a.name, valueAt(hgb, fy.end), valueAt(tax, fy.end), valueAt(ifrs, fy.end), [expenseOf(hgb, fy), expenseOf(ifrs, fy) + equity], equity)
    return row.cells.slice(2).some(Boolean) ? [{ family: familyOf(chart, a.account), row }] : []
  })
  const rows: Row[] = []
  const all: Row[] = []
  const section = (label: string, list: Row[]) => {
    if (!list.length) return
    rows.push({ level: 'head', cells: [label] }, ...list, total('Summe', list, 'sum'))
    all.push(...list)
  }
  for (const [family, label] of Object.entries(groups)) section(label, own.filter((o) => o.family === family).map((o) => o.row))
  section('Leasing nach IFRS 16', leases.filter((l) => l.rate !== null).flatMap((l) => leaseLines(db, client, fy, options, l, assets.find((a) => a.id === l.assetId))))
  if (all.length) rows.push(total('Gesamt', all, 'total'))
  const { ifrsTaxRate } = assetSettings(client)
  const deferred = percentOf(sum(all.map((r) => Number(r.cells[6]))), ifrsTaxRate)
  const missing = leases.filter((l) => l.rate === null).map((l) => l.name)
  return {
    title: 'Überleitung auf IFRS', subtitle: `Anlagen und Leasing zum Ende von ${fy.name}`, columns, rows,
    notes: [
      ...(deferred ? [`${deferred > 0 ? 'Passive' : 'Aktive'} latente Steuern bei ${ifrsTaxRate.toLocaleString('de-DE')} %: ${formatEuro(Math.abs(deferred))} auf den Unterschied zur Steuerbilanz (IAS 12.15, 12.24).`] : []),
      ...(surplus ? [`Neubewertungsrücklage am Ende des Jahres: ${formatEuro(surplus)} vor latenten Steuern. Beim Abgang geht sie ohne Wirkung auf das Ergebnis in die Gewinnrücklagen (IAS 16.41).`] : []),
      ...(missing.length ? [`Ohne Zinssatz nicht enthalten: ${missing.join(', ')}. Bitte im Leasingvertrag den Grenzfremdkapitalzinssatz eintragen (IFRS 16.26) oder die Befreiung wählen (IFRS 16.5).`] : []),
      ...(own.some((o) => o.family === 'financial') ? ['Finanzanlagen stehen mit dem Wert nach HGB, wenn kein eigener Plan hinterlegt ist. IFRS 9 ist hier nicht abgebildet.'] : []),
      'Aufwand umfasst Abschreibung, Wertänderungen, Leasingraten, Leasingzinsen und das Ergebnis aus Abgängen. IFRS-Werte stehen nur im Verzeichnis und werden nicht gebucht.',
    ],
  }
}
