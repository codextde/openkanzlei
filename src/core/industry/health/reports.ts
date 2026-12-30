import skr03 from '../../../data/skr03.json' with { type: 'json' }
import skr04 from '../../../data/skr04.json' with { type: 'json' }
import type { ChartName } from '../../ledger/types.ts'
import type { CustomColumn, CustomDefinition, CustomRow } from '../../reports/custom.ts'
import type { ReportAccount } from '../../reports/statements.ts'
import { healthAccounts, healthNr, kindsByAccount, pbvByAccount } from './accounts.ts'
import { type IncomeKindId, incomeKinds } from './kinds.ts'
import { pbvRow, pbvRows } from './pbv.ts'

const charts = { skr03, skr04 } as unknown as Record<ChartName, ReportAccount[]>

/** Account ranges per key: neighbours with the same key become "4200-4290", a change of the first digit starts a new range. */
export function rangesBy(chart: ChartName, keyOf: (a: ReportAccount) => string | null): Map<string, string> {
  const mine = healthAccounts(chart).map((a): ReportAccount => ({ ...charts[chart].find((x) => x.nr === a.like)!, ...a.props, nr: a.nr, name: a.name }))
  const all = [...charts[chart], ...mine].sort((a, b) => a.nr.localeCompare(b.nr))
  const found = new Map<string, [string, string][]>()
  let last: { key: string | null; first: string } | null = null
  for (const a of all) {
    const key = keyOf(a)
    if (key) {
      const list = found.get(key) ?? found.set(key, []).get(key)!
      if (last && last.key === key && last.first === a.nr[0]) list.at(-1)![1] = a.nr
      else list.push([a.nr, a.nr])
    }
    last = { key, first: a.nr[0]! }
  }
  return new Map([...found].map(([key, list]) => [key, list.map(([from, to]) => (from === to ? from : `${from}-${to}`)).join(', ')]))
}
const accounts = (id: string, label: string, ranges: string | undefined, side: 'S' | 'H'): CustomRow[] => (ranges ? [{ id, kind: 'accounts', label, ranges, side }] : [])
const total = (id: string, label: string, parts: [string, 1 | -1][]): CustomRow => ({ id, kind: 'sum', label, parts: parts.map(([row, sign]) => ({ row, sign })) })
const present = (rows: CustomRow[], parts: [string, 1 | -1][]) => parts.filter(([id]) => rows.some((r) => r.id === id))
const running: CustomColumn[] = [{ id: 'm', kind: 'month' }, { id: 'y', kind: 'year' }, { id: 'l', kind: 'yearLastYear' }, { id: 'd', kind: 'difference' }]

/** P&L after annex 2 of the PBV as an own report; the balance sheet has a view of its own because balances can change sides. */
export function pbvProfit(chart: ChartName): CustomDefinition {
  const own = pbvByAccount(chart)
  const ranges = rangesBy(chart, (a) => (a.hgb?.startsWith('guv.') ? pbvRow(a, a.hgb, own) : null))
  const rows: CustomRow[] = []
  let start = 0
  for (const r of pbvRows.profit) {
    if (r.from) {
      const signed = pbvRows.profit.slice(r.from === 'g1' ? 0 : start, pbvRows.profit.indexOf(r)).flatMap((x): [string, 1 | -1][] => (x.sign ? [[x.id, x.sign]] : []))
      rows.push(total(r.id, r.label, present(rows, signed)))
      start = pbvRows.profit.indexOf(r) + 1
    } else rows.push(...accounts(r.id, `${r.no} ${r.label}`, ranges.get(r.id), r.sign === 1 ? 'H' : 'S'))
  }
  return { rows, columns: running }
}

const costLabels: [string, string][] = [['personal', 'Personal'], ['raum', 'Räume'], ['versicherung', 'Versicherungen und Beiträge'], ['kfz', 'Fahrzeuge'], ['werbung_reise', 'Werbung und Reisen'], ['reparatur', 'Wartung und Reparatur'], ['abschreibung', 'Abschreibungen'], ['sonstige', 'Übrige Kosten']]
const costRows = (chart: ChartName) => {
  const ranges = rangesBy(chart, (a) => (a.kind === 'expense' ? (a.bwa ?? null) : null))
  return { rows: costLabels.flatMap(([id, label]) => accounts(id, label, ranges.get(id), 'S')), material: ranges.get('material') }
}
const share = (id: string, label: string, part: string, whole: string): CustomRow => ({ id, kind: 'percent', label, of: [part, whole] })

