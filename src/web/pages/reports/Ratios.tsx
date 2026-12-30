import { useState } from 'react'
import { formatMonth } from '~/core/dates.ts'
import { formatEuro, formatWhole } from '~/core/money.ts'
import { outOfLine } from '~/core/reports/ratios.ts'
import { api, type Out } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Badge, Card, Chart, type Column, Empty, Facts, Sheet, Spacer, Spinner, Table, Toolbar } from '../../kit/index.ts'
import { Exports, percentText, shortMonth } from './parts.tsx'

type Ratio = Out<'reports', 'ratios'>['ratios'][number]

const text = (value: number | null, unit: Ratio['unit']): string => {
  if (value === null) return '–'
  if (unit === 'money') return formatEuro(value)
  return unit === 'percent' ? `${percentText(value)} %` : unit === 'days' ? `${percentText(value, 0)} Tage` : percentText(value, 2)
}

export function Ratios() {
  const client = useClient()
  const period = usePeriod()
  const [open, setOpen] = useState<string | null>(null)
  const { data, error } = api.reports.ratios.use({ clientId: client.id, fiscalYearId: period.year.id, month: period.month })
  if (error) return <Empty title={error.message} />
  if (!data) return <Spinner />
  const groups = [...new Set(data.ratios.map((r) => r.group))]
  const selected = data.ratios.find((r) => r.id === open)
  const columns: Column<Ratio>[] = [
    { key: 'label', label: 'Kennzahl', sortable: false, width: '27%' },
    { key: 'value', label: formatMonth(data.month), type: 'number', sortable: false, width: '15%', className: 'font-semibold', render: (r) => text(r.value, r.unit) },
    { key: 'previous', label: 'Vorjahr', type: 'number', sortable: false, wide: true, width: '14%', className: 'text-muted', render: (r) => text(r.previous, r.unit) },
    { key: 'trend', label: 'Verlauf im Jahr', sortable: false, wide: true, width: 170, render: (r) => <Spark values={r.trend} /> },
    { key: 'guide', label: '', sortable: false, wide: true, render: (r) => outOfLine(r) && <Badge tone="warn">{r.guide!.text}</Badge> },
  ]
  return (
    <>
      <Toolbar><p className="text-muted">Stand {formatMonth(data.month)}, seit Jahresanfang</p><Spacer /><Exports kind="ratios" params={{ month: data.month }} /></Toolbar>
      {groups.map((g) => (
        <Card key={g} title={g} flush className="overflow-hidden">
          <Table rows={data.ratios.filter((r) => r.group === g)} columns={columns} rowKey={(r) => r.id} onRow={(r) => setOpen(r.id)} />
        </Card>
      ))}
      {selected && (
        <Sheet open onClose={() => setOpen(null)} title={selected.label} hint={`${text(selected.value, selected.unit)} im ${formatMonth(data.month)}${selected.previous === null ? '' : `, Vorjahr ${text(selected.previous, selected.unit)}`}`}>
          <div className="grid gap-5">
            <Chart kind="line" height={200} labels={data.months.map(shortMonth)} series={[{ label: selected.label, values: selected.trend }]} format={(v) => (selected.unit === 'money' ? formatWhole(v) : percentText(v, selected.unit === 'factor' ? 2 : 0))} />
            <section>
              <h3 className="font-semibold mb-1">Formel</h3>
              <p>{selected.formula}</p>
            </section>
            <section>
              <h3 className="font-semibold mb-1.5">Zahlen dahinter</h3>
              <Facts items={selected.parts.map((p) => [p.label, formatEuro(p.amount)])} />
            </section>
            {selected.guide && <p className="text-muted">Faustregel: {selected.guide.text}.</p>}
          </div>
        </Sheet>
      )}
    </>
  )
}

/** The course of the year as a small line; the figures are in the sheet. */
function Spark({ values }: { values: (number | null)[] }) {
  const known = values.filter((v): v is number => v !== null)
  if (known.length < 2) return null
  const [min, max] = [Math.min(...known), Math.max(...known)]
  const x = (i: number) => 3 + (i / Math.max(1, values.length - 1)) * 134
  const y = (v: number) => 21 - ((v - min) / (max - min || 1)) * 18
  const last = values.findLastIndex((v) => v !== null)
  return (
    <svg viewBox="0 0 140 24" width="140" height="24" aria-hidden className="block">
      <polyline fill="none" stroke="var(--c1)" strokeWidth="1.5" strokeLinejoin="round" points={values.flatMap((v, i) => (v === null ? [] : [`${x(i)},${y(v)}`])).join(' ')} />
      <circle cx={x(last)} cy={y(values[last]!)} r="2.5" fill="var(--c1)" />
    </svg>
  )
}
