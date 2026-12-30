import { Pill } from 'lucide-react'
import { formatWhole } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { Card, Empty, Spinner, Stat, Stats, Table } from '../../../kit/index.ts'
import { percent, sumRow, useRange } from '../../costing/shared.tsx'

const whole = (cents: number) => `${formatWhole(cents)}\u00a0€`
type Row = Out<'industry', 'healthPharmacy'>['rows'][number]

export function Pharmacy() {
  const { data } = api.industry.healthPharmacy.use(useRange())
  if (!data) return <Spinner />
  const { total } = data
  const sum: Row = { id: 'total', label: 'Summe', ...total, share: null }
  return (
    <>
      <Stats>
        <Stat label="Umsatz netto" value={whole(total.sales)} />
        <Stat label="Rohertrag" value={whole(total.margin)} delta={total.rate === null ? undefined : `${percent(total.rate)} vom Umsatz`} />
        <Stat label="Kassenabschlag" value={whole(data.discount)} delta="§ 130 SGB V, netto" />
        <Stat label="Boni des Großhandels" value={whole(data.bonus)} />
      </Stats>
      <Card flush title="Rohertrag nach Sortiment">
        <Table<Row>
          rows={data.rows.length ? [...data.rows, sum] : []} rowKey={(r) => r.id} rowClass={(r) => (r.id === 'total' ? sumRow : undefined)}
          empty={<Empty icon={Pill} title="Noch kein Umsatz in diesem Zeitraum">Für jedes Sortiment gibt es ein Erlös- und ein Einkaufskonto, siehe „Konten und Sätze“.</Empty>}
          columns={[
            { key: 'label', label: 'Sortiment', sortable: false },
            { key: 'share', label: 'Anteil', type: 'number', wide: true, sortable: false, render: (r) => (r.id === 'total' ? null : percent(r.share)) },
            { key: 'sales', label: 'Umsatz', type: 'money', wide: true, sortable: false },
            { key: 'goods', label: 'Wareneinsatz', type: 'money', wide: true, sortable: false },
            { key: 'margin', label: 'Rohertrag', type: 'money', sortable: false },
            { key: 'rate', label: 'In %', type: 'number', sortable: false, render: (r) => percent(r.rate) },
          ]}
        />
      </Card>
      <p className="text-sm text-muted">Der Kassenabschlag mindert den Umsatz mit verschreibungspflichtigen Arzneimitteln. Boni ohne Sortiment stehen in einer eigenen Zeile. Der Wareneinsatz ist der gebuchte Einkauf ohne Bestandsveränderung.</p>
    </>
  )
}