/** Income of a practice by payer, then the costs. Income on standard accounts stands in a line of its own. */
export function practiceReport(chart: ChartName): CustomDefinition {
  const kinds = kindsByAccount(chart)
  const income = rangesBy(chart, (a) => kinds.get(a.nr) ?? (a.kind === 'revenue' && a.bwa === 'umsatz' ? 'rest' : null))
  const earned = [...(Object.keys(incomeKinds) as IncomeKindId[]).flatMap((k) => accounts(k, incomeKinds[k].label, income.get(k), 'H')), ...accounts('rest', 'Auf Konten des Kontenrahmens', income.get('rest'), 'H')]
  const { rows: costs, material } = costRows(chart)
  return {
    columns: running,
    rows: [
      { id: 'h1', kind: 'heading', label: 'Einnahmen' }, ...earned, total('income', 'Einnahmen', earned.map((r) => [r.id, 1])),
      { id: 'h2', kind: 'heading', label: 'Ausgaben' }, ...accounts('material', 'Material und Labor', material, 'S'), ...costs, total('costs', 'Ausgaben', [['material', 1], ...costs.map((r): [string, 1] => [r.id, 1])]),
      total('result', 'Überschuss vor Zinsen und Steuern', [['income', 1], ['costs', -1]]), share('s1', 'Material und Labor in % der Einnahmen', 'material', 'income'), share('s2', 'Personal in % der Einnahmen', 'personal', 'income'), share('s3', 'Überschuss in % der Einnahmen', 'result', 'income'),
    ],
  }
}

/** Gross margin of a pharmacy by assortment. The discount of the health insurances belongs to the prescriptions. */
export function pharmacyReport(chart: ChartName): CustomDefinition {
  const at = (...n: number[]) => n.map((x) => healthNr(chart, x)).join(', ')
  const own = new Set(healthAccounts(chart).map((a) => a.nr))
  const rest = rangesBy(chart, (a) => (own.has(a.nr) ? null : a.kind === 'revenue' && a.bwa === 'umsatz' ? 'sales' : a.kind === 'expense' && a.bwa === 'material' ? 'goods' : null))
  const { rows: costs } = costRows(chart)
  const line = (id: string, label: string, ranges: string, side: 'S' | 'H') => accounts(id, label, ranges, side)[0]!
  return {
    columns: running,
    rows: [
      line('rxk', 'Verschreibungspflichtig, Kassenrezept', at(110), 'H'), line('abschlag', 'Abschlag der Krankenkassen (§ 130 SGB V)', at(118), 'H'), line('rxp', 'Verschreibungspflichtig, Privatrezept', at(111), 'H'),
      line('otc', 'Rezeptfreie Arzneimittel', at(112), 'H'), line('rez', 'Rezepturen und Hilfsmittel', at(113), 'H'), line('frei', 'Freiwahl, Kosmetik und Nahrungsmittel', at(114, 115), 'H'), line('heim', 'Belieferung von Heimen und Praxen', at(116), 'H'), ...accounts('sales', 'Übrige Umsätze', rest.get('sales'), 'H'),
      total('output', 'Umsatz ohne Umsatzsteuer', [['rxk', 1], ['abschlag', 1], ['rxp', 1], ['otc', 1], ['rez', 1], ['frei', 1], ['heim', 1], ['sales', 1]]),
      line('wrx', 'Einkauf verschreibungspflichtig', at(120), 'S'), line('wotc', 'Einkauf rezeptfrei', at(121), 'S'), line('wfrei', 'Einkauf Freiwahl und Nahrungsmittel', at(122, 123), 'S'), line('boni', 'Boni und Rabatte', at(124), 'S'), ...accounts('goods', 'Übriger Wareneinsatz', rest.get('goods'), 'S'),
      total('used', 'Wareneinsatz', [['wrx', 1], ['wotc', 1], ['wfrei', 1], ['boni', 1], ['goods', 1]]),
      total('margin', 'Rohertrag', [['output', 1], ['used', -1]]), share('s1', 'Rohertrag in % vom Umsatz', 'margin', 'output'), share('s2', 'Kassenrezepte in % vom Umsatz', 'rxk', 'output'),
      ...costs, total('result', 'Ergebnis vor Zinsen und Steuern', [['margin', 1], ...costs.map((r): [string, -1] => [r.id, -1])]), share('s3', 'Personal in % vom Umsatz', 'personal', 'output'),
    ],
  }
}
