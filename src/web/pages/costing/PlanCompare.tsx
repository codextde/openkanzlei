import { useState } from 'react'
import { formatMonth, monthsBetween } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Card, Chart, Segmented, Select, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'
import type { Loaded } from './planState.ts'
import { Dense, Deviation, ExportMenu, percent, sumRow, Whole } from './shared.tsx'

/** Added up month by month; stops where there are no figures yet. */
const running = (values: (number | null)[]) => values.map((v, i) => (v === null ? null : sum(values.slice(0, i + 1).map((x) => x ?? 0))))

export function PlanCompare({ plan }: { plan: Loaded }) {
  const client = useClient()
  const period = usePeriod()
  const [month, setMonth] = useState(period.month && period.year.id === plan.year.id ? period.month : plan.lastMonth)
  const [method, setMethod] = useState<'plan' | 'trend'>('plan')
  const { data } = api.costing.comparePlan.use({ clientId: client.id, id: plan.id, month, method })
  if (!data) return <Spinner />
  const row = (id: string) => data.rows.find((r) => r.id === id)!
  const result = row('vorl_ergebnis')
  const revenue = row('umsatz')
  const labels = data.months.map((m) => m.slice(5))
  const actual = data.months.map((_, i) => data.actual[i] ?? null)
  const rows = data.rows.filter((r) => r.type === 'sum' || r.actual || r.plan || r.forecast || r.before)
  return (
    <>
      <Toolbar>
        <span className="text-muted">Ist bis</span>
        <div className="w-44"><Select aria-label="Ist bis" value={month} onChange={setMonth} options={data.months.map((m) => ({ value: m, label: formatMonth(m) }))} /></div>
        <Segmented label="Rest des Jahres" value={method} onChange={setMethod} items={[{ value: 'plan', label: 'Rest wie geplant' }, { value: 'trend', label: 'Abweichung läuft weiter' }]} />
        <Spacer />
        <ExportMenu base={`costing/${client.id}/planvergleich`} params={{ id: plan.id, month, method }} />
      </Toolbar>
      <Stats>
        <Stat label={`Umsatz bis ${formatMonth(month)}`} value={formatEuro(revenue.actual)} delta={revenue.plan ? `${percent((revenue.actual * 100) / revenue.plan)} vom Plan` : undefined} tone={revenue.actual < revenue.plan * 0.95 ? 'bad' : 'plain'} />
        <Stat label="Ergebnis bis dahin" value={formatEuro(result.actual)} delta={`Plan ${formatEuro(result.plan)}`} tone={result.actual < result.plan ? 'bad' : 'good'} />
        <Stat label="Hochrechnung Ergebnis im Jahr" value={formatEuro(result.forecast)} delta={`Plan ${formatEuro(result.planYear)}`} tone={result.forecast < result.planYear ? 'bad' : 'good'} />
      </Stats>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Ergebnis je Monat"><Chart height={190} labels={labels} series={[{ label: 'Plan', values: data.planned }, { label: 'Ist', values: actual }]} /></Card>
        <Card title="Ergebnis seit Jahresbeginn"><Chart kind="line" height={190} labels={labels} series={[{ label: 'Plan', values: running(data.planned) }, { label: 'Ist', values: running(actual) }]} /></Card>
      </div>
      <Card flush className="overflow-hidden">
        <Dense>
          <Table
            rows={rows} rowKey={(r) => r.id} rowClass={(r) => (r.type === 'sum' ? sumRow : undefined)}
            columns={[
              { key: 'label', label: 'In Euro', sortable: false },
              { key: 'actual', label: `Ist, ${monthsBetween(plan.year.start, `${month}-01`) + 1} Monate`, type: 'number', sortable: false, render: (r) => <Whole cents={r.actual} /> },
              { key: 'plan', label: 'Plan', type: 'number', sortable: false, render: (r) => <Whole cents={r.plan} /> },
              { key: 'deviation', label: 'Abweichung', type: 'number', sortable: false, render: (r) => <Deviation actual={r.actual} plan={r.plan} cost={r.side === 'debit'} /> },
              { key: 'share', label: 'in Prozent', type: 'number', sortable: false, wide: true, render: (r) => <span className="text-muted">{r.plan ? percent(((r.actual - r.plan) * 100) / Math.abs(r.plan)) : ''}</span> },
              { key: 'before', label: 'Vorjahr', type: 'number', sortable: false, wide: true, render: (r) => <Whole cents={r.before} muted /> },
              { key: 'forecast', label: 'Hochrechnung', type: 'number', sortable: false, render: (r) => <b><Whole cents={r.forecast} /></b> },
              { key: 'planYear', label: 'Plan im Jahr', type: 'number', sortable: false, wide: true, render: (r) => <Whole cents={r.planYear} /> },
              { key: 'beforeYear', label: 'Vorjahr ganz', type: 'number', sortable: false, wide: true, render: (r) => <Whole cents={r.beforeYear} muted /> },
            ]}
          />
        </Dense>
      </Card>
    </>
  )
}
