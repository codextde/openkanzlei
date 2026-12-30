import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { type BwaRow, bwaRows } from '~/core/costing/bwa.ts'
import type { RowMethod, RowPlan } from '~/core/costing/plan.ts'
import { formatEuro, round, sum } from '~/core/money.ts'
import { Button, Card, cx, Dialog, Field, Fields, MoneyInput, NumberInput, Segmented, Select, TextInput } from '../../kit/index.ts'
import { compute, type PlanView, shortMonth } from './planState.ts'
import { MonthTable, percent, Whole } from './shared.tsx'

const listNames: Record<string, string> = { personal: 'Nur Personalplan', abschreibung: 'Nur Investitionsplan', zinsaufwand: 'Nur Kredite', steuern_ee: 'Steuersatz vom Ergebnis' }
function methodsOf(id: string): Partial<Record<RowMethod, string>> {
  return { percent: 'Vorjahr ± Prozent', year: 'Betrag im Jahr', months: 'Betrag je Monat', ...(id === 'umsatz' ? { drivers: 'Menge mal Preis' } : { share: 'Prozent vom Umsatz' }), ...(listNames[id] ? { lists: listNames[id] } : {}) }
}

export function PlanRows({ view }: { view: PlanView }) {
  const [mode, setMode] = useState<'plan' | 'months'>('plan')
  const { result, years } = view
  const y = years[view.year]!
  const shown = bwaRows.filter((r) => result.rows[r.id]!.some((v) => v !== 0) || (view.draft.data.base[r.id] ?? []).some((v) => v !== 0) || r.type === 'sum')
  return (
    <>
      <div><Segmented label="Ansicht" value={mode} onChange={setMode} items={[{ value: 'plan', label: 'Annahmen' }, { value: 'months', label: 'Monate' }]} /></div>
      {mode === 'months' ? <MonthTable months={result.months.slice(y.from, y.to).map(shortMonth)} rows={shown.map((r) => ({ id: r.id, label: r.label, sum: r.type === 'sum', values: result.rows[r.id]!.slice(y.from, y.to) }))} /> : <Assumptions view={view} />}
    </>
  )
}

function Assumptions({ view }: { view: PlanView }) {
  const { draft, result, years, mayWrite, plan } = view
  const { data } = draft
  const [months, setMonths] = useState<BwaRow | null>(null)
  const [drivers, setDrivers] = useState(false)
  const [all, setAll] = useState(false)
  const y = years[view.year]!
  const turnover = sum(result.rows.umsatz!.slice(y.from, y.to))
  const used = (r: BwaRow) => all || r.type === 'sum' || result.rows[r.id]!.some((v) => v !== 0) || (data.base[r.id] ?? []).some((v) => v !== 0)
  const setRow = (id: string, change: Partial<RowPlan>) => view.setData({ rows: { ...data.rows, [id]: { ...(data.rows[id] ?? { method: 'percent' }), ...change } } })
  const choose = (r: BwaRow, method: RowMethod) => {
    // The new way of planning starts with the figures of the old one, without a scenario on top.
    const expected = compute(plan, data, 'base').rows
    const first = expected[r.id]!.slice(0, plan.firstYear)
    setRow(r.id, { method, ...(method === 'year' ? { year: sum(first), spread: data.rows[r.id]?.spread ?? 'season' } : method === 'months' ? { months: first } : method === 'share' ? { share: turnover ? round((sum(first) * 100) / sum(expected.umsatz!.slice(0, plan.firstYear)), 1) : 0 } : {}) })
    if (method === 'drivers') setDrivers(true)
    if (method === 'months') setMonths(r)
  }
  const input = (r: BwaRow, p: RowPlan) => {
    const common = { disabled: !mayWrite, 'aria-label': `${r.label}, Wert` }
    if (p.method === 'percent') return <NumberInput {...common} value={p.percent ?? 0} onChange={(v) => setRow(r.id, { percent: v ?? 0 })} />
    if (p.method === 'share') return <NumberInput {...common} value={p.share ?? 0} onChange={(v) => setRow(r.id, { share: v ?? 0 })} />
    if (p.method === 'year') return <MoneyInput {...common} value={p.year ?? 0} onChange={(v) => setRow(r.id, { year: v ?? 0 })} />
    if (p.method === 'months') return <Button size="sm" icon={Pencil} disabled={!mayWrite} onClick={() => setMonths(r)}>Monate</Button>
    if (p.method === 'drivers') return <Button size="sm" icon={Pencil} disabled={!mayWrite} onClick={() => setDrivers(true)}>Mengen</Button>
    return null
  }
  return (
    <>
      <Card flush className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="grid-table">
            <thead><tr><th>Zeile der BWA</th><th className="text-right!">Vorjahr</th><th>Planen als</th><th className="text-right!">Wert</th><th className="max-md:hidden">Verteilung</th><th className="text-right!">Plan {y.name}</th><th className="text-right! max-md:hidden">Vom Umsatz</th></tr></thead>
            <tbody>
              {bwaRows.filter(used).map((r) => {
                const planned = sum(result.rows[r.id]!.slice(y.from, y.to))
                const p = data.rows[r.id] ?? { method: 'percent' as const, percent: 0 }
                const sums = r.type === 'sum'
                return (
                  <tr key={r.id} className={cx(sums && 'font-semibold [&>td]:bg-sunken')}>
                    <td className="whitespace-nowrap">{r.label}</td>
                    <td className="text-right text-muted">{sums ? null : <Whole cents={sum(data.base[r.id] ?? [])} muted />}</td>
                    <td className="py-0.5! min-w-44">{!sums && <Select aria-label={`${r.label}, planen als`} disabled={!mayWrite} value={p.method} onChange={(m) => choose(r, m)} options={methodsOf(r.id) as Record<string, string>} />}</td>
                    <td className="py-0.5! text-right min-w-28 w-32">{!sums && input(r, p)}</td>
                    <td className="py-0.5! max-md:hidden w-40">{!sums && p.method === 'year' && <Select aria-label={`${r.label}, Verteilung`} disabled={!mayWrite} value={p.spread ?? 'season'} onChange={(spread) => setRow(r.id, { spread })} options={{ season: 'Wie Vorjahr', even: 'Gleichmäßig' }} />}</td>
                    <td className="text-right"><Whole cents={planned} signed={sums} /></td>
                    <td className="text-right text-muted max-md:hidden">{turnover && planned ? percent((planned * 100) / turnover) : ''}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <div className="flex flex-wrap items-center gap-4 text-muted">
        <Button size="sm" onClick={() => setAll(!all)}>{all ? 'Leere Zeilen ausblenden' : 'Alle Zeilen zeigen'}</Button>
        <span className="text-sm">Personalplan, Investitionen und Kredite kommen auf die Zeilen Personalkosten, Abschreibungen und Zinsaufwand oben drauf. Sollen nur sie zählen, wählen Sie dort „Nur …“.</span>
      </div>
      {data.years > 1 && (
        <Card title="Folgejahre">
          <Fields columns={4}>
            <Field label="Umsatz mehr je Jahr in Prozent"><NumberInput disabled={!mayWrite} value={data.params.growthRevenue} onChange={(v) => view.setData({ params: { ...data.params, growthRevenue: v ?? 0 } })} /></Field>
            <Field label="Kosten mehr je Jahr in Prozent"><NumberInput disabled={!mayWrite} value={data.params.growthCosts} onChange={(v) => view.setData({ params: { ...data.params, growthCosts: v ?? 0 } })} /></Field>
          </Fields>
        </Card>
      )}
      {months && <Months view={view} row={months} onSave={(values) => (setRow(months.id, { months: values }), setMonths(null))} onClose={() => setMonths(null)} />}
      {drivers && <Drivers view={view} onClose={() => setDrivers(false)} />}
    </>
  )
}

function Months({ view, row, onSave, onClose }: { view: PlanView; row: BwaRow; onSave: (values: number[]) => void; onClose: () => void }) {
  const names = view.result.months.slice(0, view.plan.firstYear)
  const [values, setValues] = useState(() => names.map((_, i) => view.draft.data.rows[row.id]?.months?.[i] ?? view.result.rows[row.id]![i]!))
  return (
    <Dialog open title={row.label} hint={`Zusammen ${formatEuro(sum(values))}`} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" onClick={() => onSave(values)}>Übernehmen</Button></>}>
      <Fields columns={3}>{names.map((m, i) => <Field key={m} label={shortMonth(m)}><MoneyInput value={values[i]} onChange={(v) => setValues(values.map((x, k) => (k === i ? (v ?? 0) : x)))} /></Field>)}</Fields>
    </Dialog>
  )
}

function Drivers({ view, onClose }: { view: PlanView; onClose: () => void }) {
  const [list, setList] = useState(() => (view.draft.data.drivers.length ? view.draft.data.drivers : [{ name: '', unit: 'Stunden', quantity: 0, price: 0 }]))
  const set = (i: number, change: Partial<(typeof list)[number]>) => setList(list.map((l, k) => (k === i ? { ...l, ...change } : l)))
  const grid = 'grid grid-cols-[minmax(0,1fr)_100px_90px_110px_30px] gap-2 items-center'
  return (
    <Dialog
      open size="lg" title="Umsatz aus Menge mal Preis" hint={`Zusammen ${formatEuro(sum(list.map((l) => round(l.quantity * l.price))))} im Jahr, verteilt wie im Vorjahr`} onClose={onClose}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" onClick={() => (view.setData({ drivers: list.filter((l) => l.name || l.quantity) }), onClose())}>Übernehmen</Button></>}
    >
      <div className="grid gap-1.5">
        <div className={cx(grid, 'text-sm text-muted')}><span>Leistung oder Ware</span><span>Einheit</span><span className="text-right">Menge im Jahr</span><span className="text-right">Preis netto</span><span /></div>
        {list.map((l, i) => (
          <div key={i} className={grid}>
            <TextInput aria-label="Leistung" value={l.name} onChange={(name) => set(i, { name })} />
            <TextInput aria-label="Einheit" value={l.unit} onChange={(unit) => set(i, { unit })} />
            <NumberInput aria-label="Menge" value={l.quantity} onChange={(v) => set(i, { quantity: v ?? 0 })} />
            <MoneyInput aria-label="Preis" value={l.price} onChange={(v) => set(i, { price: v ?? 0 })} />
            <Button look="quiet" size="sm" icon={Trash2} aria-label="Zeile löschen" onClick={() => setList(list.filter((_, k) => k !== i))} />
          </div>
        ))}
        <div><Button size="sm" icon={Plus} onClick={() => setList([...list, { name: '', unit: list.at(-1)?.unit ?? 'Stück', quantity: 0, price: 0 }])}>Zeile</Button></div>
      </div>
    </Dialog>
  )
}
